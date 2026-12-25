/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { RefObject } from 'react';

import type {
  DATE_TYPE_ABSOLUTE,
  DATE_TYPE_RELATIVE,
  DATE_TYPE_NOW,
  MODIFICATION_INCREASE,
  MODIFICATION_DECREASE,
} from './constants';

export type DateType = typeof DATE_TYPE_ABSOLUTE | typeof DATE_TYPE_RELATIVE | typeof DATE_TYPE_NOW;

/** Direction an arrow key steps a selected range part. */
export type ModificationAction = typeof MODIFICATION_INCREASE | typeof MODIFICATION_DECREASE;

/** Canonical date-math time units */
export type TimeUnit = 'ms' | 's' | 'm' | 'h' | 'd' | 'w' | 'M' | 'y';

/** Structured offset extracted from a relative date-math string like `now-7d/d` */
export interface DateOffset {
  /** Signed offset. Negative = past, positive = future. */
  count: number;
  /** Time unit for the offset */
  unit: TimeUnit;
  /** Optional rounding unit (the `/d` in `now-1d/d`) */
  roundTo?: TimeUnit;
}

/** Elastic dataMath string or ISO 8601 yyyy-MM-ddTHH:mm:ss.SSSZ e.g. 2025-12-23T08:15:13Z */
export type DateString = string;

/**
 * Determines which element receives focus when ArrowDown is pressed from the input.
 * A string is treated as a CSS selector resolved against the panel; a ref points
 * to the element directly. When unset, defaults to the panel div itself.
 */
export type InitialFocus = RefObject<HTMLElement | null> | string;

export interface TimeRangeBounds {
  end: DateString;
  start: DateString;
}

/** Used for presets and recent options */
export interface TimeRangeBoundsOption extends TimeRangeBounds {
  label?: string;
  /**
   * Whether the option belongs to the user. Options owned by configuration set
   * this to `false` so they cannot be removed from the UI.
   * @default true
   */
  isEditable?: boolean;
}

/** Zero-based weekday index: 0 for Sunday through 6 for Saturday. */
export type FirstDayOfWeek = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/** Calendar-specific configuration options. */
export interface CalendarOptions {
  /**
   * First day of the week: 0 for Sunday through 6 for Saturday.
   * @default 0
   */
  firstDayOfWeek?: FirstDayOfWeek;
}

export interface TimeRangeTransformOptions {
  presets?: TimeRangeBoundsOption[];
  /** Additional accepted delimiter (on top of the built-in `'to'`, `'until'`, and `'-'`) */
  delimiter?: string;
  /**
   * Additional moment format strings accepted when parsing absolute dates typed
   * by the user. Tried before the built-in formats. Does not affect display,
   * see `dateFormat`.
   */
  inputDateFormats?: string[];
  /**
   * Moment format used for absolute dates instead of the picker's own, e.g. a
   * customized Kibana `dateFormat` setting. The button, list labels and the
   * Custom range Absolute field show it as written. The main input and the
   * tooltip add the time, seconds or milliseconds it lacks, so re-applying a
   * range doesn't shorten it. Dates typed in it also parse.
   *
   * Ignored when a date written with it can't be read back exactly, e.g. a
   * format without a year.
   */
  dateFormat?: string;
  /**
   * Controls rounding of relative time range bounds (strings containing
   * `now`); bare `now` bounds are unaffected.
   * - `true`: keep existing rounding; if absent, infer it for each bound
   *   from its own offset unit (`/d` for week-and-above, next finer unit
   *   otherwise).
   * - `false` / `undefined`: leave the bounds as-is, preserving any
   *   rounding the user or a preset provided.
   * @default undefined
   */
  roundRelativeTime?: boolean;
  /**
   * Epoch milliseconds that relative bounds (e.g. `now-15m`) resolve against.
   * @default the current time
   * @beta
   */
  displayNow?: number;
  /**
   * Sub-minute precision applied when formatting absolute timestamps for display.
   * Never affects the resolved range bounds. Ignored while `dateFormat` is used.
   * @default 's'
   */
  timePrecision?: TimePrecision;
  /**
   * Locale used to recognise and generate named ranges, natural-language
   * durations/instants, and delimiters. English is always recognised
   * alongside the active locale. Shorthand datemath, unix timestamps, and
   * absolute dates are unaffected (locale-invariant).
   * @default `i18n.getLocale()`
   */
  locale?: string;
  /**
   * Earliest instant a range may start at, as datemath (e.g. `now-30d`) or an
   * ISO date. A range starting earlier is invalid (`beforeMinDate`).
   */
  minDate?: DateString;
  /**
   * Latest instant a range may end at, as datemath (e.g. `now`) or an ISO
   * date. Datemath rounds up, like a range end. A range ending later is
   * invalid (`afterMaxDate`).
   */
  maxDate?: DateString;
}

/**
 * Options accepted by the display formatters. Deliberately excludes
 * `inputDateFormats` and `roundRelativeTime`: those only shape parsing, and
 * the button, presets list, and tooltip must never pick up a consumer's input
 * format. Only `dateFormat` changes how absolute dates are shown. Also
 * excludes `minDate` and `maxDate`, which only decide validity.
 */
export type TimeRangeFormatOptions = Omit<
  TimeRangeTransformOptions,
  'inputDateFormats' | 'roundRelativeTime' | 'minDate' | 'maxDate'
>;

/** The `minDate` and `maxDate` limits resolved to dates. A limit that is not set or doesn't parse is `undefined`. */
export interface ResolvedDateLimits {
  minDate?: Date;
  maxDate?: Date;
}

/**
 * Why a time range is invalid:
 * - `'unparsable'`: the text isn't a time range.
 * - `'startAfterEnd'`: the start is later than the end.
 * - `'beforeMinDate'`: the start is earlier than `minDate`.
 * - `'afterMaxDate'`: the end is later than `maxDate`.
 */
export type TimeRangeInvalidReason =
  | 'unparsable'
  | 'startAfterEnd'
  | 'beforeMinDate'
  | 'afterMaxDate';

/** Time unit for the auto-refresh interval. */
export type AutoRefreshIntervalUnit = 's' | 'm' | 'h';

/** Auto-refresh state, passed to the picker as `autoRefresh`. */
export interface AutoRefreshSettings {
  /**
   * When true, shows the play/pause button and allows the timer to run (controlled with `isPaused`).
   * Toggled from the auto-refresh switch, not from the append control.
   */
  isEnabled: boolean;
  /**
   * When `isEnabled` is true, whether the refresh interval timer is running (`false`) or paused (`true`).
   */
  isPaused: boolean;
  /** Refresh interval in milliseconds. */
  intervalMs: number;
  /**
   * The unit used to display the interval count.
   * Auto-determined from `intervalMs` when absent.
   */
  intervalDisplayUnit?: AutoRefreshIntervalUnit;
}

/** Controls sub-minute precision shown in absolute timestamps. */
export type TimePrecision = 's' | 'ms' | 'm';

/** User-facing settings exposed by the date range picker settings panel. */
export interface DateRangePickerSettings {
  /**
   * When true, relative time range bounds round to a full unit one step
   * finer than their offset unit (e.g. `now-1h` → `now-1h/m`).
   * @default false
   */
  roundRelativeTime: boolean;
  /**
   * Controls sub-minute precision shown in absolute timestamps.
   * - `'s'` — show seconds (default behaviour when omitted).
   * - `'ms'` — show seconds and milliseconds.
   * - `'m'` — show only hours and minutes.
   *
   * When set, a toggle is shown in the Settings panel. When omitted the
   * toggle is hidden and seconds are shown by default.
   *
   * Display only: the resolved range bounds always keep full millisecond
   * precision, so selecting a day in the calendar still ends at `23:59:59.999`.
   */
  timePrecision?: TimePrecision;
}

export interface TimeRange {
  value: string;
  start: DateString;
  end: DateString;
  startDate: Date | null;
  endDate: Date | null;
  type: [DateType, DateType];
  isNaturalLanguage: boolean;
  isInvalid: boolean;
  /** Why the range is invalid. Set only when `isInvalid` is true. */
  invalidReason?: TimeRangeInvalidReason;
  /** Non-null only when the start bound is RELATIVE */
  startOffset: DateOffset | null;
  /** Non-null only when the end bound is RELATIVE */
  endOffset: DateOffset | null;
}
