/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useCallback, useMemo, useState } from 'react';
import moment from 'moment';
import dateMath from '@kbn/datemath';
import type { EuiSelectableOption } from '@elastic/eui';
import {
  EuiBadge,
  EuiHealth,
  EuiDatePicker,
  EuiDatePickerRange,
  EuiFilterButton,
  EuiFilterGroup,
  EuiHorizontalRule,
  EuiPopover,
  EuiSelectable,
  EuiSpacer,
  EuiText,
} from '@elastic/eui';
import * as i18n from './translations';

interface MultiFilterProps {
  label: string;
  options: Array<{ value: string; label: string; color?: string }>;
  selected: string[];
  onChange: (selected: string[]) => void;
  testId: string;
}

const MultiFilter = memo(({ label, options, selected, onChange, testId }: MultiFilterProps) => {
  const [isOpen, setIsOpen] = useState(false);
  const selectableOptions = useMemo<EuiSelectableOption[]>(
    () =>
      options.map((o) => ({
        label: o.label,
        key: o.value,
        checked: selected.includes(o.value) ? 'on' : undefined,
        prepend: o.color ? <EuiHealth color={o.color} /> : undefined,
      })),
    [options, selected]
  );
  const handleChange = useCallback(
    (next: EuiSelectableOption[]) =>
      onChange(next.filter((o) => o.checked === 'on').map((o) => String(o.key))),
    [onChange]
  );
  return (
    <EuiPopover
      button={
        <EuiFilterButton
          iconType="chevronSingleDown"
          onClick={() => setIsOpen((open) => !open)}
          isSelected={isOpen}
          hasActiveFilters={selected.length > 0}
          numActiveFilters={selected.length}
          data-test-subj={testId}
        >
          {label}
        </EuiFilterButton>
      }
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      panelPaddingSize="none"
      anchorPosition="downRight"
      aria-label={label}
    >
      <EuiSelectable
        aria-label={label}
        options={selectableOptions}
        onChange={handleChange}
        listProps={{ css: { minWidth: 200 } }}
      >
        {(list) => list}
      </EuiSelectable>
    </EuiPopover>
  );
});
MultiFilter.displayName = 'MultiFilter';

export interface DetonateTimeRange {
  /** Date math ("now-7d") or an ISO date. */
  start: string;
  end: string;
}

const QUICK_RANGES: Array<{ label: string; start: string; end: string }> = [
  { label: i18n.RANGE_TODAY, start: 'now/d', end: 'now/d' },
  { label: i18n.RANGE_LAST_24_HOURS, start: 'now-24h', end: 'now' },
  { label: i18n.RANGE_LAST_7_DAYS, start: 'now-7d', end: 'now' },
  { label: i18n.RANGE_LAST_30_DAYS, start: 'now-30d', end: 'now' },
  { label: i18n.RANGE_LAST_90_DAYS, start: 'now-90d', end: 'now' },
];

const rangeLabel = (range: DetonateTimeRange): string => {
  const quick = QUICK_RANGES.find((q) => q.start === range.start && q.end === range.end);
  if (quick) {
    return quick.label;
  }
  const from = dateMath.parse(range.start);
  const to = dateMath.parse(range.end, { roundUp: true });
  if (!from || !to) {
    return i18n.FILTER_TIME;
  }
  return from.isSame(to, 'day')
    ? `${from.format('MMM D, HH:mm')} → ${to.format('HH:mm')}`
    : `${from.format('MMM D, HH:mm')} → ${to.format('MMM D, HH:mm')}`;
};

/** Length of the range as a short badge, e.g. "1d" or "90d". */
const rangeDuration = (range: DetonateTimeRange): string => {
  const from = dateMath.parse(range.start);
  const to = dateMath.parse(range.end, { roundUp: true });
  if (!from || !to) {
    return '';
  }
  const hours = Math.max(1, Math.round(to.diff(from, 'hours', true)));
  return hours >= 24 ? `${Math.round(hours / 24)}d` : `${hours}h`;
};

const TimeFilter = memo(
  ({ value, onChange }: { value: DetonateTimeRange; onChange: (v: DetonateTimeRange) => void }) => {
    const [isOpen, setIsOpen] = useState(false);
    const from = dateMath.parse(value.start) ?? moment().subtract(90, 'days');
    const to = dateMath.parse(value.end, { roundUp: true }) ?? moment();
    const selectableOptions = useMemo<EuiSelectableOption[]>(
      () =>
        QUICK_RANGES.map((q) => ({
          label: q.label,
          key: q.label,
          checked: q.start === value.start && q.end === value.end ? 'on' : undefined,
        })),
      [value]
    );
    return (
      <EuiPopover
        button={
          <EuiFilterButton
            iconType="chevronSingleDown"
            onClick={() => setIsOpen((open) => !open)}
            isSelected={isOpen}
            data-test-subj="detonateFilterTime"
          >
            <span css={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              {rangeLabel(value)}
              <EuiBadge color="hollow">{rangeDuration(value)}</EuiBadge>
            </span>
          </EuiFilterButton>
        }
        isOpen={isOpen}
        closePopover={() => setIsOpen(false)}
        panelPaddingSize="none"
        anchorPosition="downRight"
        aria-label={i18n.FILTER_TIME}
      >
        <div css={{ minWidth: 320 }}>
          <EuiSelectable
            aria-label={i18n.FILTER_TIME}
            singleSelection="always"
            options={selectableOptions}
            onChange={(next) => {
              const picked = QUICK_RANGES.find(
                (q) => q.label === next.find((o) => o.checked === 'on')?.label
              );
              if (picked) {
                onChange({ start: picked.start, end: picked.end });
                setIsOpen(false);
              }
            }}
          >
            {(list) => list}
          </EuiSelectable>
          <EuiHorizontalRule margin="none" />
          <div css={{ padding: 12 }}>
            <EuiText size="xs">
              <strong>{i18n.RANGE_CUSTOM}</strong>
            </EuiText>
            <EuiSpacer size="xs" />
            <EuiDatePickerRange
              fullWidth
              startDateControl={
                <EuiDatePicker
                  showTimeSelect
                  selected={from}
                  startDate={from}
                  endDate={to}
                  maxDate={to}
                  onChange={(date) => date && onChange({ start: date.toISOString(), end: value.end })}
                  aria-label={i18n.RANGE_START}
                />
              }
              endDateControl={
                <EuiDatePicker
                  showTimeSelect
                  selected={to}
                  startDate={from}
                  endDate={to}
                  minDate={from}
                  onChange={(date) => date && onChange({ start: value.start, end: date.toISOString() })}
                  aria-label={i18n.RANGE_END}
                />
              }
            />
          </div>
        </div>
      </EuiPopover>
    );
  }
);
TimeFilter.displayName = 'TimeFilter';

export interface DetonateFiltersValue {
  verdicts: string[];
  submitters: string[];
  statuses: string[];
}

interface DetonateFiltersProps {
  value: DetonateFiltersValue;
  onChange: (value: DetonateFiltersValue) => void;
  verdictOptions: Array<{ value: string; label: string }>;
  submitterOptions: Array<{ value: string; label: string }>;
  statusOptions: Array<{ value: string; label: string; color?: string }>;
  timeRange: DetonateTimeRange;
  onTimeRangeChange: (range: DetonateTimeRange) => void;
}

/** Verdict, "Submitted by", Status and time filters shown next to the search bar. */
export const DetonateFilters = memo(
  ({
    value,
    onChange,
    verdictOptions,
    submitterOptions,
    statusOptions,
    timeRange,
    onTimeRangeChange,
  }: DetonateFiltersProps) => (
    <EuiFilterGroup data-test-subj="detonateFilters">
      <MultiFilter
        label={i18n.FILTER_VERDICT}
        options={verdictOptions}
        selected={value.verdicts}
        onChange={(verdicts) => onChange({ ...value, verdicts })}
        testId="detonateFilterVerdict"
      />
      <MultiFilter
        label={i18n.FILTER_SUBMITTED_BY}
        options={submitterOptions}
        selected={value.submitters}
        onChange={(submitters) => onChange({ ...value, submitters })}
        testId="detonateFilterSubmittedBy"
      />
      <MultiFilter
        label={i18n.FILTER_STATUS}
        options={statusOptions}
        selected={value.statuses}
        onChange={(statuses) => onChange({ ...value, statuses })}
        testId="detonateFilterStatus"
      />
      <TimeFilter value={timeRange} onChange={onTimeRangeChange} />
    </EuiFilterGroup>
  )
);
DetonateFilters.displayName = 'DetonateFilters';
