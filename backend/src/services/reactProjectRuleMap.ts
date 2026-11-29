/**
 * Project-level contextual accessibility rule policy.
 * Extends the single-file rule map without modifying `reactSourceRuleMap.ts`
 * or weakening `assessableFromSingleFile`.
 */

import type { ReactTargetKind } from '../types/reactSource.js';
import {
  ALL_RULE_IDS,
  SOURCE_RULE_POLICIES,
  type EvidenceAvailability,
  type SourceRuleId,
} from './reactSourceRuleMap.js';

export interface ProjectRulePolicy {
  ruleId: SourceRuleId;
  applicableTargetKinds: ReactTargetKind[];
  assessableFromProject: boolean;
  evidenceAvailability: EvidenceAvailability;
  unavailablePrerequisites: string[];
  ruleGuidance: string;
}

export const PROJECT_RULE_POLICIES: Record<SourceRuleId, ProjectRulePolicy> = {
  'IMG-ALT-RELEVANCE': {
    ...SOURCE_RULE_POLICIES['IMG-ALT-RELEVANCE'],
    assessableFromProject: false,
    unavailablePrerequisites: [
      'Actual image pixels (requires [IMAGE])',
      'Computed accessible name (requires [BROWSER])',
    ],
  },
  'IMG-ALT-CLARITY': {
    ...SOURCE_RULE_POLICIES['IMG-ALT-CLARITY'],
    assessableFromProject: false,
    unavailablePrerequisites: [
      'Image purpose established by pixels (requires [IMAGE])',
      'Full rendered context (requires [BROWSER])',
    ],
  },
  'IMG-ALT-REDUNDANCY': {
    ...SOURCE_RULE_POLICIES['IMG-ALT-REDUNDANCY'],
    assessableFromProject: true,
    evidenceAvailability: 'static-extractable',
    unavailablePrerequisites: ['Rendered layout adjacency (requires [BROWSER])'],
  },
  'BUTTON-PURPOSE-CLARITY': {
    ...SOURCE_RULE_POLICIES['BUTTON-PURPOSE-CLARITY'],
    assessableFromProject: true,
    evidenceAvailability: 'static-extractable',
    unavailablePrerequisites: ['Runtime handler behavior (requires [RUNTIME])'],
  },
  'BUTTON-NAME-AMBIGUITY': {
    ...SOURCE_RULE_POLICIES['BUTTON-NAME-AMBIGUITY'],
    assessableFromProject: true,
    evidenceAvailability: 'static-extractable',
    unavailablePrerequisites: ['Runtime handler behavior (requires [RUNTIME])'],
  },
  'BUTTON-ACTION-CONSISTENCY': {
    ...SOURCE_RULE_POLICIES['BUTTON-ACTION-CONSISTENCY'],
    assessableFromProject: true,
    evidenceAvailability: 'partial-static',
    unavailablePrerequisites: ['Handler equivalence across files (requires [RUNTIME])'],
    ruleGuidance:
      'Assess only when explicit static action evidence is supplied (e.g. type="submit" vs type="reset"). ' +
      'String-equal labels across files do not prove the same action; use insufficient_context if action evidence is absent.',
  },
  'LINK-PURPOSE-CLARITY': {
    ...SOURCE_RULE_POLICIES['LINK-PURPOSE-CLARITY'],
    assessableFromProject: true,
    evidenceAvailability: 'static-extractable',
    unavailablePrerequisites: ['Destination page content (href is not fetched)'],
  },
  'LINK-GENERIC-TEXT': {
    ...SOURCE_RULE_POLICIES['LINK-GENERIC-TEXT'],
    assessableFromProject: true,
    evidenceAvailability: 'static-extractable',
    unavailablePrerequisites: ['Destination page content (href is not fetched)'],
  },
  'LINK-SIMILAR-CHOICES': {
    ...SOURCE_RULE_POLICIES['LINK-SIMILAR-CHOICES'],
    assessableFromProject: true,
    evidenceAvailability: 'partial-static',
    unavailablePrerequisites: ['Visual similarity and fetched destination identity'],
  },
  'FORM-LABEL-RELEVANCE': {
    ...SOURCE_RULE_POLICIES['FORM-LABEL-RELEVANCE'],
    assessableFromProject: true,
    evidenceAvailability: 'static-extractable',
    unavailablePrerequisites: ['Browser-computed accessible name (requires [BROWSER])'],
  },
  'FORM-LABEL-AMBIGUITY': {
    ...SOURCE_RULE_POLICIES['FORM-LABEL-AMBIGUITY'],
    assessableFromProject: true,
    evidenceAvailability: 'static-extractable',
    unavailablePrerequisites: ['Browser-computed accessible name (requires [BROWSER])'],
  },
  'FORM-PLACEHOLDER-ONLY': {
    ...SOURCE_RULE_POLICIES['FORM-PLACEHOLDER-ONLY'],
    assessableFromProject: true,
    evidenceAvailability: 'static-extractable',
    unavailablePrerequisites: ['Browser-computed accessible name (requires [BROWSER])'],
  },
  'ARIA-NAME-CLARITY': {
    ...SOURCE_RULE_POLICIES['ARIA-NAME-CLARITY'],
    assessableFromProject: false,
    evidenceAvailability: 'not-available',
    unavailablePrerequisites: ['Browser-computed accessible name and precedence (requires [BROWSER])'],
  },
  'ARIA-NAMING-CONSISTENCY': {
    ...SOURCE_RULE_POLICIES['ARIA-NAMING-CONSISTENCY'],
    assessableFromProject: false,
    evidenceAvailability: 'partial-static',
    unavailablePrerequisites: ['Component equivalence proof across files (requires [BROWSER] / [RUNTIME])'],
  },
  'ARIA-NAME-CONFLICT': {
    ...SOURCE_RULE_POLICIES['ARIA-NAME-CONFLICT'],
    assessableFromProject: false,
    evidenceAvailability: 'not-available',
    unavailablePrerequisites: ['Browser-computed accessible name precedence (requires [BROWSER])'],
  },
  'HEADING-CLARITY': {
    ...SOURCE_RULE_POLICIES['HEADING-CLARITY'],
    assessableFromProject: true,
    evidenceAvailability: 'static-extractable',
    unavailablePrerequisites: ['Content inside dynamic branches'],
  },
  'HEADING-CONTENT-RELEVANCE': {
    ...SOURCE_RULE_POLICIES['HEADING-CONTENT-RELEVANCE'],
    assessableFromProject: true,
    evidenceAvailability: 'partial-static',
    unavailablePrerequisites: ['Dynamic branch section content'],
  },
  'CONTENT-INSTRUCTION-AMBIGUITY': {
    ...SOURCE_RULE_POLICIES['CONTENT-INSTRUCTION-AMBIGUITY'],
    assessableFromProject: true,
    evidenceAvailability: 'partial-static',
    unavailablePrerequisites: ['Workflow state (requires [RUNTIME])'],
  },
  'CONTENT-ERROR-CLARITY': {
    ...SOURCE_RULE_POLICIES['CONTENT-ERROR-CLARITY'],
    assessableFromProject: false,
    evidenceAvailability: 'not-available',
    unavailablePrerequisites: ['Active validation and validator cause are runtime facts (requires [RUNTIME])'],
  },
  'CONTENT-TERM-CONSISTENCY': {
    ...SOURCE_RULE_POLICIES['CONTENT-TERM-CONSISTENCY'],
    assessableFromProject: false,
    evidenceAvailability: 'partial-static',
    unavailablePrerequisites: ['Concept equivalence and omitted/unscanned file scope'],
  },
};

export function getProjectRulesForTargetKind(kind: ReactTargetKind): SourceRuleId[] {
  return ALL_RULE_IDS.filter((ruleId) =>
    PROJECT_RULE_POLICIES[ruleId].applicableTargetKinds.includes(kind),
  );
}
