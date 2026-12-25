/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import dateMath from '@elastic/datemath';
import { i18n } from '@kbn/i18n';
import moment from 'moment';

import {
  CHAINED_DATE_MATH_RE,
  DATE_TYPE_ABSOLUTE,
  DATE_TYPE_NOW,
  DATE_TYPE_RELATIVE,
  ROUND_UNIT_MAP,
} from '../constants';
import type {
  DateType,
  DateString,
  DateOffset,
  TimeUnit,
  TimeRange,
  TimeRangeTransformOptions,
  TimeRangeBoundsOption,
} from '../types';
import { resolveDateFormat } from '../format/resolve_date_format';
import { getInvalidReason, resolveDateLimits, snapRoundedBoundToLimit } from './date_limits';
import {
  ENGLISH_GRAMMAR,
  findDelimiterSplits,
  getCompiledGrammar,
  normalizeDigits,
  resolveUnit,
  type CompiledGrammar,
  type CompiledTemplate,
  type DelimiterSpec,
} from './locale_grammar';

// ---------------------------------------------------------------------------
// Absolute-date formats — deliberately locale-invariant (localized absolute-
// date parsing is a deferred phase; see the i18n plan doc).
// ---------------------------------------------------------------------------

const ABSOLUTE_FORMATS: string[] = [
  // Canonical Kibana (with @ separator)
  'MMM D, YYYY @ HH:mm:ss.SSS',
  'MMM D, YYYY @ HH:mm:ss',
  'MMM D, YYYY @ HH:mm',
  'MMM D, YYYY @ HH',

  // DateRangePicker default (milliseconds → minutes, with and without comma after day)
  'MMM D, YYYY, HH:mm:ss.SSS',
  'MMM D YYYY, HH:mm:ss.SSS',
  'MMM D, YYYY, HH:mm:ss',
  'MMM D YYYY, HH:mm:ss',
  'MMM D, YYYY, HH:mm',
  'MMM D YYYY, HH:mm',
  'MMM D, YYYY',
  'MMM D YYYY',
  'MMM D, HH:mm',
  'MMM D',

  // ISO 8601 date with simple time
  'YYYY-MM-DD H:mm',

  // US-style (M/D handles 1- and 2-digit month/day)
  'M/D/YYYY H:mm',
  'M/D H:mm',
  'M/D/YYYY',
  'M/D',

  // RFC 2822 (with/without day-of-week, with/without seconds, with/without numeric offset)
  'ddd, DD MMM YYYY HH:mm:ss ZZ',
  'ddd, DD MMM YYYY HH:mm ZZ',
  'DD MMM YYYY HH:mm:ss ZZ',
  'DD MMM YYYY HH:mm ZZ',
  'ddd, DD MMM YYYY HH:mm:ss',
  'ddd, DD MMM YYYY HH:mm',
  'DD MMM YYYY HH:mm:ss',
  'DD MMM YYYY HH:mm',
];

/**
 * Builds a reverse map from `"start|end"` bounds keys to the shortest alias
 * that resolves to those bounds. When multiple aliases point to the same
 * canonical named range, the shortest one wins. English-only — aliases like
 * `td`/`yd`/`tmr` are English mnemonics; locales don't define their own
 * unless one clearly wants them (none do today).
 */
function buildBoundsToAliasMap(): ReadonlyMap<string, string> {
  const map = new Map<string, string>();
  for (const [alias, canonical] of Object.entries(ENGLISH_GRAMMAR.namedRangeAliases)) {
    const range = ENGLISH_GRAMMAR.namedRanges[canonical];
    if (!range) continue;
    const key = `${range.start}|${range.end}`;
    const existing = map.get(key);
    if (!existing || alias.length < existing.length) {
      map.set(key, alias);
    }
  }
  return map;
}

const boundsToAlias = buildBoundsToAliasMap();

/**
 * Returns the shorthand alias for a named range identified by its bounds,
 * or `null` if no alias exists.
 *
 * @example
 * getNamedRangeAlias('now/d', 'now/d')       // "td"
 * getNamedRangeAlias('now-1d/d', 'now-1d/d') // "yd"
 * getNamedRangeAlias('now-15m', 'now')        // null
 */
export function getNamedRangeAlias(start: string, end: string): string | null {
  return boundsToAlias.get(`${start}|${end}`) ?? null;
}

/**
 * Resolves a named range alias to its canonical name, or returns the
 * input unchanged if it is not an alias. English-only — see
 * {@link buildBoundsToAliasMap}.
 *
 * @example
 * resolveNamedRangeAlias('td')    // "today"
 * resolveNamedRangeAlias('yd')    // "yesterday"
 * resolveNamedRangeAlias('today') // "today"
 */
export function resolveNamedRangeAlias(text: string): string {
  return ENGLISH_GRAMMAR.namedRangeAliases[text.toLowerCase()] ?? text;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Matches text against preset labels (case-insensitive). */
export function matchPreset(
  text: string,
  presets: TimeRangeBoundsOption[]
): TimeRangeBoundsOption | undefined {
  const lower = text.trim().toLowerCase();
  return presets.find((preset) => preset.label?.toLowerCase() === lower);
}

/**
 * Parses free-form text into a structured {@link TimeRange}.
 *
 * Supports presets, named ranges, natural durations/instants, shorthand
 * datemath, unix timestamps, and absolute dates. Named ranges, durations,
 * instants, and delimiters are matched against `options.locale` merged with
 * English, so English is always parseable alongside whichever locale is
 * active. Shorthand datemath, unix timestamps, and absolute dates are
 * locale-invariant.
 *
 * Relative bounds and the `minDate` / `maxDate` limits resolve against
 * `forceNow`, which defaults to `options.displayNow` or else the current time.
 */
export function textToTimeRange(
  text: string,
  options?: TimeRangeTransformOptions,
  forceNow: Date = new Date(options?.displayNow ?? Date.now())
): TimeRange {
  const trimmed = normalizeDigits(text.trim());
  if (!trimmed) return buildInvalidRange(text);

  const {
    presets = [],
    delimiter,
    inputDateFormats = [],
    dateFormat,
    roundRelativeTime,
    locale,
    minDate,
    maxDate,
  } = options ?? {};
  const compiled = getCompiledGrammar(locale ?? i18n.getLocale());
  const customFormats = resolveDateFormat(dateFormat)?.parseFormats ?? [];
  const formats = [...customFormats, ...inputDateFormats, ...ABSOLUTE_FORMATS];
  const buildOptions: BuildRangeOptions = { formats, limits: { minDate, maxDate }, forceNow };

  // (1) Preset label match
  const preset = matchPreset(trimmed, presets);
  if (preset) {
    const roundedStart = applyRelativeRounding(preset.start, roundRelativeTime);
    const roundedEnd = applyRelativeRounding(preset.end, roundRelativeTime);
    return buildRange(text, roundedStart, roundedEnd, true, buildOptions);
  }

  // (2) Named range ("today", "yesterday", "this week", ...) or alias ("td", "yd", "tmr")
  const lower = trimmed.toLowerCase();
  const canonicalKey = compiled.namedRangeAliases[lower] ?? lower;
  const named = compiled.namedRanges[canonicalKey];
  if (named) {
    return buildRange(text, named.start, named.end, true, buildOptions);
  }

  // (3) Natural duration ("last 7 minutes", "next 3 days")
  const duration = matchNaturalDuration(trimmed, compiled);
  if (duration) {
    const roundedStart = applyRelativeRounding(duration.start, roundRelativeTime);
    const roundedEnd = applyRelativeRounding(duration.end, roundRelativeTime);
    return buildRange(text, roundedStart, roundedEnd, true, buildOptions);
  }

  // (4) Try splitting on delimiters (extra + locale grammar + universal dash).
  // Every occurrence of every delimiter is a CANDIDATE, accepted only when
  // both sides parse — a delimiter word may equally appear inside a phrase
  // (French "il y a 3 jours" contains the accent-less delimiter "a"), in which
  // case the wrong occurrences fail side-parsing and the right one (or the
  // whole-text instant path below) wins.
  const splitDelimiters: DelimiterSpec[] = [
    ...(delimiter ? [{ text: delimiter }] : []),
    ...compiled.delimiters,
    { text: '-' },
  ];
  for (const splitDelimiter of splitDelimiters) {
    for (const candidate of findDelimiterSplits(trimmed, splitDelimiter)) {
      const startDateString = instantToDateString(candidate.left, compiled, formats, customFormats);
      const endDateString = instantToDateString(
        stripRangeEndSuffix(candidate.right, compiled),
        compiled,
        formats,
        customFormats
      );
      if (startDateString && endDateString) {
        const roundedStart = applyRelativeRounding(startDateString, roundRelativeTime);
        const roundedEnd = applyRelativeRounding(endDateString, roundRelativeTime);
        return buildRange(text, roundedStart, roundedEnd, false, buildOptions);
      }
    }
  }

  // (5) Single instant (no delimiter candidate produced two parseable sides)
  const dateString = instantToDateString(trimmed, compiled, formats, customFormats);
  if (!dateString) return buildInvalidRange(text);

  if (dateString.startsWith('now+')) {
    const roundedEnd = applyRelativeRounding(dateString, roundRelativeTime);
    return buildRange(text, 'now', roundedEnd, false, buildOptions);
  }
  const roundedStart = applyRelativeRounding(dateString, roundRelativeTime);
  return buildRange(text, roundedStart, 'now', false, buildOptions);
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/** Parses a unix timestamp string (10-digit seconds or 13-digit milliseconds) to a `Date`. */
function unixTimestampToDate(text: string): Date | null {
  if (/^\d{10}$/.test(text)) return new Date(parseInt(text, 10) * 1000);
  if (/^\d{13}$/.test(text)) return new Date(parseInt(text, 10));
  return null;
}

function dateStringToType(dateString: DateString): DateType {
  if (dateString === 'now') return DATE_TYPE_NOW;
  if (dateString.includes('now')) return DATE_TYPE_RELATIVE;
  return DATE_TYPE_ABSOLUTE;
}

/** Extracts a structured {@link DateOffset} from a datemath string like `now-7d/d`. */
function dateStringToOffset(dateString: DateString): DateOffset | null {
  const match = dateString.match(/^now([+-])(\d+)([a-zA-Z]+)(?:\/([smhdwMy]))?$/);
  if (!match) return null;
  const [, operator, digits, unit, roundUnit] = match;
  return {
    count: operator === '-' ? -parseInt(digits, 10) : parseInt(digits, 10),
    unit: unit as TimeUnit,
    ...(roundUnit ? { roundTo: roundUnit as TimeUnit } : {}),
  };
}

/**
 * Applies the rounding suffix on a relative datemath bound (`start` or `end`)
 * when `roundRelativeTime` is `true`.
 *
 * - `true` — keeps existing rounding; when absent, appends `/{roundUnit}`
 *   inferred from the bound's own offset unit via {@link ROUND_UNIT_MAP}.
 * - `false` / `undefined` — returns the string unchanged (preserves any
 *   rounding the user or a preset provided).
 *
 * Bare `'now'` and non-relative strings are always returned as-is.
 */
function applyRelativeRounding(
  bound: DateString,
  roundRelativeTime: boolean | undefined
): DateString {
  if (!roundRelativeTime) return bound;
  if (bound === 'now' || !bound.includes('now')) return bound;

  const offset = dateStringToOffset(bound);
  if (!offset) return bound;
  if (offset.roundTo) return bound;

  const roundUnit = ROUND_UNIT_MAP[offset.unit];
  if (!roundUnit) return bound;

  return `${bound}/${roundUnit}`;
}

/**
 * Parses chained Elasticsearch date math (e.g. `now/y+3M`, `-1y/y+3M`).
 */
function parseChainedDateMath(text: string): DateString | null {
  const match = text.match(CHAINED_DATE_MATH_RE);
  if (!match) return null;

  const [, nowPrefix, ops] = match;
  // A leading rounding with no `now` (`/d`) is not a valid standalone expression.
  if (!nowPrefix && ops.startsWith('/')) return null;

  const expression = `now${ops}`;
  const parsed = dateMath.parse(expression);
  return parsed?.isValid() ? expression : null;
}

/**
 * Converts a single text fragment into a {@link DateString}.
 * Tries (in order): "now", shorthand, natural instant, unix timestamp,
 * chained/rounding-only date math, the custom date format, absolute formats,
 * and dateMath/ISO fallback.
 */
function instantToDateString(
  text: string,
  compiled: CompiledGrammar,
  formats: string[],
  customFormats: string[]
): DateString | null {
  const trimmed = text.trim();

  if (compiled.nowKeywords.includes(trimmed.toLowerCase())) return 'now';

  // Shorthand: "7d", "-7d", "+7d", "now-7d/d", "500ms"
  const shorthandMatch = trimmed.match(compiled.shorthandRegex);
  if (shorthandMatch) {
    const unit = resolveUnit(shorthandMatch[4], compiled.unitAliases);
    // A bare count+unit in a prefix-required unit reads as a calendar date
    // ("22日" is the 22nd, "2025年" is the year 2025), never a duration —
    // only the unambiguous now/sign-prefixed forms parse as shorthand. The
    // bare form falls through and rejects via the vocabulary guard below.
    const hasPrefix = Boolean(shorthandMatch[1]) || shorthandMatch[2] !== '';
    if (unit && (hasPrefix || !compiled.shorthandPrefixRequired.has(shorthandMatch[4]))) {
      const operator = shorthandMatch[2] === '+' ? '+' : '-';
      return `now${operator}${shorthandMatch[3]}${unit}${shorthandMatch[5] ?? ''}`;
    }
  }

  // Natural instant: "7 minutes ago", "in 7 minutes"
  const instant = matchNaturalInstant(trimmed, compiled);
  if (instant) return instant;

  const unixDate = unixTimestampToDate(trimmed);
  if (unixDate) return unixDate.toISOString();

  // Before the vocabulary guard: unit letters in these expressions are also grammar words.
  const chained = parseChainedDateMath(trimmed);
  if (chained) return chained;

  // Also before the vocabulary guard: a custom format may write grammar words, e.g. `YYYY年MM月DD日`.
  if (customFormats.length) {
    const customDate = moment(trimmed, customFormats, true);
    if (customDate.isValid()) return customDate.toISOString();
  }

  // Natural-language vocabulary (a unit word, direction word, or instant
  // marker) that reached this point is a failed PHRASE, not an absolute
  // date — reject it rather than let the forgiving absolute-date fallback
  // misread it ("5 minutes to spare" would otherwise parse as May 1).
  if (containsGrammarVocabulary(trimmed, compiled)) return null;

  // Absolute date / ISO fallback — normalize to ISO so that
  // timeRange.start/end and onChange always emit ISO or dateMath strings.
  const absoluteDate = dateStringToDate(trimmed, formats);
  if (absoluteDate !== null) return absoluteDate.toISOString();

  return null;
}

/**
 * Strips a locale range-end suffix from the END side of a delimited range —
 * the Japanese circumfix "から…まで": "3日前から今まで" splits on the から
 * delimiter, then まで is stripped here so the side parses as "今". No-ops
 * when no suffix matches or nothing would remain.
 */
function stripRangeEndSuffix(text: string, compiled: CompiledGrammar): string {
  const trimmed = text.trim();
  for (const suffix of compiled.rangeEndSuffixes) {
    if (trimmed.length > suffix.length && trimmed.endsWith(suffix)) {
      return trimmed.slice(0, -suffix.length).trim();
    }
  }
  return trimmed;
}

/**
 * True when any standalone word of `text` is part of the grammar's natural
 * language, or when `text` CONTAINS a CJK vocabulary word. CJK needs the
 * substring check because its text has no inter-word spacing — a glued failed
 * phrase ("最近7天啊") or an unsupported CJK date ("2024年1月22日", deferred)
 * never splits into a matchable standalone word.
 */
function containsGrammarVocabulary(text: string, compiled: CompiledGrammar): boolean {
  const lower = text.toLowerCase();
  return (
    lower
      .split(/[^\p{L}\p{M}\p{N}]+/u)
      .some((word) => word !== '' && compiled.vocabulary.has(word)) ||
    compiled.cjkVocabulary.some((word) => lower.includes(word))
  );
}

/**
 * Converts a {@link DateString} to a `Date`, returning `null` if unrecognised.
 *
 * Handles absolute formats (strict then forgiving), ISO 8601, and datemath.
 * Unix timestamps are handled upstream by `instantToDateString` before this is called.
 */
function dateStringToDate(
  dateString: DateString,
  formats: string[],
  options?: { roundUp?: boolean; forceNow?: Date }
): Date | null {
  const strict = moment(dateString, formats, true);
  if (strict.isValid()) return strict.toDate();

  // Resolve ISO dates and datemath expressions before forgiving mode, which
  // can produce false positives with short formats like M/D.
  const isIsoDate = /^\d{4}-\d{2}-\d{2}(T|\s+\d|$)/.test(dateString);
  const isDateMath = dateString === 'now' || /^now[/|+-]/.test(dateString);
  if (isIsoDate || isDateMath) {
    const parsed = dateMath.parse(dateString, options);
    return parsed?.isValid() ? parsed.toDate() : null;
  }

  if (formats.length) {
    const forgiving = moment(dateString, formats);
    if (forgiving.isValid()) return forgiving.toDate();
  }

  return null;
}

interface BuildRangeOptions {
  formats: string[];
  limits: Pick<TimeRangeTransformOptions, 'minDate' | 'maxDate'>;
  /** Instant both bounds and the limits resolve against. */
  forceNow: Date;
}

/**
 * Builds a complete {@link TimeRange} from start/end datemath strings,
 * resolving dates, types, and offsets automatically. A bound that crosses
 * `minDate` or `maxDate` only because it is rounded snaps to the limit.
 */
function buildRange(
  text: string,
  roundedStart: DateString,
  roundedEnd: DateString,
  isNaturalLanguage: boolean,
  { formats, limits, forceNow }: BuildRangeOptions
): TimeRange {
  const start = snapRoundedBoundToLimit(roundedStart, 'start', limits, forceNow);
  const end = snapRoundedBoundToLimit(roundedEnd, 'end', limits, forceNow);
  const startType = dateStringToType(start);
  const endType = dateStringToType(end);
  const range: TimeRange = {
    value: text,
    start,
    end,
    startDate: dateStringToDate(start, formats, { forceNow }),
    endDate: dateStringToDate(end, formats, { roundUp: true, forceNow }),
    type: [startType, endType],
    isNaturalLanguage,
    startOffset: startType === DATE_TYPE_RELATIVE ? dateStringToOffset(start) : null,
    endOffset: endType === DATE_TYPE_RELATIVE ? dateStringToOffset(end) : null,
    isInvalid: true,
  };
  range.invalidReason = getInvalidReason(range, resolveDateLimits(limits, forceNow));
  range.isInvalid = range.invalidReason !== undefined;
  return range;
}

function buildInvalidRange(text: string): TimeRange {
  return {
    value: text,
    start: '',
    end: '',
    startDate: null,
    endDate: null,
    type: [DATE_TYPE_ABSOLUTE, DATE_TYPE_ABSOLUTE],
    isNaturalLanguage: false,
    isInvalid: true,
    invalidReason: 'unparsable',
    startOffset: null,
    endOffset: null,
  };
}

/** Tries each compiled template against the text, returning the first successful match or `null`. */
function matchTemplates(
  text: string,
  templates: CompiledTemplate[],
  aliases: Record<string, TimeUnit>,
  buildResult: (count: string, unit: TimeUnit) => string
): string | null {
  for (const t of templates) {
    const match = text.match(t.regex);
    if (match) {
      const unit = resolveUnit(match[t.unitGroup], aliases);
      if (unit) return buildResult(match[t.countGroup], unit);
    }
  }
  return null;
}

function matchNaturalDuration(
  text: string,
  compiled: CompiledGrammar
): { start: DateString; end: DateString } | null {
  const past = matchTemplates(
    text,
    compiled.durationPast,
    compiled.unitAliases,
    (count, unit) => `now-${count}${unit}`
  );
  if (past) return { start: past, end: 'now' };

  const future = matchTemplates(
    text,
    compiled.durationFuture,
    compiled.unitAliases,
    (count, unit) => `now+${count}${unit}`
  );
  if (future) return { start: 'now', end: future };

  return null;
}

function matchNaturalInstant(text: string, compiled: CompiledGrammar): DateString | null {
  return (
    matchTemplates(
      text,
      compiled.instantPast,
      compiled.unitAliases,
      (count, unit) => `now-${count}${unit}`
    ) ??
    matchTemplates(
      text,
      compiled.instantFuture,
      compiled.unitAliases,
      (count, unit) => `now+${count}${unit}`
    )
  );
}
