/**
 * Deterministic cross-file candidate grouper for rules 6, 14, and 20:
 * - Rule 6: BUTTON-ACTION-CONSISTENCY
 * - Rule 14: ARIA-NAMING-CONSISTENCY
 * - Rule 20: CONTENT-TERM-CONSISTENCY
 *
 * Groups targets whose authored strings match after Unicode NFKC normalization
 * and case-folding. A candidate group is NEVER a deterministic finding; it
 * records `equivalence: "not_proven"` unless explicit static evidence exists.
 */

import type { ProjectIndexTarget } from '../types/reactProject.js';

export type CandidateRuleId =
  | 'BUTTON-ACTION-CONSISTENCY'
  | 'ARIA-NAMING-CONSISTENCY'
  | 'CONTENT-TERM-CONSISTENCY';

export interface ProjectCandidateMember {
  targetId: string;
  file: string;
  line: number;
  column: number;
  authoredText: string;
  staticType?: string;
}

export interface ProjectCandidateGroup {
  ruleId: CandidateRuleId;
  normalizedText: string;
  equivalence: 'not_proven';
  notProvenReason: string;
  members: ProjectCandidateMember[];
}

function normalizeLabel(text: string): string {
  return text.normalize('NFKC').trim().toLocaleLowerCase();
}

function extractAuthoredString(target: ProjectIndexTarget): string | null {
  if (target.kind === 'button') {
    if (target.ariaLabel.status === 'present') return target.ariaLabel.value;
    if (target.literalChildren?.text) return target.literalChildren.text;
  } else if (target.kind === 'custom-widget') {
    if (target.ariaLabel.status === 'present') return target.ariaLabel.value;
    if (target.literalChildren?.text) return target.literalChildren.text;
  } else if (target.kind === 'form-control') {
    if (target.ariaLabel.status === 'present') return target.ariaLabel.value;
    if (target.placeholder.status === 'present') return target.placeholder.value;
  } else if (target.kind === 'link') {
    if (target.ariaLabel.status === 'present') return target.ariaLabel.value;
    if (target.literalChildren?.text) return target.literalChildren.text;
  } else if (target.kind === 'heading') {
    if (target.literalChildren?.text) return target.literalChildren.text;
  }
  return null;
}

function groupByNormalizedText(
  ruleId: CandidateRuleId,
  notProvenReason: string,
  entries: Array<{ target: ProjectIndexTarget; authoredText: string; staticType?: string }>,
): ProjectCandidateGroup[] {
  const buckets = new Map<string, ProjectCandidateMember[]>();

  for (const entry of entries) {
    const key = normalizeLabel(entry.authoredText);
    if (!key) continue;
    const list = buckets.get(key) ?? [];
    list.push({
      targetId: entry.target.projectId,
      file: entry.target.loc.file,
      line: entry.target.loc.startLine,
      column: entry.target.loc.startColumn,
      authoredText: entry.authoredText,
      ...(entry.staticType ? { staticType: entry.staticType } : {}),
    });
    buckets.set(key, list);
  }

  const groups: ProjectCandidateGroup[] = [];
  for (const [normalizedText, members] of buckets.entries()) {
    if (members.length < 2) continue;
    groups.push({
      ruleId,
      normalizedText,
      equivalence: 'not_proven',
      notProvenReason,
      members,
    });
  }

  return groups;
}

export function buildProjectCandidateGroups(
  targets: ProjectIndexTarget[],
): ProjectCandidateGroup[] {
  const buttonEntries: Array<{ target: ProjectIndexTarget; authoredText: string; staticType?: string }> = [];
  const ariaEntries: Array<{ target: ProjectIndexTarget; authoredText: string; staticType?: string }> = [];
  const termEntries: Array<{ target: ProjectIndexTarget; authoredText: string; staticType?: string }> = [];

  for (const t of targets) {
    const text = extractAuthoredString(t);
    if (!text) continue;

    if (t.kind === 'button') {
      const staticType = t.buttonType.status === 'present' ? t.buttonType.value : undefined;
      buttonEntries.push({ target: t, authoredText: text, staticType });
    }

    if (t.kind === 'custom-widget' || t.ariaLabel.status === 'present') {
      const role = t.role.status === 'present' ? t.role.value : t.kind;
      ariaEntries.push({ target: t, authoredText: text, staticType: role });
    }

    termEntries.push({ target: t, authoredText: text });
  }

  return [
    ...groupByNormalizedText(
      'BUTTON-ACTION-CONSISTENCY',
      'Authored button labels match, but runtime handler/action equivalence is not proven from static source.',
      buttonEntries,
    ),
    ...groupByNormalizedText(
      'ARIA-NAMING-CONSISTENCY',
      'Authored accessible names match, but widget/role equivalence is not proven without rendered context.',
      ariaEntries,
    ),
    ...groupByNormalizedText(
      'CONTENT-TERM-CONSISTENCY',
      'Authored strings match across files, but concept equivalence and full-project scope are not proven.',
      termEntries,
    ),
  ];
}
