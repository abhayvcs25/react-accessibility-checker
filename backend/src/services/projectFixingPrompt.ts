import type { AdvisoryReport } from '../types/checker.js';
import type { ProjectIndex } from '../types/reactProject.js';
import type { ProjectIbmReport } from './projectAnalyzer.js';
import type { ProjectRuleCoverageEntry } from './reactProjectAdapter.js';
import type { ProjectIntakeResponse } from './projectIntake.js';

const MAX_PROJECT_PROMPT_CHARACTERS = 12_000;
const MAX_IBM_ISSUES = 20;
const MAX_MODEL_GROUPS = 20;
const MAX_ASSESSMENTS_PER_GROUP = 4;
const MAX_TEXT_LENGTH = 400;

function boundedText(value: string): string {
  const normalized = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return normalized.length > MAX_TEXT_LENGTH
    ? `${normalized.slice(0, MAX_TEXT_LENGTH - 1)}…`
    : normalized;
}

function unique(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))];
}

export function buildProjectFixingPrompt(input: {
  manifest: ProjectIntakeResponse;
  index: ProjectIndex;
  ibm: ProjectIbmReport;
  ruleCoverage: ProjectRuleCoverageEntry[];
  advisoryReport: AdvisoryReport;
}): string | null {
  const ibmIssueCount = input.ibm.artifacts.reduce(
    (count, artifact) => count + artifact.issues.length,
    0,
  );
  const hasAdvisoryAssessments = input.advisoryReport.assessmentGroups.length > 0;
  if (ibmIssueCount === 0 && !hasAdvisoryAssessments) return null;

  const omittedFiles = input.index.files
    .filter((file) => file.status === 'omitted' || file.status === 'parse-error')
    .map((file) => `${file.relativePath} (${file.status}${file.reason ? `: ${file.reason}` : ''})`);
  const omissions = unique([
    ...input.manifest.omissionReasons,
    ...input.index.limitsHit,
    ...input.index.parseErrors.map(
      (error) => `${error.file}${error.line ? `:${error.line}` : ''} (parse error)`,
    ),
    ...omittedFiles,
    ...input.ibm.skippedRoots.map(
      (omission) => `${omission.file}: ${omission.reason}`,
    ),
    ...input.ibm.artifacts.flatMap((artifact) =>
      artifact.omissions.map(
        (omission) => `${omission.file}${omission.line ? `:${omission.line}` : ''}: ${omission.reason}`,
      ),
    ),
  ]).slice(0, 40);

  const header = [
    'Advisory output from a static scan; this is not a WCAG conformance statement.',
    `Snapshot: ${input.manifest.snapshotId ?? 'unavailable'}.`,
    `Project completeness: ${input.manifest.completeness}; index completeness: ${input.index.completeness}; IBM scan: ${input.ibm.status}.`,
    'Read each cited file and the relevant rule before editing. Do not apply changes blindly.',
    'Do not claim routes or runtime states were covered when they are absent or listed as omitted.',
    'Model advice is separate from IBM findings; never treat it as an IBM failure.',
    'The checker did not modify the uploaded project.',
    '',
  ];

  const body: string[] = [];
  if (input.ibm.artifacts.some((artifact) => artifact.issues.length > 0)) {
    body.push('IBM findings by artifact:');
    let remaining = MAX_IBM_ISSUES;
    for (const artifact of input.ibm.artifacts) {
      if (artifact.issues.length === 0 || remaining <= 0) continue;
      body.push(
        `Artifact ${boundedText(artifact.id)} (${artifact.inputKind}; ${artifact.ibmStatus}).`,
      );
      if (artifact.inputKind === 'static-projection') {
        body.push('Static projection. This is not a browser-rendered page.');
      }
      for (const issue of artifact.issues.slice(0, remaining)) {
        const location = issue.sourceLocation
          ? `${issue.sourceLocation.file}:${issue.sourceLocation.startLine}`
          : 'Source line not mapped';
        body.push(
          `- ${location}; DOM path ${boundedText(issue.path)}; ${boundedText(issue.ruleId)} (${boundedText(issue.level)}): ${boundedText(issue.message)}`,
        );
      }
      remaining -= artifact.issues.length;
    }
    if (ibmIssueCount > MAX_IBM_ISSUES) {
      body.push(`${ibmIssueCount - MAX_IBM_ISSUES} additional IBM issue(s) omitted.`);
    }
    body.push('');
  }

  const groups = input.advisoryReport.assessmentGroups.slice(0, MAX_MODEL_GROUPS);
  if (groups.length > 0) {
    body.push('Validated model assessments (disagreements remain disagreements):');
    for (const group of groups) {
      const location = group.sourceLocation
        ? `${group.sourceLocation.file}:${group.sourceLocation.startLine}`
        : 'source location unavailable';
      body.push(`- ${location}; ${boundedText(group.ruleId)}; ${group.agreement}.`);
      for (const assessment of group.assessments.slice(0, MAX_ASSESSMENTS_PER_GROUP)) {
        body.push(
          `  - ${assessment.providerId}/${assessment.modelId}: ${assessment.status}; ${boundedText(assessment.explanation)}`,
        );
      }
      if (group.assessments.length > MAX_ASSESSMENTS_PER_GROUP) {
        body.push(
          `  - ${group.assessments.length - MAX_ASSESSMENTS_PER_GROUP} additional model assessment(s) omitted.`,
        );
      }
    }
    if (input.advisoryReport.assessmentGroups.length > MAX_MODEL_GROUPS) {
      body.push(
        `${input.advisoryReport.assessmentGroups.length - MAX_MODEL_GROUPS} additional model group(s) omitted.`,
      );
    }
    body.push('');
  }

  const notAssessedRules = input.ruleCoverage.filter(
    (rule) => rule.scheduledUnitCount === 0 || rule.notAssessedCount > 0,
  );
  if (notAssessedRules.length > 0) {
    body.push('Rules not fully assessed:');
    for (const rule of notAssessedRules) {
      const reasons = rule.reasons.length > 0
        ? rule.reasons.map(boundedText).join('; ')
        : 'No eligible evidence was scheduled.';
      body.push(
        `- ${rule.ruleId}: ${rule.notAssessedCount} not assessed; ${reasons}`,
      );
    }
    body.push('');
  }

  if (omissions.length > 0) {
    body.push('Project files, routes, or evidence omitted from this scan:');
    for (const omission of omissions) body.push(`- ${boundedText(omission)}`);
  } else {
    body.push('No intake, indexing, or projection omissions were recorded.');
  }

  const footer = [
    '',
    'Before proposing a change, verify the cited source and determine whether the static evidence applies to the actual rendered route and state.',
  ];
  const fixedText = [...header, ...footer].join('\n');
  const bodyText = body.join('\n');
  const truncationNote = '[Additional report details omitted to keep this prompt bounded.]';
  const availableBodyLength = Math.max(
    0,
    MAX_PROJECT_PROMPT_CHARACTERS - fixedText.length - 2,
  );
  const boundedBody = bodyText.length > availableBodyLength
    ? `${bodyText.slice(0, Math.max(0, availableBodyLength - truncationNote.length - 1)).trimEnd()}\n${truncationNote}`
    : bodyText;

  return [...header, boundedBody, ...footer].join('\n');
}
