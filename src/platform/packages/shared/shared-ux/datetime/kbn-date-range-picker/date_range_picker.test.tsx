/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { screen, waitFor, within } from '@testing-library/react';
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

    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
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
