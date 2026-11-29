/**
 * React project → ContextAdapterResult adapter.
 *
 * Converts a ProjectIndex (plus IBM artifacts from Prompt 03 and deterministic
 * candidate groups) into bounded TargetContextInputUnit[] for a single batch
 * call to runContextualAssessmentJobs.
 *
 * Constraints:
 * - Enforces MAX_PROJECT_SCHEDULED_UNITS = 20 per request; excess eligible
 *   units are marked not_assessed with reason 'request-budget'.
 * - Never copies raw file source or file-level comments into unit evidence.
 * - Uses projectId (`proj:{snapshotId}:{relativePath}:{line}:{col}:{kind}`).
 * - Attaches IBM issue IDs only when sourceLocation matches target file/line.
 */

import { CONTEXT_SCHEMA_V2, type AdapterUnitCompleteness, type ContextAdapterResult, type TargetContextInputUnit } from '../types/contextV2.js';
import type { ProjectIndex, ProjectIndexTarget } from '../types/reactProject.js';
import type { ReactFormControlTarget, ReactImageTarget, ReactSourceSnapshot } from '../types/reactSource.js';
import type { ProjectIbmArtifact } from './projectAnalyzer.js';
import {
  buildProjectCandidateGroups,
  type ProjectCandidateGroup,
} from './reactProjectCandidates.js';
import {
  getProjectRulesForTargetKind,
  PROJECT_RULE_POLICIES,
} from './reactProjectRuleMap.js';
import {
  buildAssociatedEvidence,
  buildEvaluationTarget,
  getSourceEvidence,
  MAX_SOURCE_ASSOCIATED_EVIDENCE,
} from './reactSourceAdapter.js';
import {
  ALL_RULE_IDS,
  type EvidenceAvailability,
  type SourceRuleId,
} from './reactSourceRuleMap.js';

export const MAX_PROJECT_SCHEDULED_UNITS = 20;

export interface ProjectRuleCoverageEntry {
  ruleId: SourceRuleId;
  evidenceAvailability: EvidenceAvailability;
  scheduledUnitCount: number;
  notAssessedCount: number;
  reasons: string[];
}

export interface ProjectSchedulingBudget {
  maxUnits: number;
  scheduledCount: number;
  notAssessedCount: number;
}

export interface AdaptedProjectContext {
  adapterResult: ContextAdapterResult;
  ruleCoverage: ProjectRuleCoverageEntry[];
  candidateGroups: ProjectCandidateGroup[];
  budget: ProjectSchedulingBudget;
}

function makeSyntheticSnapshot(
  index: ProjectIndex,
  file: string,
  targets: ProjectIndexTarget[],
): ReactSourceSnapshot {
  return {
    schemaVersion: 1,
    filename: file,
    targets,
    labels: [],
    completeness:
      index.completeness === 'partial'
        ? { status: 'partial', reasons: ['parse-errors-present'] }
        : { status: 'complete' },
    parseErrors: [],
    sourceCharacterCount: 0,
  };
}

function findRelatedIbmIssueIds(
  target: ProjectIndexTarget,
  ibmArtifacts: ProjectIbmArtifact[],
): string[] {
  const ids: string[] = [];
  for (const artifact of ibmArtifacts) {
    if (artifact.ibmStatus !== 'scanned') continue;
    for (const issue of artifact.issues) {
      if (
        issue.sourceMapping === 'available' &&
        issue.sourceLocation &&
        issue.sourceLocation.file === target.loc.file &&
        issue.sourceLocation.startLine === target.loc.startLine
      ) {
        ids.push(`${artifact.id}:${issue.ruleId}`);
      }
    }
  }
  return ids;
}

export function adaptReactProjectIndex(
  index: ProjectIndex,
  ibmArtifacts: ProjectIbmArtifact[],
  maxUnits: number = MAX_PROJECT_SCHEDULED_UNITS,
): AdaptedProjectContext {
  const candidateGroups = buildProjectCandidateGroups(index.targets);
  const units: TargetContextInputUnit[] = [];

  const scheduledCounts = new Map<SourceRuleId, number>();
  const notAssessedCounts = new Map<SourceRuleId, number>();
  const ruleReasons = new Map<SourceRuleId, Set<string>>();

  for (const ruleId of ALL_RULE_IDS) {
    scheduledCounts.set(ruleId, 0);
    notAssessedCounts.set(ruleId, 0);
    ruleReasons.set(ruleId, new Set<string>());
  }

  const addNotAssessed = (ruleId: SourceRuleId, reason: string) => {
    notAssessedCounts.set(ruleId, (notAssessedCounts.get(ruleId) ?? 0) + 1);
    ruleReasons.get(ruleId)?.add(reason);
  };

  // Group targets by file for synthetic snapshot helpers
  const targetsByFile = new Map<string, ProjectIndexTarget[]>();
  for (const t of index.targets) {
    const list = targetsByFile.get(t.loc.file) ?? [];
    list.push(t);
    targetsByFile.set(t.loc.file, list);
  }

  let budgetNotAssessedCount = 0;

  for (const [file, fileTargets] of targetsByFile.entries()) {
    const snapshot = makeSyntheticSnapshot(index, file, fileTargets);
    const language: 'jsx' | 'tsx' = /\.tsx?$/i.test(file) ? 'tsx' : 'jsx';

    for (const target of fileTargets) {
      const applicableRules = getProjectRulesForTargetKind(target.kind);
      if (applicableRules.length === 0) continue;

      const baseFocal = buildEvaluationTarget(target, snapshot);
      const focalTarget = { ...baseFocal, id: target.projectId };
      const allAssociated = buildAssociatedEvidence(target, snapshot);
      const associatedEvidence = allAssociated.slice(0, MAX_SOURCE_ASSOCIATED_EVIDENCE);
      const omittedCount = allAssociated.length - associatedEvidence.length;
      const relationships = associatedEvidence.flatMap((ae) =>
        ae.relationships.map((r) => ({ ...r, focalTargetId: target.projectId })),
      );
      const relatedIbmIds = findRelatedIbmIssueIds(target, ibmArtifacts);

      for (const ruleId of applicableRules) {
        const policy = PROJECT_RULE_POLICIES[ruleId];

        if (!policy.assessableFromProject) {
          addNotAssessed(
            ruleId,
            policy.unavailablePrerequisites[0] ?? 'Not assessable from static project source',
          );
          continue;
        }

        // Per-target static evidence eligibility checks
        if (ruleId === 'FORM-PLACEHOLDER-ONLY' && target.kind === 'form-control') {
          const ctrl = target as ReactFormControlTarget;
          if (ctrl.placeholder.status !== 'present') {
            addNotAssessed(ruleId, 'No placeholder attribute on target');
            continue;
          }
        }
        if (ruleId === 'IMG-ALT-REDUNDANCY' && target.kind === 'image') {
          const img = target as ReactImageTarget;
          if (img.alt.status !== 'present' || !img.alt.value.trim()) {
            addNotAssessed(ruleId, 'No non-empty literal alt text on image');
            continue;
          }
        }
        if (ruleId === 'BUTTON-ACTION-CONSISTENCY' && target.kind === 'button') {
          const btn = target;
          if (btn.buttonType.status !== 'present') {
            addNotAssessed(ruleId, 'No explicit static action/type evidence; equivalence not proven');
            continue;
          }
        }
        if (ruleId === 'LINK-SIMILAR-CHOICES' && target.kind === 'link') {
          if (target.href.status !== 'present') {
            addNotAssessed(ruleId, 'No literal href attribute for link comparison');
            continue;
          }
        }

        if (units.length >= maxUnits) {
          budgetNotAssessedCount++;
          addNotAssessed(ruleId, 'request-budget');
          continue;
        }

        const unitCompleteness: AdapterUnitCompleteness =
          omittedCount > 0
            ? {
                status: 'partial',
                truncations: ['associated-evidence-count', 'relationship-omitted'],
                omittedEvidenceCount: omittedCount,
              }
            : { status: 'complete', truncations: [] };

        const baseSourceEvidence = getSourceEvidence(target, omittedCount);
        const sourceEvidenceWithIbm =
          relatedIbmIds.length > 0
            ? {
                ...baseSourceEvidence,
                relatedIbmIssues: relatedIbmIds,
                relatedIbmNote:
                  'IBM Equal Access issue is a separate rules-based checker result, not proof of the contextual rule.',
              }
            : baseSourceEvidence;

        units.push({
          focal: focalTarget,
          associatedEvidence,
          relationships,
          completeness: unitCompleteness,
          ruleId,
          sourceLanguage: language,
          sourceEvidence: sourceEvidenceWithIbm,
          sourceLocation: {
            file: target.loc.file,
            startLine: target.loc.startLine,
            startColumn: target.loc.startColumn,
            endLine: target.loc.endLine,
            endColumn: target.loc.endColumn,
          },
          snippet: target.sourceExcerpt,
        });
        scheduledCounts.set(ruleId, (scheduledCounts.get(ruleId) ?? 0) + 1);
      }
    }
  }

  // Ensure rules that had no targets or were project-wide withheld still have explicit reasons
  for (const ruleId of ALL_RULE_IDS) {
    const policy = PROJECT_RULE_POLICIES[ruleId];
    const scheduled = scheduledCounts.get(ruleId) ?? 0;
    const notAssessed = notAssessedCounts.get(ruleId) ?? 0;
    if (scheduled === 0 && notAssessed === 0) {
      ruleReasons.get(ruleId)?.add(
        policy.assessableFromProject
          ? 'No applicable targets in project'
          : (policy.unavailablePrerequisites[0] ?? 'Not assessable from static project source'),
      );
    }
  }

  const ruleCoverage: ProjectRuleCoverageEntry[] = ALL_RULE_IDS.map((ruleId) => ({
    ruleId,
    evidenceAvailability: PROJECT_RULE_POLICIES[ruleId].evidenceAvailability,
    scheduledUnitCount: scheduledCounts.get(ruleId) ?? 0,
    notAssessedCount: notAssessedCounts.get(ruleId) ?? 0,
    reasons: [...(ruleReasons.get(ruleId) ?? [])],
  }));

  const baseInput = {
    schemaVersion: CONTEXT_SCHEMA_V2,
    document: {
      title: { status: 'absent' as const },
      language: { status: 'absent' as const },
    },
    extractionCompleteness: {
      status: index.completeness,
      truncations: [],
      policyOmissions: [],
      relationshipResolution: { unresolvedCount: 0, ambiguousCount: 0 },
    },
    adapterCompleteness: { status: 'complete' as const, truncations: [] as [] },
  };

  const adapterResult: ContextAdapterResult =
    units.length === 0
      ? {
          status: 'empty',
          input: {
            ...baseInput,
            units: [],
            extractionCompleteness: {
              status: 'complete',
              truncations: [],
              policyOmissions: [],
              relationshipResolution: { unresolvedCount: 0, ambiguousCount: 0 },
            },
          },
        }
      : index.completeness === 'partial'
        ? {
            status: 'partial',
            input: {
              ...baseInput,
              units: units as [TargetContextInputUnit, ...TargetContextInputUnit[]],
              extractionCompleteness: {
                status: 'partial',
                truncations: [{ scope: 'snapshot', limit: 'record-count' }],
                policyOmissions: [],
                relationshipResolution: { unresolvedCount: 0, ambiguousCount: 0 },
              },
            },
          }
        : {
            status: 'ready',
            input: {
              ...baseInput,
              units: units as [TargetContextInputUnit, ...TargetContextInputUnit[]],
              extractionCompleteness: {
                status: 'complete',
                truncations: [],
                policyOmissions: [],
                relationshipResolution: { unresolvedCount: 0, ambiguousCount: 0 },
              },
              adapterCompleteness: { status: 'complete', truncations: [] },
            },
          };

  return {
    adapterResult,
    ruleCoverage,
    candidateGroups,
    budget: {
      maxUnits,
      scheduledCount: units.length,
      notAssessedCount: budgetNotAssessedCount,
    },
  };
}
