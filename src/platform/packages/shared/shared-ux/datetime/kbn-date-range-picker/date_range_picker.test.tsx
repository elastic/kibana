/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithEuiTheme } from '@kbn/test-jest-helpers';

import { DateRangePicker, type DateRangePickerProps } from './date_range_picker';
import { useDateRangePickerContext } from './date_range_picker_context';

const defaultProps: DateRangePickerProps = {
  defaultValue: 'last 20 minutes',
  onChange: () => {},
  settings: { roundRelativeTime: false },
  onSettingsChange: () => {},
};

describe('DateRangePicker', () => {
  it('renders', () => {
    const { container } = renderWithEuiTheme(<DateRangePicker {...defaultProps} />);

    expect(container.firstChild).toMatchSnapshot();
  });

  it('keeps keyboard focus inside the dialog after opening a panel from the main panel', async () => {
    const user = userEvent.setup();
    renderWithEuiTheme(<DateRangePicker {...defaultProps} />);

    await user.tab();
    await user.keyboard('{Enter}');
    expect(screen.getByTestId('dateRangePickerInput')).toHaveFocus();

    await user.keyboard('{ArrowDown}');
    const dialog = screen.getByRole('dialog');
    within(screen.getByTestId('dateRangePickerCustomRangeNavItem')).getByRole('button').focus();
    await user.keyboard('{Enter}');
    expect(screen.getByTestId('dateRangePickerSubPanelBackButton')).toHaveFocus();

    await user.tab();
    expect(dialog.contains(document.activeElement)).toBe(true);

    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  describe('minDate and maxDate', () => {
    afterEach(() => {
      jest.useRealTimers();
    });

    const openAndType = async (user: ReturnType<typeof userEvent.setup>, text: string) => {
      await user.click(screen.getByTestId('dateRangePickerControlButton'));
      const input = screen.getByTestId('dateRangePickerInput');
      await user.clear(input);
      await user.type(input, `${text}{Enter}`);
    };

    it('reports a typed range that starts before minDate as invalid, with the reason', async () => {
      const user = userEvent.setup();
      const onChange = jest.fn();
      renderWithEuiTheme(
        <DateRangePicker {...defaultProps} onChange={onChange} minDate="now-3d" />
      );

      await openAndType(user, 'last 7 days');
      expect(onChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ isInvalid: true, invalidReason: 'beforeMinDate' })
      );

      await openAndType(user, 'last 3 days');
      expect(onChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ start: 'now-3d', end: 'now', isInvalid: false })
      );
    });

    it('applies "Today" until now when maxDate is "now"', async () => {
      const user = userEvent.setup();
      const onChange = jest.fn();
      renderWithEuiTheme(<DateRangePicker {...defaultProps} onChange={onChange} maxDate="now" />);

      await openAndType(user, 'today');
      expect(onChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ start: 'now/d', end: 'now', isInvalid: false })
      );
    });

    describe('in the Calendar', () => {
      const NOW = new Date('2025-01-10T14:00:00.000Z');

      const applyCalendarDay = (day: string, props: Partial<DateRangePickerProps>) => {
        jest.useFakeTimers().setSystemTime(NOW);
        const onChange = jest.fn();
        renderWithEuiTheme(
          <DateRangePicker
            {...defaultProps}
            {...props}
            defaultValue=""
            onChange={onChange}
            timeZone="UTC"
          />
        );

        fireEvent.click(screen.getByTestId('dateRangePickerControlButton'));
        fireEvent.click(
          within(screen.getByTestId('dateRangePickerCalendarNavItem')).getByRole('button')
        );
        const dayButton = document.querySelector(`[data-day="${day}"] button`);
        if (!dayButton) throw new Error(`Expected the calendar to show ${day}`);
        fireEvent.click(dayButton);
        jest.setSystemTime(new Date(NOW.getTime() + 60_000));
        fireEvent.click(screen.getByTestId('dateRangePickerCalendarApplyButton'));
        act(() => jest.runOnlyPendingTimers());
        return onChange;
      };

      it('keeps the day of minDate on the limit as time passes', () => {
        const onChange = applyCalendarDay('2025-01-07', { minDate: 'now-3d' });

        expect(onChange).toHaveBeenLastCalledWith(
          expect.objectContaining({
            start: 'now-3d',
            end: '2025-01-07T23:59:59.999Z',
            isInvalid: false,
          })
        );
      });

      it('applies the day of maxDate="now" until now', () => {
        const onChange = applyCalendarDay('2025-01-10', { maxDate: 'now' });

        expect(onChange).toHaveBeenLastCalledWith(
          expect.objectContaining({
            start: '2025-01-10T00:00:00.000Z',
            end: 'now',
            isInvalid: false,
          })
        );
      });
    });

    it('lets custom panels read the resolved limits', async () => {
      const user = userEvent.setup();
      const LimitsPanel = () => {
        const { minDate, maxDate } = useDateRangePickerContext();
        return <span data-test-subj="limits">{`${minDate?.getTime()}|${maxDate}`}</span>;
      };
      renderWithEuiTheme(
        <DateRangePicker
          {...defaultProps}
          minDate="2026-01-15T00:00:00.000Z"
          panels={[{ id: 'limits', title: 'Limits', component: LimitsPanel }]}
        />
      );

      await user.click(screen.getByTestId('dateRangePickerControlButton'));
      const limitsButton = screen.getByRole('button', { name: 'Limits' });
      await waitFor(() => expect(limitsButton).not.toHaveStyle({ pointerEvents: 'none' }));
      await user.click(limitsButton);
      expect(screen.getByTestId('limits')).toHaveTextContent(
        `${new Date('2026-01-15T00:00:00.000Z').getTime()}|undefined`
      );
    });
  });
});
