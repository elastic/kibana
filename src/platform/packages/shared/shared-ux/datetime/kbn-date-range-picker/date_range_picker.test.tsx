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
});
