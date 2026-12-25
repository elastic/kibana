/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useState, useCallback, useEffect, useMemo, useRef, type FormEvent } from 'react';

import { css } from '@emotion/react';
import moment from 'moment';
import {
  EuiButtonGroup,
  EuiFieldNumber,
  EuiSelect,
  EuiFieldText,
  EuiButton,
  EuiCheckbox,
  EuiFormRow,
  EuiText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormFieldset,
  EuiButtonEmpty,
  EuiFormAppend,
  useGeneratedHtmlId,
  copyToClipboard,
  EuiToolTip,
  useEuiFontSize,
} from '@elastic/eui';
import { KbnDangerCallout } from '@kbn/ui-callout';

import {
  PanelContainer,
  PanelHeader,
  PanelBody,
  PanelBodySection,
  PanelFooter,
  SubPanelHeading,
} from '../date_range_picker_panel_ui';
import { useDateRangePickerContext } from '../date_range_picker_context';
import {
  dateMathToRelativeParts,
  applyTimePrecision,
  formatDateExactly,
  resolveDateFormat,
  type ResolvedDateFormat,
} from '../format';
import { isOutOfRange } from '../parse';
import type { DateString, DateType, DateOffset, TimeUnit } from '../types';
import {
  DATE_TYPE_ABSOLUTE,
  DATE_TYPE_RELATIVE,
  DATE_TYPE_NOW,
  DEFAULT_DATE_FORMAT,
  UNIT_SHORT_TO_FULL_MAP,
  UNIT_DISPLAY_ABBREV,
  DATE_RANGE_INPUT_DELIMITER,
} from '../constants';
import { useDateRangePickerPanelNavigation } from '../date_range_picker_panel_navigation';
import { customTimeRangePanelTexts } from '../translations';

/** Options for relative time unit/direction selection */
const UNIT_DIRECTION_OPTIONS = [
  ...Object.entries(UNIT_SHORT_TO_FULL_MAP).map(([short, full]) => ({
    value: `${short}_past`,
    text: customTimeRangePanelTexts.unitPastSuffix(full),
  })),
  // EuiSelect does not support grouping, this is temporary workaround
  { value: '', text: '---', disabled: true },
  ...Object.entries(UNIT_SHORT_TO_FULL_MAP).map(([short, full]) => ({
    value: `${short}_future`,
    text: customTimeRangePanelTexts.unitFutureSuffix(full),
  })),
];

/** Default date offset value to show on the relative selection part */
const DEFAULT_RELATIVE: DateOffset = { count: -15, unit: 'm' };

/** Whether `count` can be applied as a relative offset count: a whole number above zero. */
const isApplicableCount = (count: number): boolean => Number.isInteger(count) && count > 0;

interface DatePartState {
  type: DateType;
  relativeOffset: DateOffset;
  absoluteText: string;
}

interface DatePartPickerProps {
  label: string;
  side: 'start' | 'end';
  state: DatePartState;
  onChange: (next: DatePartState) => void;
  error?: string;
}

/**
 * Picker for one side of the range: tab group (Relative / Absolute / Now) plus conditional controls.
 * The relative count can be empty while typing. While it holds a count that can't be applied
 * (empty, decimal or zero), the range uses the count the field had when it got focus, and the
 * field shows that count again once it loses focus.
 */
const DatePartPicker = ({ label, side, state, onChange, error }: DatePartPickerProps) => {
  const tabGroupId = useGeneratedHtmlId({ prefix: 'datePartTab' });
  const fonts = useEuiFontSize('xs');
  const [countDraft, setCountDraft] = useState<string | null>(null);
  const countOnFocusRef = useRef(Math.abs(state.relativeOffset.count));

  const sideLabel = side === 'start' ? 'Start' : 'End';

  const tabOptions = useMemo(
    () => [
      {
        id: `${tabGroupId}_${DATE_TYPE_RELATIVE}`,
        label: customTimeRangePanelTexts.relativeTab,
        'data-test-subj': `dateRangePicker${sideLabel}RelativeTab`,
      },
      {
        id: `${tabGroupId}_${DATE_TYPE_ABSOLUTE}`,
        label: customTimeRangePanelTexts.absoluteTab,
        'data-test-subj': `dateRangePicker${sideLabel}AbsoluteTab`,
      },
      {
        id: `${tabGroupId}_${DATE_TYPE_NOW}`,
        label: customTimeRangePanelTexts.nowTab,
        'data-test-subj': `dateRangePicker${sideLabel}NowTab`,
      },
    ],
    [tabGroupId, sideLabel]
  );

  const selectedTabId = `${tabGroupId}_${state.type}`;

  const onTabChange = useCallback(
    (optionId: string) => {
      const type = optionId.split('_').pop() as DateType;
      onChange({ ...state, type });
    },
    [state, onChange]
  );

  const onCountFocus = useCallback(() => {
    countOnFocusRef.current = Math.abs(state.relativeOffset.count);
  }, [state.relativeOffset.count]);

  const onCountChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const { value } = e.target;
      setCountDraft(value);

      const typedCount = Number(value);
      const absCount = isApplicableCount(typedCount) ? typedCount : countOnFocusRef.current;
      const isFuture = state.relativeOffset.count >= 0;
      const count = isFuture ? absCount : -absCount;
      if (count === state.relativeOffset.count) return;

      onChange({ ...state, relativeOffset: { ...state.relativeOffset, count } });
    },
    [state, onChange]
  );

  const onCountBlur = useCallback(() => setCountDraft(null), []);

  const onUnitDirectionChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      const [unit, dir] = e.target.value.split('_');
      const isFuture = dir === 'future';
      const absCount = Math.abs(state.relativeOffset.count);
      onChange({
        ...state,
        relativeOffset: {
          ...state.relativeOffset,
          unit: unit as TimeUnit,
          count: isFuture ? absCount : -absCount,
        },
      });
    },
    [state, onChange]
  );

  const onAbsoluteTextChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      onChange({ ...state, absoluteText: e.target.value });
    },
    [state, onChange]
  );

  const isStart = side === 'start';

  return (
    <div data-test-subj={`dateRangePicker${side === 'start' ? 'Start' : 'End'}DatePart`}>
      <EuiFormFieldset legend={{ children: label }}>
        <EuiFlexGroup gutterSize="s" direction="column" responsive={false}>
          <EuiButtonGroup
            legend={label}
            options={tabOptions}
            idSelected={selectedTabId}
            onChange={onTabChange}
            buttonSize="compressed"
            isFullWidth
          />

          {state.type === DATE_TYPE_RELATIVE && (
            <EuiFlexGroup gutterSize="s" responsive={false}>
              <EuiFlexItem grow={false} style={{ width: 80 }}>
                <EuiFieldNumber
                  compressed
                  value={countDraft ?? Math.abs(state.relativeOffset.count)}
                  onFocus={onCountFocus}
                  onChange={onCountChange}
                  onBlur={onCountBlur}
                  min={1}
                  step={1}
                  aria-label={customTimeRangePanelTexts.countAriaLabel}
                  data-test-subj={`dateRangePicker${sideLabel}RelativeCount`}
                />
              </EuiFlexItem>
              <EuiFlexItem>
                <EuiSelect
                  compressed
                  options={UNIT_DIRECTION_OPTIONS}
                  value={`${state.relativeOffset.unit}_${
                    state.relativeOffset.count >= 0 ? 'future' : 'past'
                  }`}
                  onChange={onUnitDirectionChange}
                  aria-label={customTimeRangePanelTexts.unitDirectionAriaLabel}
                  data-test-subj={`dateRangePicker${sideLabel}RelativeUnitDirection`}
                />
              </EuiFlexItem>
            </EuiFlexGroup>
          )}

          {state.type === DATE_TYPE_ABSOLUTE && (
            <EuiFieldText
              compressed
              value={state.absoluteText}
              onChange={onAbsoluteTextChange}
              aria-label={customTimeRangePanelTexts.absoluteDateAriaLabel(label)}
              data-test-subj={`dateRangePicker${sideLabel}AbsoluteInput`}
            />
          )}

          {state.type === DATE_TYPE_NOW && (
            <EuiText size="xs" color="subdued">
              <p>
                {isStart
                  ? customTimeRangePanelTexts.nowStartHelpText
                  : customTimeRangePanelTexts.nowEndHelpText}
              </p>
            </EuiText>
          )}

          {error && (
            <KbnDangerCallout
              announceOnMount
              title={error}
              size="s"
              css={css`
                /* there's no size=xs for EuiCallOut :( */
                .euiCallOutHeader__title {
                  font-size: ${fonts.fontSize};
                  line-height: ${fonts.lineHeight};
                }
              `}
            />
          )}
        </EuiFlexGroup>
      </EuiFormFieldset>
    </div>
  );
};

interface ShorthandDisplayProps {
  value: string;
  /** When true, show "(not available)" and disable the copy button. */
  isDisabled?: boolean;
}

/** Read-only shorthand display with help text. */
const ShorthandDisplay = ({ value, isDisabled }: ShorthandDisplayProps) => {
  const { navigateTo } = useDateRangePickerPanelNavigation();
  const [isCopied, setIsCopied] = useState(false);

  const documentationPanelId = 'documentation-panel';

  const displayValue = isDisabled ? customTimeRangePanelTexts.notAvailable : value;

  const copy = () => {
    copyToClipboard(displayValue);
    setIsCopied(true);
  };

  return (
    <EuiFormRow
      label={customTimeRangePanelTexts.shorthandLabel}
      helpText={
        <EuiFlexGroup direction="column" alignItems="flexStart" gutterSize="xs" responsive={false}>
          <p>{customTimeRangePanelTexts.shorthandHelpText}</p>
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty
              size="xs"
              iconSide="right"
              iconType="documentation"
              flush="both"
              onClick={() => navigateTo(documentationPanelId)}
            >
              {customTimeRangePanelTexts.shorthandSyntaxLink}
            </EuiButtonEmpty>
          </EuiFlexItem>
        </EuiFlexGroup>
      }
    >
      <EuiFieldText
        append={
          <EuiToolTip
            content={
              isCopied
                ? customTimeRangePanelTexts.shorthandCopied
                : customTimeRangePanelTexts.copyShorthandTooltip
            }
          >
            <EuiFormAppend
              iconLeft="copy"
              element="button"
              type="button"
              onClick={copy}
              onBlur={() => setIsCopied(false)}
              disabled={isDisabled}
              data-test-subj="dateRangePickerCopyShorthandButton"
            />
          </EuiToolTip>
        }
        compressed
        value={displayValue}
        readOnly
        aria-label={customTimeRangePanelTexts.shorthandLabel}
        data-test-subj="dateRangePickerShorthandField"
      />
    </EuiFormRow>
  );
};

/**
 * What a parsed range means. Bound types and dates are derived from the bound strings, so
 * `start`/`end` suffice and the identity churn of `TimeRange` is ignored.
 */
interface SyncedBounds {
  start: DateString;
  end: DateString;
  absoluteFormat: string;
}

const isSameBounds = (a: SyncedBounds, b: SyncedBounds): boolean =>
  a.start === b.start && a.end === b.end && a.absoluteFormat === b.absoluteFormat;

/**
 * Panel for specifying a custom absolute or relative time range.
 */
export function CustomTimeRangePanel() {
  const {
    timeRange,
    text,
    setText,
    applyRange,
    onPresetSave,
    settings,
    transformOptions,
    minDate,
    maxDate,
  } = useDateRangePickerContext();
  const customFormat = resolveDateFormat(transformOptions.dateFormat);
  const absoluteFormat =
    customFormat?.display ?? applyTimePrecision(DEFAULT_DATE_FORMAT, settings.timePrecision ?? 's');
  const formId = useGeneratedHtmlId({ prefix: 'customTimeRangeForm' });
  const saveCheckboxId = useGeneratedHtmlId({ prefix: 'saveAsPreset' });
  const [saveAsPreset, setSaveAsPreset] = useState(false);

  const originalTextRef = useRef(text);
  const hasAppliedRef = useRef(false);

  const [startState, setStartState] = useState<DatePartState>(() =>
    deriveInitialState(
      timeRange.start,
      timeRange.startDate,
      timeRange.type[0],
      absoluteFormat,
      customFormat
    )
  );
  const [endState, setEndState] = useState<DatePartState>(() =>
    deriveInitialState(
      timeRange.end,
      timeRange.endDate,
      timeRange.type[1],
      absoluteFormat,
      customFormat
    )
  );

  const startDateString = useMemo(() => datePartStateToDateString(startState), [startState]);
  const endDateString = useMemo(() => datePartStateToDateString(endState), [endState]);

  const inputText = useMemo(
    () =>
      `${datePartStateToInputFragment(
        startState
      )} ${DATE_RANGE_INPUT_DELIMITER} ${datePartStateToInputFragment(endState)}`,
    [startState, endState]
  );
  const shorthandValue = useMemo(
    () => datePartStateToShorthand(startState, endState),
    [startState, endState]
  );

  // Context text and parsed bounds the local state already reflects; re-deriving from them would
  // clobber live edits. `null` bounds mean the panel just wrote `text` and the next parse of it
  // should be adopted as-is rather than re-derived.
  const syncedTextRef = useRef(text);
  const syncedBoundsRef = useRef<SyncedBounds | null>({
    start: timeRange.start,
    end: timeRange.end,
    absoluteFormat,
  });
  const isPanelDrivenChangeRef = useRef(false);

  const handleStartStateChange = useCallback((next: DatePartState) => {
    isPanelDrivenChangeRef.current = true;
    setStartState(next);
  }, []);

  const handleEndStateChange = useCallback((next: DatePartState) => {
    isPanelDrivenChangeRef.current = true;
    setEndState(next);
  }, []);

  useEffect(() => {
    const bounds: SyncedBounds = { start: timeRange.start, end: timeRange.end, absoluteFormat };

    if (text === syncedTextRef.current) {
      if (syncedBoundsRef.current === null) {
        syncedBoundsRef.current = bounds;
        return;
      }

      // Same text and same meaning: an identity-only recomputation.
      if (isSameBounds(bounds, syncedBoundsRef.current)) return;
    }
    // Both bounds must be present; skip when input is partial or unparseable.
    if (!timeRange.start || !timeRange.end) return;
    syncedTextRef.current = text;
    syncedBoundsRef.current = bounds;
    setStartState(
      deriveInitialState(
        timeRange.start,
        timeRange.startDate,
        timeRange.type[0],
        absoluteFormat,
        customFormat
      )
    );
    setEndState(
      deriveInitialState(
        timeRange.end,
        timeRange.endDate,
        timeRange.type[1],
        absoluteFormat,
        customFormat
      )
    );
  }, [text, timeRange, absoluteFormat, customFormat]);

  useEffect(() => {
    if (!isPanelDrivenChangeRef.current) return;
    isPanelDrivenChangeRef.current = false;
    syncedTextRef.current = inputText;
    syncedBoundsRef.current = null;
    setText(inputText);
  }, [inputText, setText]);

  const endBeforeStart =
    timeRange.startDate != null &&
    timeRange.endDate != null &&
    timeRange.endDate.getTime() <= timeRange.startDate.getTime();
  const outOfRange = isOutOfRange(timeRange);
  const startError =
    outOfRange && minDate && timeRange.startDate && timeRange.startDate < minDate
      ? customTimeRangePanelTexts.beforeMinDateError(moment(minDate).format(absoluteFormat))
      : undefined;
  const maxDateError =
    outOfRange && maxDate && timeRange.endDate && timeRange.endDate > maxDate
      ? customTimeRangePanelTexts.afterMaxDateError(moment(maxDate).format(absoluteFormat))
      : undefined;
  const endError = endBeforeStart ? customTimeRangePanelTexts.endBeforeStartError : maxDateError;

  const handleGoBack = useCallback(() => {
    if (!hasAppliedRef.current) {
      setText(originalTextRef.current);
    }
  }, [setText]);

  const onSubmit = useCallback(
    (e: FormEvent) => {
      e.preventDefault();
      hasAppliedRef.current = true;
      const { start, end, isInvalid } = applyRange(undefined, inputText);
      if (saveAsPreset && onPresetSave && !isInvalid) {
        // Absolute bounds are saved as ISO: typed text only reads back while the same date format is set.
        onPresetSave({
          start: startState.type === DATE_TYPE_ABSOLUTE ? start : startDateString,
          end: endState.type === DATE_TYPE_ABSOLUTE ? end : endDateString,
          label: inputText,
        });
      }
    },
    [
      applyRange,
      saveAsPreset,
      onPresetSave,
      startState.type,
      endState.type,
      startDateString,
      endDateString,
      inputText,
    ]
  );

  return (
    <PanelContainer data-test-subj="dateRangePickerCustomRangePanel">
      <PanelHeader>
        <SubPanelHeading onGoBack={handleGoBack}>
          {customTimeRangePanelTexts.heading}
        </SubPanelHeading>
      </PanelHeader>
      <PanelBody spacingSide="both">
        <PanelBodySection>
          <form id={formId} onSubmit={onSubmit} data-test-subj="dateRangePickerCustomRangeForm">
            <EuiFlexGroup gutterSize="l" direction="column" responsive={false}>
              <DatePartPicker
                label={customTimeRangePanelTexts.startDateLabel}
                side="start"
                state={startState}
                onChange={handleStartStateChange}
                error={startError}
              />
              <DatePartPicker
                label={customTimeRangePanelTexts.endDateLabel}
                side="end"
                state={endState}
                onChange={handleEndStateChange}
                error={endError}
              />
              <ShorthandDisplay
                value={shorthandValue ?? ''}
                isDisabled={shorthandValue == null || (timeRange.isInvalid && !outOfRange)}
              />
            </EuiFlexGroup>
          </form>
        </PanelBodySection>
      </PanelBody>
      <PanelFooter
        primaryAction={
          <EuiButton
            size="s"
            fill
            type="submit"
            form={formId}
            disabled={timeRange.isInvalid}
            data-test-subj="dateRangePickerCustomRangeApplyButton"
          >
            {customTimeRangePanelTexts.applyButton}
          </EuiButton>
        }
      >
        {onPresetSave && (
          <EuiCheckbox
            id={saveCheckboxId}
            label={customTimeRangePanelTexts.saveAsPresetCheckbox}
            checked={saveAsPreset}
            onChange={(e) => setSaveAsPreset(e.target.checked)}
            data-test-subj="dateRangePickerCustomRangeSaveCheckbox"
          />
        )}
      </PanelFooter>
    </PanelContainer>
  );
}
CustomTimeRangePanel.PANEL_ID = 'custom-time-range-panel';

/**
 * Derives the initial state for one side (start or end) from the context time range. With a
 * `customFormat`, an absolute date keeps the seconds and milliseconds its format doesn't show.
 */
function deriveInitialState(
  dateString: string,
  date: Date | null,
  dateType: DateType,
  absoluteFormat: string = DEFAULT_DATE_FORMAT,
  customFormat?: ResolvedDateFormat
): DatePartState {
  const formatAbsolute = (d: Date | null) => moment(d ?? undefined).format(absoluteFormat);

  if (dateType === DATE_TYPE_NOW) {
    return {
      type: DATE_TYPE_NOW,
      relativeOffset: DEFAULT_RELATIVE,
      absoluteText: formatAbsolute(null),
    };
  }

  if (dateType === DATE_TYPE_RELATIVE) {
    const parts = dateMathToRelativeParts(dateString);
    if (parts) {
      return {
        type: DATE_TYPE_RELATIVE,
        relativeOffset: {
          count: parts.isFuture ? parts.count : -parts.count,
          unit: parts.unit as TimeUnit,
          roundTo: parts.round as TimeUnit | undefined,
        },
        absoluteText: formatAbsolute(date),
      };
    }
  }

  const isValidDate = date != null && !isNaN(date.getTime());
  if (!isValidDate) {
    return {
      type: DATE_TYPE_ABSOLUTE,
      relativeOffset: DEFAULT_RELATIVE,
      absoluteText: dateString || formatAbsolute(null),
    };
  }

  return {
    type: DATE_TYPE_ABSOLUTE,
    relativeOffset: DEFAULT_RELATIVE,
    absoluteText: customFormat
      ? formatDateExactly(date, customFormat)
      : moment(date).format(absoluteFormat),
  };
}

/**
 * Converts a DatePartState to the text fragment shown in the main input field.
 * RELATIVE dates strip the leading `now` (e.g. `now-15m` → `-15m`);
 * NOW type emits the literal string `"now"`;
 * ABSOLUTE type returns the user's typed text as-is.
 */
function datePartStateToInputFragment(state: DatePartState): string {
  if (state.type === DATE_TYPE_NOW) return 'now';
  if (state.type === DATE_TYPE_RELATIVE) {
    const { count, unit } = state.relativeOffset;
    const operator = count >= 0 ? '+' : '-';
    const displayUnit = UNIT_DISPLAY_ABBREV[unit] ?? unit;
    return `${operator}${Math.abs(count)}${displayUnit}`;
  }
  return state.absoluteText;
}

/**
 * Builds the shorthand string for the custom time range panel.
 *
 * - RELATIVE bounds produce compact offset notation (e.g. `-15m`, `+3d`).
 * - ABSOLUTE bounds use the user's typed text as-is.
 * - NOW collapses: when one side is NOW the other side's fragment stands alone.
 * - Returns `null` when both sides are NOW (no meaningful shorthand).
 */
function datePartStateToShorthand(
  startState: DatePartState,
  endState: DatePartState
): string | null {
  const startIsNow = startState.type === DATE_TYPE_NOW;
  const endIsNow = endState.type === DATE_TYPE_NOW;

  if (startIsNow && endIsNow) return null;
  if (startIsNow) return datePartStateToInputFragment(endState);
  if (endIsNow) return datePartStateToInputFragment(startState);

  return `${datePartStateToInputFragment(
    startState
  )} ${DATE_RANGE_INPUT_DELIMITER} ${datePartStateToInputFragment(endState)}`;
}

function datePartStateToDateString(state: DatePartState): string {
  switch (state.type) {
    case DATE_TYPE_NOW:
      return 'now';
    case DATE_TYPE_RELATIVE: {
      const { count, unit, roundTo } = state.relativeOffset;
      const operator = count >= 0 ? '+' : '-';
      const round = roundTo ? `/${roundTo}` : '';
      return `now${operator}${Math.abs(count)}${unit}${round}`;
    }
    case DATE_TYPE_ABSOLUTE:
      return state.absoluteText;
  }
}
