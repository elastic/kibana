/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithEuiTheme } from '@kbn/test-jest-helpers';

import { CalendarPanel } from './calendar_panel';
import { DATE_TYPE_ABSOLUTE, DATE_TYPE_NOW, DATE_TYPE_RELATIVE } from '../constants';
import { formatAbsoluteDate, formatDateRange, formatInputDateRange } from '../utils';
import { textToTimeRange } from '../parse';
import moment from 'moment-timezone';

const mockUseDateRangePickerContext = jest.fn();
const mockCalendarRangeSpy = jest.fn();
const mockCalendarTimeZoneSpy = jest.fn();

jest.mock('../date_range_picker_context', () => ({
  useDateRangePickerContext: () => mockUseDateRangePickerContext(),
}));

jest.mock('../date_range_picker_panel_ui', () => ({
  PanelContainer: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  PanelHeader: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  PanelBody: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  PanelFooter: ({
    children,
    primaryAction,
  }: {
    children: React.ReactNode;
    primaryAction?: React.ReactNode;
  }) => (
    <>
      {primaryAction}
      {children}
    </>
  ),
  SubPanelHeading: ({
    children,
    onGoBack,
  }: {
    children: React.ReactNode;
    onGoBack?: () => void;
  }) => (
    <button data-test-subj="back-button" onClick={onGoBack}>
      {children}
    </button>
  ),
}));

/**
 * Calendar mock: renders numbered day buttons for February 2026 (days 1-28).
 * Clicking a day simulates DayPicker's range selection state machine using the
 * current `range` prop, and mirrors how DayPicker types the dates it emits:
 * a `TZDate` when a time zone is configured, a local `Date` otherwise.
 */
jest.mock('../calendar', () => {
  const mockReact = jest.requireActual('react');
  const { TZDate: MockTZDate } = jest.requireActual('react-day-picker');

  function MockCalendar({
    range,
    onRangeChange,
    timeZone,
  }: {
    range: { from?: Date; to?: Date } | undefined;
    onRangeChange: (r: { from?: Date; to?: Date } | undefined) => void;
    timeZone?: string;
  }) {
    mockCalendarRangeSpy(range);
    mockCalendarTimeZoneSpy(timeZone);

    const handleClick = (day: number) => {
      const date = timeZone ? new MockTZDate(2026, 1, day, timeZone) : new Date(2026, 1, day);

      if (range?.from && !range.to) {
        onRangeChange({ from: range.from, to: date });
      } else {
        onRangeChange({ from: date, to: undefined });
      }
    };

    return mockReact.createElement(
      'div',
      null,
      Array.from({ length: 28 }, (_, i) => i + 1).map((d) =>
        mockReact.createElement('button', { key: d, onClick: () => handleClick(d) }, d)
      )
    );
  }

  return { Calendar: MockCalendar };
});

/** Creates a Date for Feb 2026 with the given components. */
const feb2026 = (day: number, h: number, m: number, s = 0, ms = 0) =>
  new Date(2026, 1, day, h, m, s, ms);

describe('CalendarPanel', () => {
  let user: ReturnType<typeof userEvent.setup>;

  /** Click a day by its number in the February 2026 calendar. */
  const clickDay = (day: number) => user.click(screen.getByRole('button', { name: String(day) }));

  const applyRange = jest.fn(() => mockUseDateRangePickerContext().timeRange);
  const onPresetSave = jest.fn();
  const setText = jest.fn((newText: string) => {
    const parsed = textToTimeRange(newText);
    const current = mockUseDateRangePickerContext();

    mockUseDateRangePickerContext.mockReturnValue({
      ...current,
      text: newText,
      timeRange: { ...current.timeRange, startDate: parsed.startDate, endDate: parsed.endDate },
    });
  });

  const defaultSettings = { roundRelativeTime: true };
  const defaultTransformOptions = {};

  /** Context with computed dates. */
  const makeContext = (
    type: [string, string],
    startDate = new Date(2026, 1, 1, 10, 15, 30, 500),
    endDate = new Date(2026, 1, 2, 12, 45, 0, 0)
  ) => ({
    applyRange,
    onPresetSave,
    setText,
    settings: defaultSettings,
    transformOptions: defaultTransformOptions,
    text: formatDateRange(startDate, endDate),
    timeRange: {
      startDate,
      endDate,
      type,
      isInvalid: false,
    },
  });

  /** Context without computed dates (e.g., invalid or empty input). */
  const makeContextNoDates = () => ({
    applyRange,
    onPresetSave,
    setText,
    settings: defaultSettings,
    transformOptions: defaultTransformOptions,
    text: '',
    timeRange: {
      startDate: null,
      endDate: null,
      type: [DATE_TYPE_RELATIVE, DATE_TYPE_NOW] as [string, string],
      isInvalid: false,
    },
  });

  beforeEach(() => {
    user = userEvent.setup();
    applyRange.mockClear();
    onPresetSave.mockClear();
    setText.mockClear();
    mockCalendarRangeSpy.mockClear();
    mockCalendarTimeZoneSpy.mockClear();
    mockUseDateRangePickerContext.mockReturnValue(
      makeContext([DATE_TYPE_ABSOLUTE, DATE_TYPE_ABSOLUTE])
    );
  });

  afterEach(() => {
    moment.tz.setDefault();
  });

  describe('initialization', () => {
    it('converts to absolute format on mount, preserving existing times', () => {
      renderWithEuiTheme(<CalendarPanel />);

      expect(setText).toHaveBeenCalledWith(
        formatInputDateRange(feb2026(1, 10, 15, 30, 500), feb2026(2, 12, 45, 0, 0))
      );
    });

    it('does not call setText on mount when no dates are available', () => {
      mockUseDateRangePickerContext.mockReturnValue(makeContextNoDates());
      renderWithEuiTheme(<CalendarPanel />);

      expect(setText).not.toHaveBeenCalled();
    });
  });

  describe('date normalization', () => {
    it('always uses start/end of day when selecting new dates', async () => {
      mockUseDateRangePickerContext.mockReturnValue(
        makeContext(
          [DATE_TYPE_ABSOLUTE, DATE_TYPE_ABSOLUTE],
          new Date(2026, 1, 1, 14, 30, 45, 123),
          new Date(2026, 1, 2, 18, 15, 30, 456)
        )
      );
      renderWithEuiTheme(<CalendarPanel />);

      await clickDay(10);
      await clickDay(15);

      expect(setText).toHaveBeenLastCalledWith(
        formatInputDateRange(feb2026(10, 0, 0, 0, 0), feb2026(15, 23, 59, 59, 999))
      );
    });

    it('uses start/end of day when selecting the same day twice', async () => {
      mockUseDateRangePickerContext.mockReturnValue(makeContextNoDates());
      renderWithEuiTheme(<CalendarPanel />);

      await clickDay(10);
      await clickDay(10);

      expect(setText).toHaveBeenLastCalledWith(
        formatInputDateRange(feb2026(10, 0, 0, 0, 0), feb2026(10, 23, 59, 59, 999))
      );
    });

    it('uses the configured time zone for the selected day boundaries and displayed range', async () => {
      moment.tz.setDefault('Japan');

      mockUseDateRangePickerContext.mockReturnValue({
        ...makeContextNoDates(),
        timeZone: 'Japan',
      });

      renderWithEuiTheme(<CalendarPanel />);

      await clickDay(10);

      expect(mockCalendarTimeZoneSpy).toHaveBeenLastCalledWith('Japan');

      expect(setText).toHaveBeenLastCalledWith(
        'Feb 10, 2026, 00:00:00.000 to Feb 10, 2026, 23:59:59.999'
      );

      const expectedStart = new Date('2026-02-10T00:00:00.000+09:00');
      const expectedEnd = new Date('2026-02-10T23:59:59.999+09:00');

      const { startDate, endDate } = mockUseDateRangePickerContext().timeRange;

      expect(startDate?.getTime()).toBe(expectedStart.getTime());
      expect(endDate?.getTime()).toBe(expectedEnd.getTime());
    });

    it('treats the Browser time zone as no time zone', async () => {
      mockUseDateRangePickerContext.mockReturnValue({
        ...makeContextNoDates(),
        timeZone: 'Browser',
      });

      renderWithEuiTheme(<CalendarPanel />);

      await clickDay(10);

      expect(mockCalendarTimeZoneSpy).toHaveBeenLastCalledWith(undefined);
      expect(setText).toHaveBeenLastCalledWith(
        formatInputDateRange(feb2026(10, 0, 0, 0, 0), feb2026(10, 23, 59, 59, 999))
      );
    });
  });

  describe('date selection', () => {
    it('calls setText with a full-day range when only the first date is clicked', async () => {
      mockUseDateRangePickerContext.mockReturnValue(makeContextNoDates());
      renderWithEuiTheme(<CalendarPanel />);

      await clickDay(10);

      expect(setText).toHaveBeenCalledWith(
        formatInputDateRange(feb2026(10, 0, 0), feb2026(10, 23, 59, 59, 999))
      );
    });

    it('calls setText with the formatted range after both dates are selected', async () => {
      mockUseDateRangePickerContext.mockReturnValue(makeContextNoDates());
      renderWithEuiTheme(<CalendarPanel />);

      await clickDay(10);
      await clickDay(15);

      expect(setText).toHaveBeenLastCalledWith(
        formatInputDateRange(feb2026(10, 0, 0), feb2026(15, 23, 59, 59, 999))
      );
    });

    it('resets to a new full-day range when clicking after a complete selection', async () => {
      mockUseDateRangePickerContext.mockReturnValue(
        makeContext(
          [DATE_TYPE_ABSOLUTE, DATE_TYPE_ABSOLUTE],
          new Date(2026, 1, 1, 14, 30, 45, 123),
          new Date(2026, 1, 2, 18, 15, 30, 456)
        )
      );
      renderWithEuiTheme(<CalendarPanel />);

      await clickDay(20);

      expect(setText).toHaveBeenCalledWith(
        formatInputDateRange(feb2026(20, 0, 0), feb2026(20, 23, 59, 59, 999))
      );
    });
  });

  describe('timePrecision', () => {
    it.each(['m', 's'] as const)(
      'keeps the full day up to 23:59:59.999 when the display precision is %s',
      async (timePrecision) => {
        mockUseDateRangePickerContext.mockReturnValue({
          ...makeContextNoDates(),
          transformOptions: { ...defaultTransformOptions, timePrecision },
        });
        renderWithEuiTheme(<CalendarPanel />);

        await clickDay(10);
        await clickDay(15);

        expect(setText).toHaveBeenLastCalledWith(
          formatInputDateRange(feb2026(10, 0, 0), feb2026(15, 23, 59, 59, 999))
        );
        expect(mockUseDateRangePickerContext().timeRange.endDate).toEqual(
          feb2026(15, 23, 59, 59, 999)
        );
      }
    );

    it('does not truncate the existing range when converting to absolute text on mount', () => {
      mockUseDateRangePickerContext.mockReturnValue({
        ...makeContext([DATE_TYPE_ABSOLUTE, DATE_TYPE_ABSOLUTE]),
        transformOptions: { ...defaultTransformOptions, timePrecision: 'm' },
      });
      renderWithEuiTheme(<CalendarPanel />);

      expect(setText).toHaveBeenCalledWith(
        formatInputDateRange(feb2026(1, 10, 15, 30, 500), feb2026(2, 12, 45, 0, 0))
      );
    });
  });

  describe('invalid range', () => {
    it('leaves the calendar unselected when the range is invalid', () => {
      // End date in the future
      mockUseDateRangePickerContext.mockReturnValue({
        ...makeContext([DATE_TYPE_ABSOLUTE, DATE_TYPE_NOW]),
        timeRange: {
          startDate: feb2026(20, 0, 0),
          endDate: feb2026(15, 23, 59, 59, 999),
          type: [DATE_TYPE_ABSOLUTE, DATE_TYPE_NOW] as [string, string],
          isInvalid: true,
        },
      });

      renderWithEuiTheme(<CalendarPanel />);

      expect(mockCalendarRangeSpy).toHaveBeenLastCalledWith(undefined);
    });
  });

  describe('Apply button', () => {
    it('is disabled when no dates are selected', () => {
      mockUseDateRangePickerContext.mockReturnValue(makeContextNoDates());
      renderWithEuiTheme(<CalendarPanel />);

      expect(screen.getByRole('button', { name: 'Apply' })).toBeDisabled();
    });

    it('is enabled after a single day is selected (full-day range)', async () => {
      mockUseDateRangePickerContext.mockReturnValue(makeContextNoDates());
      renderWithEuiTheme(<CalendarPanel />);

      await clickDay(10);

      expect(screen.getByRole('button', { name: 'Apply' })).not.toBeDisabled();
    });

    it('is enabled when initialized with a valid date range', () => {
      renderWithEuiTheme(<CalendarPanel />);

      expect(screen.getByRole('button', { name: 'Apply' })).not.toBeDisabled();
    });

    it('becomes enabled as soon as a day is selected and stays enabled for a range', async () => {
      mockUseDateRangePickerContext.mockReturnValue(makeContextNoDates());
      renderWithEuiTheme(<CalendarPanel />);

      expect(screen.getByRole('button', { name: 'Apply' })).toBeDisabled();

      await clickDay(10);
      expect(screen.getByRole('button', { name: 'Apply' })).not.toBeDisabled();

      await clickDay(15);
      expect(screen.getByRole('button', { name: 'Apply' })).not.toBeDisabled();
    });

    it('delegates to applyRange() so the current input range is applied', async () => {
      mockUseDateRangePickerContext.mockReturnValue(makeContextNoDates());
      renderWithEuiTheme(<CalendarPanel />);

      await clickDay(10);
      await clickDay(15);
      await user.click(screen.getByRole('button', { name: 'Apply' }));

      // Applies the resolved range from `text` (matching the Enter key)
      expect(applyRange).toHaveBeenCalledWith();
    });

    it('calls onPresetSave with a precision-aware display label when Save as preset is checked', async () => {
      mockUseDateRangePickerContext.mockReturnValue({
        ...makeContextNoDates(),
        transformOptions: { ...defaultTransformOptions, timePrecision: 'm' },
      });
      renderWithEuiTheme(<CalendarPanel />);

      await user.click(screen.getByRole('checkbox', { name: 'Save as preset' }));
      await clickDay(10);
      await clickDay(15);
      await user.click(screen.getByRole('button', { name: 'Apply' }));

      // 'm' precision drops the seconds, and the label is display-only (uses the → delimiter).
      expect(onPresetSave).toHaveBeenCalledWith(
        expect.objectContaining({
          label: expect.stringMatching(/^Feb 10(?:, 2026)?, 00:00 → Feb 15(?:, 2026)?, 23:59$/),
        })
      );
    });

    it('does not call onPresetSave when Save as preset is unchecked', async () => {
      mockUseDateRangePickerContext.mockReturnValue(makeContextNoDates());
      renderWithEuiTheme(<CalendarPanel />);

      await clickDay(10);
      await clickDay(15);
      await user.click(screen.getByRole('button', { name: 'Apply' }));

      expect(onPresetSave).not.toHaveBeenCalled();
    });

    it('preserves manually edited times when applying (does not floor to day boundaries)', async () => {
      // Mid-day times, clearly distinct from the 00:00:00 / 23:59:59 day
      // boundaries, simulate the user editing the time in the input after
      // selecting days in the calendar.
      const editedStart = feb2026(11, 9, 15, 42, 0);
      const editedEnd = feb2026(13, 17, 48, 8, 0);

      mockUseDateRangePickerContext.mockReturnValue(
        makeContext([DATE_TYPE_ABSOLUTE, DATE_TYPE_ABSOLUTE], editedStart, editedEnd)
      );
      renderWithEuiTheme(<CalendarPanel />);

      await user.click(screen.getByRole('checkbox', { name: 'Save as preset' }));
      await user.click(screen.getByRole('button', { name: 'Apply' }));

      expect(applyRange).toHaveBeenCalledWith();

      // The edited times are preserved when saving as a preset, not floored
      expect(onPresetSave).toHaveBeenCalledWith(
        expect.objectContaining({
          start: editedStart.toISOString(),
          end: editedEnd.toISOString(),
        })
      );
    });
  });

  describe('back navigation', () => {
    it('restores original text when going back', async () => {
      const originalText = 'Last 15 minutes';

      mockUseDateRangePickerContext.mockReturnValue({
        ...makeContext([DATE_TYPE_RELATIVE, DATE_TYPE_NOW]),
        text: originalText,
      });

      renderWithEuiTheme(<CalendarPanel />);

      setText.mockClear();

      await user.click(screen.getByTestId('back-button'));

      expect(setText).toHaveBeenCalledWith(originalText);
    });
  });

  describe('date limits', () => {
    const minDate = feb2026(5, 14, 30);
    const maxDate = feb2026(10, 12, 0);
    const renderWithLimits = (limits: object, transformOptions: object) => {
      mockUseDateRangePickerContext.mockReturnValue({
        ...makeContext(
          [DATE_TYPE_ABSOLUTE, DATE_TYPE_ABSOLUTE],
          feb2026(7, 0, 0),
          feb2026(7, 23, 59, 59, 999)
        ),
        ...limits,
        transformOptions,
      });
      renderWithEuiTheme(<CalendarPanel />);
      setText.mockClear();
    };

    it('writes a start that sits on minDate as the limit itself on mount', () => {
      const endDate = feb2026(6, 9, 0);
      mockUseDateRangePickerContext.mockReturnValue({
        ...makeContext([DATE_TYPE_RELATIVE, DATE_TYPE_ABSOLUTE], minDate, endDate),
        minDate,
        transformOptions: { minDate: 'now-3d' },
      });
      renderWithEuiTheme(<CalendarPanel />);

      expect(setText).toHaveBeenCalledWith(`now-3d to ${formatAbsoluteDate(endDate, 'ms')}`);
    });

    it('snaps the day of minDate to the limit', async () => {
      renderWithLimits({ minDate }, { minDate: 'now-3d' });
      await clickDay(5);

      expect(setText).toHaveBeenLastCalledWith(
        `now-3d to ${formatAbsoluteDate(feb2026(5, 23, 59, 59, 999), 'ms')}`
      );
    });

    it('snaps the day of maxDate to the limit', async () => {
      renderWithLimits({ maxDate }, { maxDate: maxDate.toISOString() });
      await clickDay(10);

      expect(setText).toHaveBeenLastCalledWith(formatInputDateRange(feb2026(10, 0, 0), maxDate));
    });

    it('writes an end that sits on maxDate="now" as now', async () => {
      renderWithLimits({ maxDate }, { maxDate: 'now' });
      await clickDay(10);

      expect(setText).toHaveBeenLastCalledWith(
        `${formatAbsoluteDate(feb2026(10, 0, 0), 'ms')} to now`
      );
    });

    it('keeps days inside the limits absolute', async () => {
      renderWithLimits({ minDate, maxDate }, { minDate: 'now-3d', maxDate: maxDate.toISOString() });
      await clickDay(8);

      expect(setText).toHaveBeenLastCalledWith(
        formatInputDateRange(feb2026(8, 0, 0), feb2026(8, 23, 59, 59, 999))
      );
    });
  });
});
