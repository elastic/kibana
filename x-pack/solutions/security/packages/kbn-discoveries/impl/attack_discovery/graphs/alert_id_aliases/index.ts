/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Document } from '@langchain/core/documents';
import type { AttackDiscovery } from '@kbn/elastic-assistant-common';

/**
 * Short aliases (`A1`, `A2`, ...) for the alert `_id` values in the prompt. The prefix is `A`, or `AL`
 * or `ID` when `A<n>` already occurs in the alert text, so an alias never collides with alert content.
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
      // upper case, because the scrub and the id restore accept an alias in any letter case
      used.add(letters.toUpperCase());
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
        // ID_LINE has no `g` flag, so only the first `_id,` line of a document is aliased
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
const isHorizontalSpace = (char: string | undefined): boolean => char === ' ' || char === '\t';
const isDigit = (char: string | undefined): boolean => char != null && char >= '0' && char <= '9';

const SEPARATOR_CHARS = new Set([',', ';', '/', '&', '+', '–', '—', '-']);
const SEPARATOR_WORDS = ['and', 'or', 'to', 'through'] as const;
const CLOSER_BY_OPENER = new Map([
  ['(', ')'],
  ['[', ']'],
]);
const LIST_PUNCTUATION = new Set([',', ';', ':']);
const SENTENCE_END = new Set(['.', '!', '?']);

interface ScrubContext {
  /** the alias prefix of this generation, such as `A` or `AL` */
  prefix: string;
  /** only these aliases are removed from the text; other tokens that look like an alias are content */
  aliasToId: Map<string, string>;
}

/** The end of a whole word from `words` that starts at `index`, or -1 when there is none. */
const wordEnd = (text: string, index: number, words: readonly string[]): number => {
  const word = words.find(
    (candidate) =>
      text.slice(index, index + candidate.length).toLowerCase() === candidate &&
      !isWordChar(text[index + candidate.length])
  );
  return word == null ? -1 : index + word.length;
};

/**
 * The end of an alias of this generation that starts at `index` (`AL12`, in any letter case), or -1
 * when there is none. A token that only looks like an alias (`A01`, or `A200` when there are fewer
 * alerts) is not one.
 */
const aliasEnd = (text: string, index: number, { prefix, aliasToId }: ScrubContext): number => {
  if (
    isWordChar(text[index - 1]) ||
    text.slice(index, index + prefix.length).toUpperCase() !== prefix
  ) {
    return -1;
  }
  const digitsStart = index + prefix.length;
  let end = digitsStart;
  while (isDigit(text[end])) {
    end += 1;
  }
  if (end === digitsStart || isWordChar(text[end])) {
    return -1;
  }
  return aliasToId.has(text.slice(index, end).toUpperCase()) ? end : -1;
};

const skipSpace = (text: string, index: number): number => {
  let position = index;
  while (isSpace(text[position])) {
    position += 1;
  }
  return position;
};

const skipHorizontalSpace = (text: string, index: number): number => {
  let position = index;
  while (isHorizontalSpace(text[position])) {
    position += 1;
  }
  return position;
};

/** Where the next citation of a list starts: after the spaces, one separator and a conjunction, if any. */
const separatorEnd = (text: string, from: number): number => {
  let position = skipSpace(text, from);
  if (SEPARATOR_CHARS.has(text[position])) {
    position = skipSpace(text, position + 1);
  }
  const word = wordEnd(text, position, SEPARATOR_WORDS);
  return skipSpace(text, word === -1 ? position : word);
};

/**
 * The end of a list of citations that starts at `index`: `unit` citations joined by separators such as
 * `, `, ` and `, `, and `, `/`, `-` or only spaces. Stops after the last citation, so a conjunction that
 * is followed by ordinary text stays. The scan only moves forward, so it is linear in the text.
 */
const listEnd = (text: string, index: number, unit: (at: number) => number): number => {
  let end = unit(index);
  if (end === -1) {
    return -1;
  }
  let next = unit(separatorEnd(text, end));
  while (next !== -1) {
    end = next;
    next = unit(separatorEnd(text, end));
  }
  return end;
};

const WRAPPERS = ['**', '`'] as const;

/** An alias, optionally wrapped in backticks or bold (`` `AL1` ``, `**AL1**`). */
const wrappedAliasEnd = (text: string, index: number, context: ScrubContext): number => {
  const wrapper = WRAPPERS.find((candidate) => text.startsWith(candidate, index));
  if (wrapper == null) {
    return aliasEnd(text, index, context);
  }
  const end = aliasEnd(text, index + wrapper.length, context);
  return end !== -1 && text.startsWith(wrapper, end) ? end + wrapper.length : -1;
};

/** The end of a group such as `(AL1, AL2 and AL3)` or `[AL1]` that opens at `index`, or -1. */
const groupEnd = (text: string, index: number, context: ScrubContext): number => {
  const closer = CLOSER_BY_OPENER.get(text[index]);
  if (closer == null) {
    return -1;
  }
  const end = listEnd(text, skipSpace(text, index + 1), (at) => wrappedAliasEnd(text, at, context));
  if (end === -1) {
    return -1;
  }
  const close = skipSpace(text, end);
  return text[close] === closer ? close + 1 : -1;
};

/**
 * The end of the citation that starts at `index`, or -1 when there is none: an alias or a group of
 * aliases, or several of them joined by separators (`AL1, AL2 and AL3`, `[AL1], [AL2]`, `AL1/AL2`,
 * `AL1 to AL3`).
 */
const citationEnd = (text: string, index: number, context: ScrubContext): number =>
  listEnd(text, index, (at) => {
    const group = groupEnd(text, at, context);
    return group === -1 ? wrappedAliasEnd(text, at, context) : group;
  });

const lastChar = (parts: string[]): string | undefined => {
  const last = parts[parts.length - 1];
  return last?.[last.length - 1];
};

const dropLastChar = (parts: string[]): void => {
  const last = parts[parts.length - 1];
  if (last.length > 1) {
    parts[parts.length - 1] = last.slice(0, -1);
  } else {
    parts.pop();
  }
};

/** Removes the spaces and tabs before a citation; a line break stays, so the line does not merge with the one before. */
const trimTrailingSpace = (parts: string[]): void => {
  while (parts.length > 0) {
    const last = parts[parts.length - 1];
    let trimmedEnd = last.length;
    while (trimmedEnd > 0 && isHorizontalSpace(last[trimmedEnd - 1])) {
      trimmedEnd -= 1;
    }
    const trimmed = last.slice(0, trimmedEnd);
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
 * Where the text continues after a removed citation that ends at `end`, so the removal leaves no stray
 * space or punctuation: a separator that followed the citation is dropped when another one (or the
 * start of the text) precedes it, a colon or comma before a full stop is dropped, and the space after
 * an opening bracket is not kept. `parts` holds the text before the citation and may lose its last
 * character.
 */
const resumeAfterCitation = (text: string, end: number, parts: string[]): number => {
  const previous = lastChar(parts);
  const next = skipSpace(text, end);
  const nextChar = text[next];

  if (previous == null) {
    return LIST_PUNCTUATION.has(nextChar) ? skipSpace(text, next + 1) : next;
  }
  if (previous === '\n') {
    const sameLine = skipHorizontalSpace(text, end);
    return LIST_PUNCTUATION.has(text[sameLine])
      ? skipHorizontalSpace(text, sameLine + 1)
      : sameLine;
  }
  if (CLOSER_BY_OPENER.has(previous)) {
    return next;
  }
  if (LIST_PUNCTUATION.has(previous)) {
    if (LIST_PUNCTUATION.has(nextChar)) {
      return next + 1;
    }
    if (SENTENCE_END.has(nextChar)) {
      dropLastChar(parts);
      return next;
    }
  }
  return end;
};

/**
 * The alias in a field token such as `{{ _id AL1 }}`, as `{ start, end }`, or null. A model may write
 * the `_id` of an alert this way; the real id goes back into the token instead of being removed.
 */
const idTokenAlias = (
  text: string,
  index: number,
  context: ScrubContext
): { start: number; end: number } | null => {
  if (!text.startsWith('{{', index)) {
    return null;
  }
  const field = skipSpace(text, index + 2);
  if (!text.startsWith('_id', field) || !isSpace(text[field + 3])) {
    return null;
  }
  const start = skipSpace(text, field + 3);
  const end = aliasEnd(text, start, context);
  return end === -1 ? null : { start, end };
};

/**
 * Removes alias citations such as "(AL8-AL9)", "AL12", "AL1, AL2 and AL3" or "[AL1], [AL2]" that a model
 * may write into the text fields, with the separators between them, and tidies what is left around the
 * removal. A single forward scan, not a regular expression, because the text is model output.
 */
const scrubAliasesInText = (text: string, context: ScrubContext): string => {
  const parts: string[] = [];
  let kept = 0;
  let index = 0;

  while (index < text.length) {
    const idToken = idTokenAlias(text, index, context);
    const end = idToken == null ? citationEnd(text, index, context) : -1;

    if (idToken != null) {
      const id = context.aliasToId.get(text.slice(idToken.start, idToken.end).toUpperCase());
      parts.push(text.slice(kept, idToken.start), id ?? '');
      kept = idToken.end;
      index = kept;
    } else if (end === -1) {
      index += 1;
    } else {
      const piece = text.slice(kept, index);
      if (piece.length > 0) {
        parts.push(piece);
      }
      trimTrailingSpace(parts);
      kept = resumeAfterCitation(text, end, parts);
      index = kept;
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
        return typeof value === 'string'
          ? [[field, scrubAliasesInText(value, { aliasToId, prefix })]]
          : [];
      })
    );

    return { ...discovery, ...scrubbedText, alertIds };
  });

  return { discoveries: restored, stats };
};
