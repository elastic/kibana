/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useRef,
  useMemo,
  useCallback,
  type PropsWithChildren,
  type RefObject,
  type MutableRefObject,
} from 'react';

import { useGeneratedHtmlId } from '@elastic/eui';

import { useAutoRefresh } from './hooks/use_auto_refresh';
import { useResolvedTimeRange } from './hooks/use_resolved_time_range';
import type {
  TimeRangeBounds,
  TimeRangeBoundsOption,
  TimeRange,
  TimeRangeTransformOptions,
  InitialFocus,
  CalendarOptions,
  DateRangePickerSettings,
  AutoRefreshSettings,
} from './types';
import { DATE_RANGE_INPUT_DELIMITER } from './constants';
import { hasRoundedOffset } from './utils';
import { isOutOfRange, textToTimeRange } from './parse';
import { prettifyValue } from './parse/prettify_value';
import {
  durationToDisplayShortText,
  timeRangeToDisplayText,
  timeRangeToFullFormattedText,
} from './format';
import type { DateRangePickerProps, DateRangePickerOnChangeProps } from './date_range_picker';
import type { TimeWindowButtonsConfig } from './date_range_picker_time_window_buttons';

// TODO agree on the final list
const DEFAULT_PRESETS: TimeRangeBoundsOption[] = [{ start: 'now/d', end: 'now/d', label: 'Today' }];

/** Public context value exposed to consumers via `useDateRangePickerContext`. */
export interface DateRangePickerContextValue {
  /** Current input text */
  text: string;
  /** Whether the current input is invalid */
  isInvalid: boolean;
  /** Update the input text */
  setText: (value: string) => void;
  /**
   * Apply the current text (or an explicit range) as the selected time range.
   * When called with a `TimeRangeBounds`, sets text to that range; otherwise applies current text.
   * Pass an optional `textOverride` to control the input value instead of generating it from the bounds.
   * Calls parent `onChange` and exits editing mode.
   */
  applyRange: (range?: TimeRangeBounds, textOverride?: string) => void;
  /**
   * The `minDate` prop resolved to a date, or `undefined` when it is not set. Resolved
   * again whenever the time range is, so it matches the range's validity.
   */
  minDate?: Date;
  /**
   * The `maxDate` prop resolved to a date (rounded up), or `undefined` when it is not set.
   * Resolved again whenever the time range is, so it matches the range's validity.
   */
  maxDate?: Date;
}

/** Internal context value used by sub-components. */
interface DateRangePickerInternalContextValue extends DateRangePickerContextValue {
  /** Same as the public `applyRange`, and returns the range it applied. */
  applyRange: (range?: TimeRangeBounds, textOverride?: string) => TimeRange;
  /**
   * Apply a preset, recent range or time window step by its bounds, unless the date limits
   * have moved past it since it was shown. In that case nothing is applied and the picker
   * resolves again, so the option shows as disabled.
   */
  applySelectableRange: (range: TimeRangeBounds, inputText: string) => void;
  /** Whether the picker is in editing mode (input focused, panel open) or idle. */
  isEditing: boolean;
  /** Toggle editing mode; restores previous text when exiting without applying. */
  setIsEditing: (value: boolean) => void;
  /** Whether to use EUI compressed form styling. */
  compressed: boolean;
  /** Controls whether the idle-state control collapses its text label. */
  collapsed: boolean;
  /** Predefined time range options shown in the Presets section. */
  presets: TimeRangeBoundsOption[];
  /** Recently used time ranges shown in the Recent section. */
  recent: TimeRangeBoundsOption[];
  /**
   * Assembled `{ presets, inputDateFormats, dateFormat, roundRelativeTime, timePrecision, locale }`
   * passed to `textToTimeRange`/`prettifyValue`/`timeRangeToDisplayText` and to
   * the part-level parser. Single source of truth so every call site forwards
   * the same options instead of rebuilding (and risking dropping) them by hand.
   */
  transformOptions: TimeRangeTransformOptions;
  /** Human-readable display text for the current time range (shown when idle). */
  displayText: string;
  /**
   * Whether a relative bound of the current range is rounded (e.g. `now-1y/y`).
   * Shown as a suffix next to `displayText` when idle, never in the input.
   */
  isRounded: boolean;
  /** Full formatted text including absolute dates, used for tooltips. */
  displayFullFormattedText: string;
  /** Short duration label (e.g., "15m"), or `null` if duration cannot be computed. */
  displayShortDuration: string | null;
  /** Ref to the text input element for focus management. */
  inputRef: RefObject<HTMLInputElement>;
  /** Ref to the trigger button for focus restoration. */
  buttonRef: RefObject<HTMLButtonElement>;
  /** Ref to the popover panel for click-outside detection. */
  panelRef: MutableRefObject<HTMLElement | null>;
  /** Generated HTML id for the dialog panel, used for ARIA `aria-controls`. */
  panelId: string;
  /** Optional initial focus target for the dialog panel. */
  initialFocus?: InitialFocus;
  /** Parsed time range derived from the current text input. */
  timeRange: TimeRange;
  /** Resolved time window buttons config, or `false` when disabled. */
  timeWindowButtonsConfig: TimeWindowButtonsConfig | false;
  /** Called when the user wants to save the current input time range as a preset. */
  onPresetSave?: (option: TimeRangeBoundsOption) => void;
  /** Called when the user wants to delete a saved preset. */
  onPresetDelete?: (option: TimeRangeBoundsOption) => void;
  /**
   * Called when the editing input text changes.
   * @beta
   */
  onInputChange?: (value: string) => void;
  /** Horizontal sizing behavior of the picker. */
  width: NonNullable<DateRangePickerProps['width']>;
  /** Whether the picker is disabled. */
  disabled: boolean;
  /** Tooltip shown on the control and time window buttons while disabled. */
  disabledTooltip?: React.ReactNode;
  /** Whether the picker shows its value but can't be edited. */
  readOnly: boolean;
  /** Whether a loading spinner is shown inside the form control. */
  isLoading: boolean;
  /** Calendar-specific options (e.g. first day of week). */
  calendarOptions?: CalendarOptions;
  /** Current picker display settings (e.g. rounding, time precision). */
  settings: DateRangePickerSettings;
  /** Called when the user changes a setting in the settings panel. */
  onSettingsChange: (settings: DateRangePickerSettings) => void;
  /** Current auto-refresh state. */
  autoRefresh?: AutoRefreshSettings;
  /** Called when the user changes the auto-refresh state. No-op when the prop is not set. */
  onAutoRefreshChange: (autoRefresh: AutoRefreshSettings) => void;
  /** Whether the auto-refresh controls show the state without letting the user change it, because `onAutoRefreshChange` was not provided. */
  isAutoRefreshReadOnly: boolean;
  /** Lowest refresh interval the user can set, in milliseconds. */
  autoRefreshMinIntervalMs?: number;
  /**
   * A valid time zone name from the IANA database, e.g. "America/Los_Angeles".
   * Used for calendar day boundaries and displayed in the panel footer.
   */
  timeZone?: string;
  /** Seconds until the next auto-refresh. While paused, this value is frozen at the last countdown value. `null` when auto-refresh is disabled or the interval is invalid. */
  autoRefreshSecondsRemaining: number | null;
  /** Toggles `autoRefresh.isPaused` (play/pause on the input append). No-op when `autoRefresh` is not set. */
  toggleAutoRefresh: () => void;
  /** Whether both `onRefresh` and `autoRefresh` were provided; gates the auto-refresh UI without exposing the callback. */
  hasAutoRefresh: boolean;
  /** Prepends the Kibana server basePath to a URL path. Identity function when not provided. */
  prependBasePath: (path: string) => string;
  /** Whether the current user can access the Advanced Settings management page. */
  canAccessAdvancedSettings: boolean;
}

const DateRangePickerContext = createContext<DateRangePickerInternalContextValue | null>(null);

/**
 * Hook to access the DateRangePicker context.
 * Must be used within a `DateRangePickerProvider`.
 */
export function useDateRangePickerContext(): DateRangePickerInternalContextValue {
  const context = useContext(DateRangePickerContext);
  if (!context) {
    throw new Error('useDateRangePickerContext must be used within a DateRangePickerProvider');
  }
  return context;
}

/**
 * Provider component that owns all DateRangePicker state.
 */
export function DateRangePickerProvider({
  children,
  value,
  defaultValue,
  onChange,
  inputDateFormats,
  dateFormat,
  locale,
  minDate,
  maxDate,
  isInvalid = false,
  disabled = false,
  disabledTooltip,
  readOnly = false,
  isLoading = false,
  compressed = true,
  collapsed = false,
  showTimeWindowButtons = false,
  presets = DEFAULT_PRESETS,
  recent = [],
  onPresetSave,
  onPresetDelete,
  onInputChange,
  width = 'auto',
  calendarOptions,
  settings = { roundRelativeTime: false },
  onSettingsChange,
  autoRefresh,
  onAutoRefreshChange: onAutoRefreshChangeProp,
  autoRefreshMinIntervalMs,
  timeZone,
  onRefresh,
  refreshEpoch,
  resolveEpoch,
  displayNow,
  prependBasePath: prependBasePathProp,
  canAccessAdvancedSettings = false,
}: PropsWithChildren<DateRangePickerProps>) {
  const prependBasePath = useCallback(
    (path: string) => (prependBasePathProp ? prependBasePathProp(path) : path),
    [prependBasePathProp]
  );
  const timePrecision = settings.timePrecision ?? 's';
  const transformOptions: TimeRangeTransformOptions = useMemo(
    () => ({
      presets,
      inputDateFormats,
      dateFormat,
      roundRelativeTime: settings.roundRelativeTime,
      timePrecision,
      locale,
      minDate,
      maxDate,
      displayNow,
    }),
    [
      presets,
      inputDateFormats,
      dateFormat,
      settings.roundRelativeTime,
      timePrecision,
      locale,
      minDate,
      maxDate,
      displayNow,
    ]
  );
  const inputRef = useRef<HTMLInputElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const panelId = useGeneratedHtmlId({ prefix: 'dateRangePickerPanel' });
  const lastValidText = useRef('');
  const [isEditing, setIsEditing] = useState<boolean>(false);
  const isEditingRef = useRef(isEditing);
  isEditingRef.current = isEditing;
  const [text, setText] = useState<string>(() =>
    prettifyValue(value ?? defaultValue ?? '', transformOptions)
  );
  // Relative bounds (e.g. `now-15m`) resolve against the clock, so the resolved dates (and the
  // absolute dates displayed from them) go stale while `text` is unchanged. Re-resolve on every
  // refresh: signalled by the host through `refreshEpoch` / `resolveEpoch`, or fired by the
  // internal auto-refresh timer. Also after applying a range, or refusing one that the date
  // limits have moved past.
  const [resolveCount, setResolveCount] = useState(0);
  const onAutoRefresh = useMemo(
    () =>
      onRefresh &&
      (() => {
        setResolveCount((count) => count + 1);
        onRefresh();
      }),
    [onRefresh]
  );
  // Keep `undefined` distinct from `0` so the first real epoch signal still re-resolves.
  const { timeRange, dateLimits } = useResolvedTimeRange(
    text,
    transformOptions,
    `${refreshEpoch}:${resolveEpoch}:${resolveCount}`
  );
  const displayText = useMemo(
    () => timeRangeToDisplayText(timeRange, transformOptions),
    [timeRange, transformOptions]
  );
  const displayFullFormattedText = useMemo(
    () => timeRangeToFullFormattedText(timeRange, { ...transformOptions, timePrecision: 'ms' }),
    [timeRange, transformOptions]
  );
  const isRounded = hasRoundedOffset(timeRange);
  const duration =
    timeRange.startDate && timeRange.endDate
      ? { startDate: timeRange.startDate, endDate: timeRange.endDate }
      : null;
  const displayShortDuration = duration
    ? durationToDisplayShortText(duration.startDate, duration.endDate)
    : null;

  useEffect(() => {
    if (typeof value === 'string' && !isEditingRef.current) {
      setText(prettifyValue(value, transformOptions));
    }
  }, [value, transformOptions]);

  const timeWindowButtonsConfig: TimeWindowButtonsConfig | false = useMemo(
    () =>
      showTimeWindowButtons === false
        ? false
        : showTimeWindowButtons === true
          ? {}
          : showTimeWindowButtons,
    [showTimeWindowButtons]
  );

  const setIsEditingWithRestore = useCallback(
    (editing: boolean) => {
      if (editing && text) {
        lastValidText.current = text;
      }
      if (!editing) {
        if (typeof value === 'string') {
          setText(prettifyValue(value, transformOptions));
        } else if (lastValidText.current) {
          setText(lastValidText.current);
        }
        lastValidText.current = '';
      }
      setIsEditing(editing);
    },
    [text, value, transformOptions]
  );

  const hasAutoRefresh = !!onRefresh && !!autoRefresh;

  const refreshTimerPaused = !hasAutoRefresh || !autoRefresh?.isEnabled || autoRefresh.isPaused;

  const { secondsRemaining: autoRefreshSecondsRemaining } = useAutoRefresh({
    isPaused: refreshTimerPaused,
    intervalMs: autoRefresh?.isEnabled ? autoRefresh.intervalMs : 0,
    onRefresh: onAutoRefresh,
    refreshEpoch,
  });

  const onAutoRefreshChange = useCallback(
    (next: AutoRefreshSettings) => onAutoRefreshChangeProp?.(next),
    [onAutoRefreshChangeProp]
  );

  const isAutoRefreshReadOnly = !onAutoRefreshChangeProp;

  const toggleAutoRefresh = useCallback(() => {
    if (!autoRefresh) return;

    onAutoRefreshChange({ ...autoRefresh, isPaused: !autoRefresh.isPaused });
  }, [autoRefresh, onAutoRefreshChange]);

  /** Set the applied range as the input, call `onChange`, and exit editing mode. */
  const commitRange = useCallback(
    (rangeToApply: TimeRange) => {
      setText(rangeToApply.value);
      // Resolve again even if the text is unchanged, so the picker matches what `onChange` got
      setResolveCount((count) => count + 1);
      onChange({
        start: rangeToApply.start,
        end: rangeToApply.end,
        startDate: rangeToApply.startDate,
        endDate: rangeToApply.endDate,
        value: rangeToApply.value,
        isInvalid: rangeToApply.isInvalid,
        invalidReason: rangeToApply.invalidReason,
      } satisfies DateRangePickerOnChangeProps);
      setIsEditing(false);
    },
    [onChange]
  );

  /**
   * Parse the range to apply at the moment of applying, so relative limits are checked against
   * the current time.
   */
  const parseRangeToApply = useCallback(
    (range?: TimeRangeBounds, textOverride?: string): TimeRange => {
      if (!range) return textToTimeRange(textOverride ?? text, transformOptions);

      const rangeText = textOverride ?? `${range.start} ${DATE_RANGE_INPUT_DELIMITER} ${range.end}`;
      const parsed = textToTimeRange(rangeText, transformOptions);
      // When the caller provides absolute bounds (no datemath), preserve them
      // as-is so UTC ISO strings from calendar / time window buttons aren't
      // re-parsed into a different format. Datemath bounds (containing "now")
      // go through the parser which may apply rounding.
      const preserveBounds = !range.start.includes('now') && !range.end.includes('now');
      return preserveBounds ? { ...parsed, start: range.start, end: range.end } : parsed;
    },
    [text, transformOptions]
  );

  const applyRange = useCallback(
    (range?: TimeRangeBounds, textOverride?: string): TimeRange => {
      const rangeToApply = parseRangeToApply(range, textOverride);
      commitRange(rangeToApply);
      return rangeToApply;
    },
    [commitRange, parseRangeToApply]
  );

  const applySelectableRange = useCallback(
    (range: TimeRangeBounds, inputText: string) => {
      const rangeToApply = parseRangeToApply(range, inputText);
      if (isOutOfRange(rangeToApply)) {
        setResolveCount((count) => count + 1);
        return;
      }
      commitRange(rangeToApply);
    },
    [commitRange, parseRangeToApply]
  );

  const contextValue = useMemo<DateRangePickerInternalContextValue>(
    () => ({
      text,
      isInvalid,
      setText,
      applyRange,
      applySelectableRange,
      minDate: dateLimits.minDate,
      maxDate: dateLimits.maxDate,
      isEditing,
      setIsEditing: setIsEditingWithRestore,
      compressed,
      collapsed,
      displayText,
      isRounded,
      displayFullFormattedText,
      displayShortDuration,
      inputRef,
      buttonRef,
      panelRef,
      panelId,
      timeRange,
      timeWindowButtonsConfig,
      presets,
      recent,
      transformOptions,
      onPresetSave,
      onPresetDelete,
      onInputChange,
      width,
      disabled,
      disabledTooltip,
      readOnly,
      isLoading,
      calendarOptions,
      settings,
      onSettingsChange,
      autoRefresh,
      onAutoRefreshChange,
      isAutoRefreshReadOnly,
      autoRefreshMinIntervalMs,
      timeZone,
      autoRefreshSecondsRemaining,
      toggleAutoRefresh,
      hasAutoRefresh,
      prependBasePath,
      canAccessAdvancedSettings,
    }),
    [
      text,
      isInvalid,
      applyRange,
      applySelectableRange,
      dateLimits,
      isEditing,
      setIsEditingWithRestore,
      compressed,
      collapsed,
      displayText,
      isRounded,
      displayFullFormattedText,
      displayShortDuration,
      panelId,
      timeRange,
      timeWindowButtonsConfig,
      presets,
      recent,
      transformOptions,
      onPresetSave,
      onPresetDelete,
      onInputChange,
      width,
      disabled,
      disabledTooltip,
      readOnly,
      isLoading,
      calendarOptions,
      settings,
      onSettingsChange,
      autoRefresh,
      onAutoRefreshChange,
      isAutoRefreshReadOnly,
      autoRefreshMinIntervalMs,
      timeZone,
      autoRefreshSecondsRemaining,
      toggleAutoRefresh,
      hasAutoRefresh,
      prependBasePath,
      canAccessAdvancedSettings,
    ]
  );

  return (
    <DateRangePickerContext.Provider value={contextValue}>
      {children}
    </DateRangePickerContext.Provider>
  );
}
