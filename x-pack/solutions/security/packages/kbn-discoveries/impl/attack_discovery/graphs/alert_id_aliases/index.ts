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
const FALLBACK_LETTER = 'Z';
const FALLBACK_MIN_LENGTH = 2;

// a letters-then-digits token such as `A1` or `host7`; the leading word boundary keeps the scan linear
const NUMBERED_TOKEN = /\b([A-Za-z]+)\d+\b/g;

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

/**
 * First prefix whose numbered form does not already occur in the alert text outside the `_id` line.
 * When all candidates occur, a run of `Z` is used, one letter longer until it is free.
 */
const choosePrefix = (alerts: Document[]): string => {
  const used = new Set<string>();
  for (const { pageContent } of alerts) {
    for (const [, letters] of withoutIdLine(pageContent).matchAll(NUMBERED_TOKEN)) {
      used.add(letters);
    }
  }

  const candidate = PREFIX_CANDIDATES.find((prefix) => !used.has(prefix));
  if (candidate != null) {
    return candidate;
  }

  let length = FALLBACK_MIN_LENGTH;
  while (used.has(FALLBACK_LETTER.repeat(length))) {
    length += 1;
  }
  return FALLBACK_LETTER.repeat(length);
};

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

const LEADING_TRIM = new Set(['`', "'", '"', '[', '(']);
const TRAILING_TRIM = new Set(['`', "'", '"', ')', ']', ',', '.', ';', ':']);

/** Tolerates quotes, backticks, brackets, trailing punctuation and lower case around an alias. */
const normalizeAlias = (value: string): string => {
  const trimmed = value.trim();
  let start = 0;
  let end = trimmed.length;
  while (start < end && LEADING_TRIM.has(trimmed[start])) {
    start += 1;
  }
  while (end > start && TRAILING_TRIM.has(trimmed[end - 1])) {
    end -= 1;
  }
  return trimmed.slice(start, end).toUpperCase();
};

const isWordChar = (char: string | undefined): boolean => char != null && /\w/.test(char);
const isSpace = (char: string | undefined): boolean => char != null && /\s/.test(char);
const isDigit = (char: string | undefined): boolean => char != null && char >= '0' && char <= '9';
const GROUP_SEPARATORS = new Set([',', ';', '–', '—', '-', '&']);

/** The end of an alias token that starts at `index` (`AL12`), or -1 when there is none. */
const aliasEnd = (text: string, index: number, prefix: string): number => {
  if (isWordChar(text[index - 1]) || !text.startsWith(prefix, index)) {
    return -1;
  }
  let end = index + prefix.length;
  const digitsStart = end;
  while (isDigit(text[end])) {
    end += 1;
  }
  return end > digitsStart && !isWordChar(text[end]) ? end : -1;
};

/**
 * The end (exclusive) of a parenthesized list of aliases such as `(AL8-AL9)` or `(AL1, AL2 and AL3)`
 * that opens at `index`, or -1 when the text there is not such a list. The scan only moves forward and
 * stops at the first character that does not belong to the list, so it is linear in the text.
 */
const aliasGroupEnd = (text: string, index: number, prefix: string): number => {
  let position = index + 1;
  let aliases = 0;
  while (position < text.length) {
    while (isSpace(text[position])) {
      position += 1;
    }
    if (text[position] === ')') {
      return aliases > 0 ? position + 1 : -1;
    }
    const end = aliasEnd(text, position, prefix);
    if (end === -1) {
      return -1;
    }
    aliases += 1;
    position = end;
    while (isSpace(text[position])) {
      position += 1;
    }
    if (GROUP_SEPARATORS.has(text[position])) {
      position += 1;
    } else if (text.startsWith('and', position) && !isWordChar(text[position + 3])) {
      position += 3;
    }
  }
  return -1;
};

const trimTrailingSpace = (parts: string[]): void => {
  while (parts.length > 0) {
    const last = parts[parts.length - 1];
    const trimmed = last.trimEnd();
    if (trimmed.length === last.length) {
      return;
    }
    if (trimmed.length > 0) {
      parts[parts.length - 1] = trimmed;
      return;
    }
    parts.pop();
  }
};

/**
 * Removes alias citations such as "(AL8-AL9)" or "AL12" that a model may write into the text fields,
 * together with the whitespace before them. A single forward scan, not a regular expression, because
 * the text is model output.
 */
const scrubAliasesInText = (text: string, prefix: string): string => {
  const parts: string[] = [];
  let kept = 0;
  let index = 0;

  while (index < text.length) {
    const end =
      text[index] === '(' ? aliasGroupEnd(text, index, prefix) : aliasEnd(text, index, prefix);

    if (end === -1) {
      index += 1;
    } else {
      parts.push(text.slice(kept, index));
      trimTrailingSpace(parts);
      kept = end;
      index = end;
    }
  }

  parts.push(text.slice(kept));
  return parts.join('');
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
