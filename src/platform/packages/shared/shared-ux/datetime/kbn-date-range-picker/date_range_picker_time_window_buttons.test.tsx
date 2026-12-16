/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import moment from 'moment';
import { fireEvent, screen, act } from '@testing-library/react';
import { renderWithEuiTheme } from '@kbn/test-jest-helpers';

import { DateRangePicker, type DateRangePickerProps } from './date_range_picker';
import {
  DEFAULT_ZOOM_FACTOR,
  ZOOM_DELTA_FALLBACK_MS,
} from './date_range_picker_time_window_buttons';

function renderPicker(overrides: Partial<DateRangePickerProps> = {}) {
  const onChange = jest.fn();
  const props: DateRangePickerProps = {
    defaultValue: '-15m to now',
    onChange,
    showTimeWindowButtons: true,
    settings: { roundRelativeTime: false },
    onSettingsChange: () => {},
    ...overrides,
  };
  const result = renderWithEuiTheme(<DateRangePicker {...props} />);
  return { onChange, ...result };
}

describe('TimeWindowButtons', () => {
  it('renders time window buttons when showTimeWindowButtons is true', () => {
    renderPicker();
    expect(screen.getByTestId('dateRangePickerTimeWindowButtons')).toBeInTheDocument();
  });

  it('does not render when showTimeWindowButtons is false', () => {
    renderPicker({ showTimeWindowButtons: false });
    expect(screen.queryByTestId('dateRangePickerTimeWindowButtons')).not.toBeInTheDocument();
  });

  it('does not render when showTimeWindowButtons is omitted', () => {
    renderPicker({ showTimeWindowButtons: undefined });
    expect(screen.queryByTestId('dateRangePickerTimeWindowButtons')).not.toBeInTheDocument();
  });

  it('renders 3 buttons by default (previous, zoom out, next)', () => {
    renderPicker();
    const group = screen.getByTestId('dateRangePickerTimeWindowButtons');
    const buttons = group.querySelectorAll('button');
    expect(buttons).toHaveLength(3);
  });

  it('renders 4 buttons when showZoomIn is true', () => {
    renderPicker({ showTimeWindowButtons: { showZoomIn: true } });
    const group = screen.getByTestId('dateRangePickerTimeWindowButtons');
    const buttons = group.querySelectorAll('button');
    expect(buttons).toHaveLength(4);
  });

  it('hides shift arrows when showShiftArrows is false', () => {
    renderPicker({ showTimeWindowButtons: { showShiftArrows: false } });
    const group = screen.getByTestId('dateRangePickerTimeWindowButtons');
    const buttons = group.querySelectorAll('button');
    // Only zoom out remains
    expect(buttons).toHaveLength(1);
  });

  it('hides zoom out when showZoomOut is false', () => {
    renderPicker({ showTimeWindowButtons: { showZoomOut: false } });
    const group = screen.getByTestId('dateRangePickerTimeWindowButtons');
    const buttons = group.querySelectorAll('button');
    // Only previous + next remain
    expect(buttons).toHaveLength(2);
  });

  it('renders nothing when all buttons are hidden', () => {
    renderPicker({
      showTimeWindowButtons: { showShiftArrows: false, showZoomOut: false, showZoomIn: false },
    });
    expect(screen.queryByTestId('dateRangePickerTimeWindowButtons')).not.toBeInTheDocument();
  });

  describe('dynamic tooltip', () => {
    it('shows the current window duration in the previous button tooltip', () => {
      renderPicker();

      fireEvent.mouseOver(screen.getByTestId('dateRangePickerPreviousButton'));
      expect(screen.getByRole('tooltip')).toHaveTextContent('Previous 15 minutes');
    });

    it('shows the current window duration in the next button tooltip', () => {
      renderPicker();

      fireEvent.mouseOver(screen.getByTestId('dateRangePickerNextButton'));
      expect(screen.getByRole('tooltip')).toHaveTextContent('Next 15 minutes');
    });

    it('reflects the window duration after stepping forward', () => {
      renderPicker();

      fireEvent.click(screen.getByTestId('dateRangePickerNextButton'));
      fireEvent.mouseOver(screen.getByTestId('dateRangePickerNextButton'));
      expect(screen.getByRole('tooltip')).toHaveTextContent('Next 15 minutes');
    });
  });

  describe('disabled prop', () => {
    it('disables all time window buttons when disabled is true', () => {
      renderPicker({ disabled: true });

      const group = screen.getByTestId('dateRangePickerTimeWindowButtons');
      const buttons = group.querySelectorAll('button');
      buttons.forEach((button) => {
        expect(button).toBeDisabled();
      });
    });
  });

  describe('date limits', () => {
    afterEach(() => {
      jest.useRealTimers();
    });

    it('disables the steps that would start before minDate, and says why', () => {
      renderPicker({ defaultValue: '-2d to now', minDate: 'now-2d' });

      expect(screen.getByTestId('dateRangePickerPreviousButton')).toBeDisabled();
      expect(screen.getByTestId('dateRangePickerZoomOutButton')).toBeDisabled();
      expect(screen.getByTestId('dateRangePickerNextButton')).toBeEnabled();

      fireEvent.mouseOver(screen.getByTestId('dateRangePickerPreviousButton'));
      expect(screen.getByRole('tooltip')).toHaveTextContent(
        'The previous time window is outside the allowed time range'
      );
    });

    it('disables the steps that would end after maxDate', () => {
      renderPicker({
        defaultValue: '2025-01-01T00:00:00.000Z to 2025-01-02T00:00:00.000Z',
        maxDate: '2025-01-02T01:00:00.000Z',
      });

      expect(screen.getByTestId('dateRangePickerNextButton')).toBeDisabled();
      expect(screen.getByTestId('dateRangePickerZoomOutButton')).toBeDisabled();
      expect(screen.getByTestId('dateRangePickerPreviousButton')).toBeEnabled();
    });

    it('keeps a step enabled when it lands exactly on the limit', () => {
      // The previous window of a 1-day window starts 1 day and 1 ms earlier
      renderPicker({
        defaultValue: '2025-01-02T00:00:00.000Z to 2025-01-03T00:00:00.000Z',
        minDate: '2024-12-31T23:59:59.999Z',
      });

      expect(screen.getByTestId('dateRangePickerPreviousButton')).toBeEnabled();
    });

    it('rechecks the limit when a previously enabled step is clicked', () => {
      jest.useFakeTimers().setSystemTime(new Date('2025-01-01T10:59:00Z'));
      const { onChange } = renderPicker({
        defaultValue: '2025-01-01T10:00:00.000Z to 2025-01-01T11:00:00.000Z',
        minDate: 'now-2h',
      });
      const previous = screen.getByTestId('dateRangePickerPreviousButton');
      expect(previous).toBeEnabled();

      jest.setSystemTime(new Date('2025-01-01T11:01:00Z'));
      fireEvent.click(previous);
      expect(onChange).not.toHaveBeenCalled();
      expect(previous).toBeDisabled();
    });

    it('disables Zoom In if the smaller window would still be outside the limits', () => {
      const { onChange } = renderPicker({
        defaultValue: '2025-01-01T00:00:00.000Z to 2025-01-05T00:00:00.000Z',
        minDate: '2025-01-03T00:00:00.000Z',
        showTimeWindowButtons: { showZoomIn: true },
      });

      const zoomIn = screen.getByTestId('dateRangePickerZoomInButton');
      expect(zoomIn).toBeDisabled();
      fireEvent.click(zoomIn);
      expect(onChange).not.toHaveBeenCalled();
    });

    it('allows Zoom In when the smaller window lands inside the limits', () => {
      const minDate = '2025-01-02T00:00:00.000Z';
      const maxDate = '2025-01-04T00:00:00.000Z';
      const { onChange } = renderPicker({
        defaultValue: '2025-01-01T00:00:00.000Z to 2025-01-05T00:00:00.000Z',
        minDate,
        maxDate,
        showTimeWindowButtons: { showZoomIn: true },
      });

      const zoomIn = screen.getByTestId('dateRangePickerZoomInButton');
      expect(zoomIn).toBeEnabled();
      fireEvent.click(zoomIn);
      expect(onChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ start: minDate, end: maxDate, isInvalid: false })
      );
    });
  });

  describe('readOnly prop', () => {
    it('disables all time window buttons when readOnly is true', () => {
      renderPicker({ readOnly: true });

      const group = screen.getByTestId('dateRangePickerTimeWindowButtons');
      const buttons = group.querySelectorAll('button');
      buttons.forEach((button) => {
        expect(button).toBeDisabled();
      });
    });
  });

  describe('time shift', () => {
    it('steps forward to the adjacent window, starting 1ms after the current end', async () => {
      const { onChange } = renderPicker({
        defaultValue: '2025-01-01T00:00:00.000Z to 2025-01-02T00:00:00.000Z',
      });

      await act(async () => {
        fireEvent.click(screen.getByTestId('dateRangePickerNextButton'));
      });

      expect(onChange).toHaveBeenCalledTimes(1);
      const call = onChange.mock.calls[0][0];
      expect(call.start).toBe('2025-01-02T00:00:00.001Z');
      expect(call.end).toBe('2025-01-03T00:00:00.001Z');
    });

    it('steps backward to the adjacent window, ending 1ms before the current start', async () => {
      const { onChange } = renderPicker({
        defaultValue: '2025-01-02T00:00:00.000Z to 2025-01-03T00:00:00.000Z',
      });

      await act(async () => {
        fireEvent.click(screen.getByTestId('dateRangePickerPreviousButton'));
      });

      expect(onChange).toHaveBeenCalledTimes(1);
      const call = onChange.mock.calls[0][0];
      expect(call.start).toBe('2024-12-31T23:59:59.999Z');
      expect(call.end).toBe('2025-01-01T23:59:59.999Z');
    });

    it('steps a full calendar day to the next full calendar day', async () => {
      const { onChange } = renderPicker({
        defaultValue: '2025-01-01T00:00:00.000Z to 2025-01-01T23:59:59.999Z',
      });

      await act(async () => {
        fireEvent.click(screen.getByTestId('dateRangePickerNextButton'));
      });

      const call = onChange.mock.calls[0][0];
      expect(call.start).toBe('2025-01-02T00:00:00.000Z');
      expect(call.end).toBe('2025-01-02T23:59:59.999Z');
    });

    it('steps a full calendar day to the previous full calendar day', async () => {
      const { onChange } = renderPicker({
        defaultValue: '2025-01-02T00:00:00.000Z to 2025-01-02T23:59:59.999Z',
      });

      await act(async () => {
        fireEvent.click(screen.getByTestId('dateRangePickerPreviousButton'));
      });

      const call = onChange.mock.calls[0][0];
      expect(call.start).toBe('2025-01-01T00:00:00.000Z');
      expect(call.end).toBe('2025-01-01T23:59:59.999Z');
    });
  });

  describe('zoom out', () => {
    const start = '2025-01-01T00:00:00.000Z';
    const end = '2025-01-02T00:00:00.000Z';

    it('expands the window on both ends with default zoom factor', async () => {
      const { onChange } = renderPicker({ defaultValue: `${start} to ${end}` });

      await act(async () => {
        fireEvent.click(screen.getByTestId('dateRangePickerZoomOutButton'));
      });

      const windowMs = moment(end).diff(moment(start));
      const zoomDelta = windowMs * (DEFAULT_ZOOM_FACTOR / 2);
      const expectedStart = moment(start).subtract(zoomDelta, 'ms').toISOString();
      const expectedEnd = moment(end).add(zoomDelta, 'ms').toISOString();

      expect(onChange).toHaveBeenCalledTimes(1);
      const call = onChange.mock.calls[0][0];
      expect(call.start).toBe(expectedStart);
      expect(call.end).toBe(expectedEnd);
    });

    it('accepts a custom zoom factor', async () => {
      const customZoomFactor = 1;
      const { onChange } = renderPicker({
        defaultValue: `${start} to ${end}`,
        showTimeWindowButtons: { zoomFactor: customZoomFactor },
      });

      await act(async () => {
        fireEvent.click(screen.getByTestId('dateRangePickerZoomOutButton'));
      });

      const windowMs = moment(end).diff(moment(start));
      const zoomDelta = windowMs * (customZoomFactor / 2);
      const expectedStart = moment(start).subtract(zoomDelta, 'ms').toISOString();
      const expectedEnd = moment(end).add(zoomDelta, 'ms').toISOString();

      expect(onChange).toHaveBeenCalledTimes(1);
      const call = onChange.mock.calls[0][0];
      expect(call.start).toBe(expectedStart);
      expect(call.end).toBe(expectedEnd);
    });

    it('expands by ZOOM_DELTA_FALLBACK_MS when time window is 0', async () => {
      const sameTime = '2025-01-01T12:00:00.000Z';
      const { onChange } = renderPicker({ defaultValue: `${sameTime} to ${sameTime}` });

      await act(async () => {
        fireEvent.click(screen.getByTestId('dateRangePickerZoomOutButton'));
      });

      const expectedStart = moment(sameTime).subtract(ZOOM_DELTA_FALLBACK_MS, 'ms').toISOString();
      const expectedEnd = moment(sameTime).add(ZOOM_DELTA_FALLBACK_MS, 'ms').toISOString();

      expect(onChange).toHaveBeenCalledTimes(1);
      const call = onChange.mock.calls[0][0];
      expect(call.start).toBe(expectedStart);
      expect(call.end).toBe(expectedEnd);
    });
  });

  describe('zoom in', () => {
    const start = '2025-01-01T00:00:00.000Z';
    const end = '2025-01-02T00:00:00.000Z';

    it('shrinks the window on both ends with default zoom factor', async () => {
      const { onChange } = renderPicker({
        defaultValue: `${start} to ${end}`,
        showTimeWindowButtons: { showZoomIn: true },
      });

      await act(async () => {
        fireEvent.click(screen.getByTestId('dateRangePickerZoomInButton'));
      });

      const windowMs = moment(end).diff(moment(start));
      const zoomDelta = windowMs * (DEFAULT_ZOOM_FACTOR / 2);
      const expectedStart = moment(start).add(zoomDelta, 'ms').toISOString();
      const expectedEnd = moment(end).subtract(zoomDelta, 'ms').toISOString();

      expect(onChange).toHaveBeenCalledTimes(1);
      const call = onChange.mock.calls[0][0];
      expect(call.start).toBe(expectedStart);
      expect(call.end).toBe(expectedEnd);
    });

    it('accepts a custom zoom factor', async () => {
      const customZoomFactor = 0.42;
      const { onChange } = renderPicker({
        defaultValue: `${start} to ${end}`,
        showTimeWindowButtons: { showZoomIn: true, zoomFactor: customZoomFactor },
      });

      await act(async () => {
        fireEvent.click(screen.getByTestId('dateRangePickerZoomInButton'));
      });

      const windowMs = moment(end).diff(moment(start));
      const zoomDelta = windowMs * (customZoomFactor / 2);
      const expectedStart = moment(start).add(zoomDelta, 'ms').toISOString();
      const expectedEnd = moment(end).subtract(zoomDelta, 'ms').toISOString();

      expect(onChange).toHaveBeenCalledTimes(1);
      const call = onChange.mock.calls[0][0];
      expect(call.start).toBe(expectedStart);
      expect(call.end).toBe(expectedEnd);
    });

    it('does nothing when time window is 0', async () => {
      const sameTime = '2025-01-01T12:00:00.000Z';
      const { onChange } = renderPicker({
        defaultValue: `${sameTime} to ${sameTime}`,
        showTimeWindowButtons: { showZoomIn: true },
      });

      await act(async () => {
        fireEvent.click(screen.getByTestId('dateRangePickerZoomInButton'));
      });

      expect(onChange).not.toHaveBeenCalled();
    });
  });

  describe('timePrecision', () => {
    // A full calendar day: the `.999` end is what a display precision of
    // seconds or minutes would truncate.
    const start = '2025-01-01T00:00:00.000Z';
    const end = '2025-01-01T23:59:59.999Z';

    it.each(['m', 's'] as const)(
      'keeps millisecond precision in the applied range when the display precision is %s',
      async (timePrecision) => {
        const { onChange } = renderPicker({
          defaultValue: `${start} to ${end}`,
          settings: { roundRelativeTime: false, timePrecision },
        });

        await act(async () => {
          fireEvent.click(screen.getByTestId('dateRangePickerNextButton'));
        });

        // Stepping forward moves to the adjacent window of the same duration
        const windowMs = moment(end).diff(moment(start));
        const expectedStart = moment(end).add(1, 'ms').toISOString();
        const expectedEnd = moment(expectedStart).add(windowMs, 'ms').toISOString();

        expect(onChange).toHaveBeenCalledTimes(1);
        const call = onChange.mock.calls[0][0];
        expect(call.start).toBe(expectedStart);
        expect(call.end).toBe(expectedEnd);
        expect(call.startDate?.toISOString()).toBe(expectedStart);
        expect(call.endDate?.toISOString()).toBe(expectedEnd);
      }
    );
  });

  describe('zoomFactor', () => {
    it('throws for out-of-range values', () => {
      function renderPickerWithZoomFactor(zoomFactor: number | string) {
        renderPicker({
          defaultValue: '-5m',
          showTimeWindowButtons: { zoomFactor },
        });
      }

      expect(() => renderPickerWithZoomFactor(-0.5)).toThrow();

      expect(() => renderPickerWithZoomFactor(1.1)).toThrow();

      expect(() => renderPickerWithZoomFactor('200%')).toThrow();
    });
  });
});
