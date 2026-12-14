/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Document } from '@langchain/core/documents';
import type { AttackDiscovery } from '@kbn/elastic-assistant-common';

/**
 * Short aliases (`AL1`, `AL2`, ...) for the alert `_id` values in the prompt.
 *
 * A model that copies a 64-character `_id` with a one or two character slip makes the hallucination
 * filter drop an otherwise correct discovery. Presenting the alerts under short aliases removes the
 * copy task. The aliases are mapped back to the real `_id` values before the discoveries reach the
 * hallucination filter, so an alias that is not in the map stays as written and is still rejected.
 */

// the `_id` line of an anonymized alert document; any value is aliased, not only 64 hex characters
const ID_LINE = /(^|\n)(_id,)([^\n,]+)(?=\n|$)/;
const PREFIX_CANDIDATES = ['A', 'AL', 'ID'] as const;
const FALLBACK_PREFIX = 'ZZ';

const TEXT_FIELDS = [
  'title',
  'summaryMarkdown',
  'detailsMarkdown',
  'entitySummaryMarkdown',
] as const;

export interface AliasedAlerts {
  /** the alerts with each `_id` line replaced by its alias */
  alerts: Document[];
  /** alias to the real `_id`; empty when none of the alerts has an `_id` line */
  aliasToId: Map<string, string>;
  prefix: string;
}

export interface RestoreAliasesStats {
  /** cited ids that needed normalizing (quotes, brackets, case, trailing punctuation) before lookup */
  normalized: number;
  /** cited ids that are not an alias of this generation; they are left as written */
  unknown: number;
}

const withoutIdLine = (content: string): string => content.replace(ID_LINE, '$1');

/** First prefix whose numbered form does not already occur in the alert text outside the `_id` line. */
const choosePrefix = (alerts: Document[]): string =>
  PREFIX_CANDIDATES.find(
    (prefix) =>
      !alerts.some(({ pageContent }) =>
        new RegExp(`\\b${prefix}\\d+\\b`).test(withoutIdLine(pageContent))
      )
  ) ?? FALLBACK_PREFIX;

/** Replaces the `_id` value of each alert document with a short alias. */
export const aliasAlertIds = (alerts: Document[]): AliasedAlerts => {
  const aliasToId = new Map<string, string>();
  const prefix = choosePrefix(alerts);

  const aliased = alerts.map((doc, index) => {
    const alias = `${prefix}${index + 1}`;
    const pageContent = doc.pageContent.replace(
      ID_LINE,
      (_match: string, before: string, key: string, id: string) => {
        aliasToId.set(alias, id);
        return `${before}${key}${alias}`;
      }
    );

    return { ...doc, pageContent };
  });

  return { alerts: aliased, aliasToId, prefix };
};

/** Puts the real `_id` values back into alert documents that were aliased with `aliasAlertIds`. */
export const restoreAlertIdsInDocuments = (
  alerts: Document[],
  aliasToId: Map<string, string>
): Document[] =>
  aliasToId.size === 0
    ? alerts
    : alerts.map((doc) => ({
        ...doc,
        pageContent: doc.pageContent.replace(
          ID_LINE,
          (match: string, before: string, key: string, alias: string) => {
            const id = aliasToId.get(alias);
            return id != null ? `${before}${key}${id}` : match;
          }
        ),
      }));

/** Tolerates quotes, backticks, brackets, trailing punctuation and lower case around an alias. */
const normalizeAlias = (value: string): string =>
  value
    .trim()
    .replace(/^[`'"[(]+|[`'")\],.;:]+$/g, '')
    .toUpperCase();

/** Removes alias citations such as "(AL8-AL9)" or "AL12" that a model may write into the text fields. */
const scrubAliasesInText = (text: string, prefix: string): string => {
  const token = `${prefix}\\d+`;
  const group = new RegExp(`\\s*\\((?:\\s*\\b${token}\\b\\s*(?:[,;–—-]|and|&)?\\s*)+\\)`, 'g');
  const bare = new RegExp(`\\s*\\b${token}\\b`, 'g');

  return text.replace(group, '').replace(bare, '');
};

/**
 * Maps the aliases cited in each discovery's `alertIds` back to the real `_id` values and removes
 * alias citations from the text fields. An id that is not an alias of this generation is left as
 * written, so the hallucination filter still rejects it.
 */
export const restoreAlertIds = ({
  aliasToId,
  discoveries,
  prefix,
}: {
  aliasToId: Map<string, string>;
  discoveries: AttackDiscovery[] | null;
  prefix: string;
}): { discoveries: AttackDiscovery[] | null; stats: RestoreAliasesStats } => {
  const stats: RestoreAliasesStats = { normalized: 0, unknown: 0 };

  if (discoveries == null || aliasToId.size === 0) {
    return { discoveries, stats };
  }

  const restored = discoveries.map((discovery) => {
    const alertIds = (discovery.alertIds ?? []).map((cited) => {
      const direct = aliasToId.get(cited);
      if (direct != null) {
        return direct;
      }

      const normalized = aliasToId.get(normalizeAlias(cited));
      if (normalized != null) {
        stats.normalized += 1;
        return normalized;
      }

      stats.unknown += 1;
      return cited;
    });

    const scrubbedText = Object.fromEntries(
      TEXT_FIELDS.flatMap((field) => {
        const value = discovery[field];
        return typeof value === 'string' ? [[field, scrubAliasesInText(value, prefix)]] : [];
      })
    );

    return { ...discovery, ...scrubbedText, alertIds };
  });

  return { discoveries: restored, stats };
};
