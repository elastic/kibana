/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { screen, within } from '@testing-library/react';
import React from 'react';
import { render } from '../../../utils/test_helper';
import { SliRoundingScheduleTable } from './sli_rounding_schedule_table';

const getRows = () =>
  within(screen.getByTestId('sloSliRoundingScheduleTable')).getAllByRole('row').slice(1);

describe('SliRoundingScheduleTable', () => {
  it('shows an empty state when the schedule was not created yet', () => {
    render(<SliRoundingScheduleTable schedule={null} />);

    expect(screen.getByTestId('sloSliRoundingScheduleEmpty')).toHaveTextContent(
      'The rounding schedule has not been created yet'
    );
    expect(screen.queryByTestId('sloSliRoundingScheduleTable')).not.toBeInTheDocument();
  });

  it('shows a single segment in effect since the beginning', () => {
    render(<SliRoundingScheduleTable schedule={[{ from: null, rounding: 'monthly' }]} />);

    const [row] = getRows();
    expect(row).toHaveTextContent('Since the beginning');
    expect(row).toHaveTextContent('Monthly');
    expect(row).toHaveTextContent('In effect');
  });

  it('marks a segment starting in the future as scheduled', () => {
    render(
      <SliRoundingScheduleTable
        schedule={[
          { from: null, rounding: 'legacy' },
          { from: '2999-01-01T00:00:00.000Z', rounding: 'weekly' },
        ]}
      />
    );

    const [legacy, pending] = getRows();
    expect(legacy).toHaveTextContent('Previous rounding of each version');
    expect(legacy).toHaveTextContent('In effect');
    expect(pending).toHaveTextContent('January 1, 2999 (UTC)');
    expect(pending).toHaveTextContent('Weekly');
    expect(within(pending).getByTestId('sloSliRoundingSegmentScheduled')).toHaveTextContent(
      'Scheduled'
    );
  });

  it('only marks the latest started segment as in effect', () => {
    render(
      <SliRoundingScheduleTable
        schedule={[
          { from: null, rounding: 'legacy' },
          { from: '2000-01-01T00:00:00.000Z', rounding: 'daily' },
        ]}
      />
    );

    const [legacy, current] = getRows();
    expect(legacy).not.toHaveTextContent('In effect');
    expect(current).toHaveTextContent('January 1, 2000 (UTC)');
    expect(current).toHaveTextContent('Daily');
    expect(current).toHaveTextContent('In effect');
  });
});
