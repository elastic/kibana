/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { md, serializeMarkdown } from '@elastic/isomer-sdk/markdown';
import { oneLine, splitLead } from '../../lib';
import type { NotifiableInvestigation } from '../types';

const MAX_AFFECTED = 5;

export const FINDING_LABELS = {
  happened: 'What happened',
  impact: 'Impact',
  conclusion: 'Conclusion',
} as const;

export interface Finding {
  kind: keyof typeof FINDING_LABELS;
  lead: string;
  detail: string;
  /** Kept whole after the detail is cut, so a long detail cannot drop it. */
  tail?: string;
}

const affectedLine = (impact: NotifiableInvestigation['impact']): string => {
  const names = (impact?.entities ?? []).map(({ name }) => oneLine(name)).filter(Boolean);
  if (names.length === 0) {
    return '';
  }
  const hidden = names.length - MAX_AFFECTED;
  return serializeMarkdown(
    md.paragraph(
      'Affected: ',
      ...names
        .slice(0, MAX_AFFECTED)
        .flatMap((name, index) => (index > 0 ? [', ', md.code(name)] : [md.code(name)])),
      ...(hidden > 0 ? [` +${hidden} more`] : [])
    )
  );
};

/** Reads the findings an investigation has, in display order. */
export const findingsOf = ({ summary, verdict, impact }: NotifiableInvestigation): Finding[] => {
  const happened = summary?.trim() ? splitLead(summary) : undefined;
  const impacted = impact?.summary?.trim() ? splitLead(impact.summary) : undefined;
  const affected = affectedLine(impact);
  const concluded = verdict?.trim() ? splitLead(verdict) : undefined;
  const found: Array<Finding | undefined> = [
    happened && { kind: 'happened', lead: happened.lead, detail: happened.rest },
    impacted
      ? { kind: 'impact', lead: impacted.lead, detail: impacted.rest, tail: affected }
      : affected
        ? { kind: 'impact', lead: affected, detail: '' }
        : undefined,
    concluded && { kind: 'conclusion', lead: concluded.lead, detail: concluded.rest },
  ];
  // A lead another finding already states moves into its details, so no sentence is lost.
  const seen = new Set<string>();
  return found
    .filter((finding): finding is Finding => Boolean(finding))
    .map((finding) => {
      const key = oneLine(finding.lead).toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        return finding;
      }
      return {
        ...finding,
        lead: '',
        detail: [finding.lead, finding.detail].filter(Boolean).join('\n\n'),
      };
    });
};
