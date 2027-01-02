/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { md, serializeMarkdown } from '@elastic/isomer-sdk/markdown';
import { i18n } from '@kbn/i18n';
import { LIST_ITEM, oneLine, splitLead } from '../../lib';
import { affectedLabel, moreLabel } from '../labels';
import type { NotifiableInvestigation } from '../types';
import { MAX_AFFECTED } from './affected';

export const FINDING_LABELS = {
  happened: i18n.translate('xpack.nightshiftIsomer.investigation.finding.happened', {
    defaultMessage: 'What happened',
  }),
  impact: i18n.translate('xpack.nightshiftIsomer.investigation.finding.impact', {
    defaultMessage: 'Impact',
  }),
  conclusion: i18n.translate('xpack.nightshiftIsomer.investigation.finding.conclusion', {
    defaultMessage: 'Conclusion',
  }),
} as const;

export type FindingKind = keyof typeof FINDING_LABELS;

export interface Finding {
  kind: FindingKind;
  lead: string;
  detail: string;
  /** What the impact chart shows, cut on its own so a long detail cannot drop it. */
  evidence?: string;
}

/** Returns a finding's text as Markdown, quoting a conclusion that is not a list. */
export const findingBody = (kind: FindingKind, text: string): string =>
  serializeMarkdown(
    kind === 'conclusion' && !LIST_ITEM.test(text)
      ? md.blockquote(md.authored(text))
      : md.authored(text)
  );

const affectedLine = (entities: ReadonlyArray<{ name: string }> = []): string => {
  const names = entities.map(({ name }) => oneLine(name)).filter(Boolean);
  if (names.length === 0) {
    return '';
  }
  const hidden = names.length - MAX_AFFECTED;
  return serializeMarkdown(
    md.paragraph(
      affectedLabel(),
      ' ',
      ...names
        .slice(0, MAX_AFFECTED)
        .flatMap((name, index) => (index > 0 ? [', ', md.code(name)] : [md.code(name)])),
      ...(hidden > 0 ? [` ${moreLabel(hidden)}`] : [])
    )
  );
};

/** The impact leads with its summary, else with what its chart shows, else with who is affected. */
const impactOf = (impact: NotifiableInvestigation['impact']): Finding | undefined => {
  const summary = impact?.summary?.trim();
  const evidence = impact?.description?.trim() ?? '';
  if (summary) {
    const { lead, rest } = splitLead(summary);
    return { kind: 'impact', lead, detail: rest, evidence };
  }
  if (evidence && !evidence.startsWith('|')) {
    const { lead, rest } = splitLead(evidence);
    return { kind: 'impact', lead, detail: rest };
  }
  const lead = affectedLine(impact?.entities);
  return lead || evidence ? { kind: 'impact', lead, detail: '', evidence } : undefined;
};

/** Reads the findings an investigation has, in display order: each one's first sentence, and the rest. */
export const findingsOf = ({ summary, verdict, impact }: NotifiableInvestigation): Finding[] => {
  const happened = summary?.trim() ? splitLead(summary) : undefined;
  const concluded = verdict?.trim() ? splitLead(verdict) : undefined;
  const found: Array<Finding | undefined> = [
    happened && { kind: 'happened', lead: happened.lead, detail: happened.rest },
    impactOf(impact),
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
