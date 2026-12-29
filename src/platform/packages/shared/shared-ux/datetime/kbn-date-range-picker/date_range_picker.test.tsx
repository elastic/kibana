/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import { EuiThemeProvider } from '@elastic/eui';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { renderWithEuiTheme } from '@kbn/test-jest-helpers';

import { DateRangePicker, type DateRangePickerProps } from './date_range_picker';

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
