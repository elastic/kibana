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
import { renderWithEuiTheme } from '@kbn/test-jest-helpers';

import { CalendarView } from './calendar_view';

describe('CalendarView', () => {
  const getDayButton = (day: number) => {
    const button = screen
      .getAllByRole('button')
      .find(({ textContent }) => textContent === `${day}`);
    if (!button) throw new Error(`No button for day ${day}`);
    return button;
  };

  it('disables the days in `disabledDays`, but not the days of the limits', () => {
    renderWithEuiTheme(
      <CalendarView
        year={2026}
        monthIndex={1}
        range={undefined}
        setRange={() => {}}
        disabledDays={[
          { before: new Date(2026, 1, 10, 14, 30) },
          { after: new Date(2026, 1, 20, 9) },
        ]}
      />
    );

    expect(getDayButton(9)).toBeDisabled();
    expect(getDayButton(10)).toBeEnabled();
    expect(getDayButton(20)).toBeEnabled();
    expect(getDayButton(21)).toBeDisabled();
  });
});
