/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import moment from 'moment';

/** Formats derived from a custom `dateFormat`, see {@link resolveDateFormat}. */
export interface ResolvedDateFormat {
  /**
   * The format as written, shown on the button, in list labels and in the Custom range Absolute
   * fields. A format without time gets `HH:mm`, so ranges within a day stay apart.
   */
  display: string;
  /**
   * `display` extended to millisecond precision, written into the main input and the tooltip, and
   * into a Custom range Absolute field whose date `display` can't show exactly.
   */
  input: string;
  /** Formats accepted when parsing typed dates, most precise first. */
  parseFormats: string[];
}

const ESCAPED_TEXT_RE = /(\[[^\]]*\])/;
const TRAILING_LITERALS_RE = /(?:\[[^\]]*\]|[^A-Za-z[\]]|T)+$/;
const LOCALE_TOKENS: readonly moment.LongDateFormatKey[] = [
  'LTS',
  'LT',
  'LLLL',
  'LLL',
  'LL',
  'L',
  'llll',
  'lll',
  'll',
  'l',
];
const LOCALE_TOKEN_RE = new RegExp(LOCALE_TOKENS.join('|'), 'g');
const MAX_LOCALE_EXPANSIONS = 5;

/**
 * A date with distinct, unambiguous parts: another year, day ≠ month, afternoon hour. Built in
 * the time zone moment uses, which can differ from the browser's, so the hour stays afternoon.
 */
const getSampleDate = (): moment.Moment => moment([2001, 1, 3, 16, 5, 6, 789]);

/** Whether a format segment is escaped `[text]`, which moment prints as is. */
const isEscapedText = (segment: string): boolean => segment.startsWith('[');

/** Applies `transform` to the parts of a format that are not escaped `[text]`. */
const mapTokens = (format: string, transform: (tokens: string) => string): string =>
  format
    .split(ESCAPED_TEXT_RE)
    .map((segment) => (isEscapedText(segment) ? segment : transform(segment)))
    .join('');

/** Returns only the tokens of a format, without its escaped `[text]`. */
const stripEscapedText = (format: string): string =>
  format
    .split(ESCAPED_TEXT_RE)
    .filter((segment) => !isEscapedText(segment))
    .join('');

/** Replaces locale tokens like `LLL` with the tokens they stand for. */
const expandLocaleTokens = (format: string): string => {
  const localeData = moment.localeData();
  let expanded = format;

  for (let pass = 0; pass < MAX_LOCALE_EXPANSIONS; pass++) {
    const next = mapTokens(expanded, (tokens) =>
      tokens.replace(LOCALE_TOKEN_RE, (token) => {
        const key = LOCALE_TOKENS.find((localeToken) => localeToken === token);
        return key ? localeData.longDateFormat(key) : token;
      })
    );
    if (next === expanded) break;
    expanded = next;
  }

  return expanded;
};

/** Inserts `insertion` after the last match of `tokenRe` outside escaped text. */
const insertAfterLastToken = (format: string, tokenRe: RegExp, insertion: string): string => {
  const segments = format.split(ESCAPED_TEXT_RE);

  for (let index = segments.length - 1; index >= 0; index--) {
    const segment = segments[index];
    if (isEscapedText(segment)) continue;

    const lastMatch = [...segment.matchAll(tokenRe)].at(-1);
    if (lastMatch?.index === undefined) continue;

    const end = lastMatch.index + lastMatch[0].length;
    segments[index] = `${segment.slice(0, end)}${insertion}${segment.slice(end)}`;
    return segments.join('');
  }

  return format;
};

/** Adds whatever a format lacks to reach millisecond precision: time, seconds or milliseconds. */
const extendToMilliseconds = (format: string): string => {
  const tokens = stripEscapedText(format);

  if (/[SxX]/.test(tokens)) return format;
  if (tokens.includes('s')) return insertAfterLastToken(format, /s+/g, '.SSS');
  if (tokens.includes('m')) return insertAfterLastToken(format, /m+/g, ':ss.SSS');
  if (/[Hhk]/.test(tokens)) return format;
  return `${format} HH:mm:ss.SSS`;
};

/** Drops the milliseconds and the separator before them. */
const trimMilliseconds = (format: string): string =>
  mapTokens(format, (tokens) => tokens.replace(/[.,]?S+/g, ''));

/** Drops the seconds and the separator before them. */
const trimSeconds = (format: string): string =>
  mapTokens(format, (tokens) => tokens.replace(/[:.]?s+/g, ''));

/** Keeps what comes before the time, e.g. `DD.MM.YYYY [at] HH:mm` becomes `DD.MM.YYYY`. */
const trimTime = (format: string): string => {
  const kept: string[] = [];

  for (const segment of format.split(ESCAPED_TEXT_RE)) {
    const hourIndex = isEscapedText(segment) ? -1 : segment.search(/[Hhk]/);
    if (hourIndex === -1) {
      kept.push(segment);
      continue;
    }
    kept.push(segment.slice(0, hourIndex));
    break;
  }

  return kept.join('').replace(TRAILING_LITERALS_RE, '');
};

/** Whether the sample date, written and read back with `format`, comes out as `expected`. */
const readsBackAs = (format: string, expected: moment.Moment): boolean => {
  if (!format) return false;
  const parsed = moment(getSampleDate().format(format), format, true);
  return parsed.isValid() && parsed.valueOf() === expected.valueOf();
};

/** Builds the formats for `dateFormat`, or nothing when it can't carry a date exactly. */
const buildResolvedDateFormat = (dateFormat: string): ResolvedDateFormat | undefined => {
  const expanded = expandLocaleTokens(dateFormat);
  const input = extendToMilliseconds(expanded);
  if (!readsBackAs(input, getSampleDate())) return undefined;

  const toSeconds = trimMilliseconds(input);
  const toMinutes = trimSeconds(toSeconds);
  const shorterFormats = [
    { format: toSeconds, unit: 'second' },
    { format: toMinutes, unit: 'minute' },
    { format: trimTime(toMinutes), unit: 'day' },
  ] as const;

  const parseFormats = [
    input,
    ...shorterFormats
      .filter(({ format, unit }) => readsBackAs(format, getSampleDate().startOf(unit)))
      .map(({ format }) => format),
  ];

  const hasTime = /[Hhk]/.test(stripEscapedText(expanded));
  const display = hasTime ? dateFormat : `${dateFormat} HH:mm`;

  return {
    display,
    input,
    parseFormats: [...new Set(parseFormats)],
  };
};

const resolvedFormats = new Map<string, ResolvedDateFormat | undefined>();

/**
 * Derives the formats the picker needs from a custom date format.
 *
 * Returns `undefined` when there is no format, or when a date written with it
 * can't be read back exactly (no year, 12-hour clock without AM/PM, time only).
 * The picker then keeps its own format.
 */
export function resolveDateFormat(dateFormat?: string): ResolvedDateFormat | undefined {
  const trimmed = dateFormat?.trim();
  if (!trimmed) return undefined;

  const cacheKey = `${moment.locale()}|${trimmed}`;
  if (!resolvedFormats.has(cacheKey)) {
    resolvedFormats.set(cacheKey, buildResolvedDateFormat(trimmed));
  }
  return resolvedFormats.get(cacheKey);
}

/**
 * Writes `date` with the `display` format when it shows the date exactly, otherwise with
 * `input`, so seconds and milliseconds `display` leaves out aren't lost.
 */
export const formatDateExactly = (date: Date, { display, input }: ResolvedDateFormat): string => {
  const instant = moment(date);
  const text = instant.format(display);
  const readBack = moment(text, display, true);
  return readBack.isValid() && readBack.valueOf() === instant.valueOf()
    ? text
    : instant.format(input);
};
