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
      await user.click(screen.getByText('Limits'));
      expect(screen.getByTestId('limits')).toHaveTextContent(
        `${new Date('2026-01-15T00:00:00.000Z').getTime()}|undefined`
      );
    });
  });
});
