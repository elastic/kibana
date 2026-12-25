/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { EuiThemeProvider } from '@elastic/eui';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { renderWithEuiTheme } from '@kbn/test-jest-helpers';

import { DateRangePicker, type DateRangePickerProps } from './date_range_picker';
import { useDateRangePickerContext } from './date_range_picker_context';

const defaultProps: DateRangePickerProps = {
  defaultValue: 'last 20 minutes',
  onChange: () => {},
  settings: { roundRelativeTime: false },
  onSettingsChange: () => {},
};

const openDialog = async (user: UserEvent) => {
  await user.click(screen.getByTestId('dateRangePickerControlButton'));
  await screen.findByRole('dialog');
};

/** Waits for the popover to unmount after dismissal. */
const waitForDialogToClose = async () => {
  await waitFor(() => {
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
};

const closeDialog = async (user: UserEvent) => {
  await user.keyboard('{Escape}');
  await waitForDialogToClose();
};

const getNavItemButton = (testSubj: string) =>
  within(screen.getByTestId(testSubj)).getByRole('button');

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

    await closeDialog(user);
  });

  describe('reopening the dialog', () => {
    it.each([
      ['Calendar', 'dateRangePickerCalendarNavItem', 'dateRangePickerCalendarPanel'],
      ['Custom range', 'dateRangePickerCustomRangeNavItem', 'dateRangePickerCustomRangePanel'],
    ])(
      'reopens on the %s panel it was closed on, with Back leading to the main panel',
      async (_, navItem, panel) => {
        const user = userEvent.setup();
        renderWithEuiTheme(<DateRangePicker {...defaultProps} />);

        await openDialog(user);
        await user.click(getNavItemButton(navItem));
        await closeDialog(user);
        await openDialog(user);

        expect(screen.getByTestId(panel)).toBeInTheDocument();

        await user.click(screen.getByTestId('dateRangePickerSubPanelBackButton'));

        expect(screen.getByTestId('dateRangePickerMainPanel')).toBeInTheDocument();
      }
    );

    it('reopens on Custom range after applying a range', async () => {
      const user = userEvent.setup();
      const onChange = jest.fn();
      renderWithEuiTheme(<DateRangePicker {...defaultProps} onChange={onChange} />);

      await openDialog(user);
      await user.click(getNavItemButton('dateRangePickerCustomRangeNavItem'));
      const startCount = screen.getByTestId('dateRangePickerStartRelativeCount');
      await user.clear(startCount);
      await user.type(startCount, '45');
      await user.click(screen.getByTestId('dateRangePickerCustomRangeApplyButton'));

      expect(onChange).toHaveBeenCalledWith(
        expect.objectContaining({ start: 'now-45m', end: 'now' })
      );
      await waitForDialogToClose();
      await openDialog(user);

      expect(screen.getByTestId('dateRangePickerCustomRangePanel')).toBeInTheDocument();
    });

    it('reopens on Calendar after clicking outside the picker', async () => {
      const user = userEvent.setup();
      renderWithEuiTheme(
        <>
          <button type="button">Outside the picker</button>
          <DateRangePicker {...defaultProps} />
        </>
      );
      const outsideButton = screen.getByRole('button', { name: 'Outside the picker' });

      await openDialog(user);
      await user.click(getNavItemButton('dateRangePickerCalendarNavItem'));
      await user.click(outsideButton);
      await waitForDialogToClose();
      await openDialog(user);

      expect(screen.getByTestId('dateRangePickerCalendarPanel')).toBeInTheDocument();
    });

    it.each<[string, () => HTMLElement, Partial<DateRangePickerProps>]>([
      ['Settings', () => screen.getByTestId('dateRangePickerSettingsButton'), {}],
      [
        'Auto-refresh',
        () => getNavItemButton('dateRangePickerAutoRefreshNavItem'),
        {
          onRefresh: () => {},
          autoRefresh: { isEnabled: false, isPaused: true, intervalMs: 10_000 },
        },
      ],
    ])('reopens on the main panel after closing on the %s panel', async (_, getTrigger, props) => {
      const user = userEvent.setup();
      renderWithEuiTheme(<DateRangePicker {...defaultProps} {...props} />);

      await openDialog(user);
      await user.click(getTrigger());
      await closeDialog(user);
      await openDialog(user);

      expect(screen.getByTestId('dateRangePickerMainPanel')).toBeInTheDocument();
    });

    it('reopens on the main panel after going back to it from Calendar', async () => {
      const user = userEvent.setup();
      renderWithEuiTheme(<DateRangePicker {...defaultProps} />);

      await openDialog(user);
      await user.click(getNavItemButton('dateRangePickerCalendarNavItem'));
      await user.click(screen.getByTestId('dateRangePickerSubPanelBackButton'));
      await closeDialog(user);
      await openDialog(user);

      expect(screen.getByTestId('dateRangePickerMainPanel')).toBeInTheDocument();
    });

    it('keeps the Recent tab selected after visiting another panel and after reopening', async () => {
      const user = userEvent.setup();
      renderWithEuiTheme(
        <DateRangePicker {...defaultProps} recent={[{ start: 'now-1h', end: 'now' }]} />
      );

      await openDialog(user);
      await user.click(screen.getByTestId('dateRangePickerRecentTab'));
      await user.click(screen.getByTestId('dateRangePickerSettingsButton'));
      await user.click(screen.getByTestId('dateRangePickerSubPanelBackButton'));

      expect(screen.getByTestId('dateRangePickerRecentTab')).toHaveAttribute(
        'aria-selected',
        'true'
      );

      await closeDialog(user);
      await openDialog(user);

      expect(screen.getByTestId('dateRangePickerRecentTab')).toHaveAttribute(
        'aria-selected',
        'true'
      );
    });

    it('shows presets when the remembered Recent tab has no ranges left', async () => {
      const user = userEvent.setup();
      const { rerender } = render(
        <DateRangePicker {...defaultProps} recent={[{ start: 'now-1h', end: 'now' }]} />,
        { wrapper: EuiThemeProvider }
      );

      await openDialog(user);
      await user.click(screen.getByTestId('dateRangePickerRecentTab'));
      await closeDialog(user);
      rerender(<DateRangePicker {...defaultProps} recent={[]} />);
      await openDialog(user);

      expect(screen.getByTestId('dateRangePickerPresetsTab')).toHaveAttribute(
        'aria-selected',
        'true'
      );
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

  describe('custom dateFormat', () => {
    const start = new Date(2020, 9, 19, 14, 30, 15, 123).toISOString();
    const end = new Date(2020, 9, 21, 9, 5, 7, 456).toISOString();
    const renderWithDateFormat = (onChange: DateRangePickerProps['onChange'] = () => {}) =>
      renderWithEuiTheme(
        <DateRangePicker
          {...defaultProps}
          defaultValue={`${start} to ${end}`}
          dateFormat="DD.MM.YYYY HH:mm"
          onChange={onChange}
        />
      );

    it('shows the format as written on the button, extended where the dates need it', async () => {
      const user = userEvent.setup();
      renderWithDateFormat();

      expect(screen.getByTestId('dateRangePickerControlButton')).toHaveTextContent(
        '19.10.2020 14:30 → 21.10.2020 09:05'
      );

      await openDialog(user);
      expect(screen.getByTestId('dateRangePickerInput')).toHaveValue(
        '19.10.2020 14:30:15.123 to 21.10.2020 09:05:07.456'
      );

      await user.click(getNavItemButton('dateRangePickerCustomRangeNavItem'));
      expect(screen.getByTestId('dateRangePickerStartAbsoluteInput')).toHaveValue(
        '19.10.2020 14:30:15.123'
      );

      await closeDialog(user);
    });

    it('keeps the exact range when it is applied again from the input', async () => {
      const user = userEvent.setup();
      const onChange = jest.fn();
      renderWithDateFormat(onChange);

      await openDialog(user);
      await user.keyboard('{Enter}');

      expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ start, end }));
    });

    it('applies a Custom range field as typed, keeping the precision of the other', async () => {
      const user = userEvent.setup();
      const onChange = jest.fn();
      renderWithDateFormat(onChange);

      await openDialog(user);
      await user.click(getNavItemButton('dateRangePickerCustomRangeNavItem'));
      const startInput = screen.getByTestId('dateRangePickerStartAbsoluteInput');
      await user.clear(startInput);
      await user.type(startInput, '18.10.2020 08:00');
      await user.click(screen.getByTestId('dateRangePickerCustomRangeApplyButton'));

      expect(onChange).toHaveBeenCalledWith(
        expect.objectContaining({
          startDate: new Date(2020, 9, 18, 8, 0),
          endDate: new Date(2020, 9, 21, 9, 5, 7, 456),
        })
      );
    });
  });
});
