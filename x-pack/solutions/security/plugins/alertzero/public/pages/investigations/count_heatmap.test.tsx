/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import type { InvestigationsHistogram } from '@kbn/agentic-investigations-plugin/common/investigations/investigation';
import { CountHeatmap, type CountHeatmapProps } from './count_heatmap';

jest.mock('../../hooks/use_kibana_time_zone', () => ({ useKibanaTimeZone: () => 'UTC' }));

const HISTOGRAM: InvestigationsHistogram = {
  from: '2026-12-10T00:00:00.000Z',
  to: '2026-12-10T03:00:00.000Z',
  buckets: [
    {
      from: '2026-12-10T00:00:00.000Z',
      to: '2026-12-10T01:00:00.000Z',
      counts: { critical: 4, high: 0, medium: 1, low: 0 },
    },
    {
      from: '2026-12-10T01:00:00.000Z',
      to: '2026-12-10T02:00:00.000Z',
      counts: { critical: 0, high: 2, medium: 0, low: 0 },
    },
    {
      from: '2026-12-10T02:00:00.000Z',
      to: '2026-12-10T03:00:00.000Z',
      counts: { critical: 1, high: 0, medium: 0, low: 4 },
    },
  ],
  max: 4,
};

const setup = (props: Partial<CountHeatmapProps> = {}) => {
  const onSelectRange = jest.fn();
  render(
    <I18nProvider>
      <CountHeatmap
        histogram={HISTOGRAM}
        isLoading={false}
        isError={false}
        onSelectRange={onSelectRange}
        {...props}
      />
    </I18nProvider>
  );
  return { onSelectRange };
};

const cell = (severity: string, column: number) =>
  screen.getByTestId(`alertzeroInvestigationsHeatmapCell-${severity}-${column}`);

describe('CountHeatmap', () => {
  it('draws one cell per severity and bucket, named with its count and time span', () => {
    setup();

    expect(screen.getAllByRole('button')).toHaveLength(12);
    expect(cell('critical', 0)).toHaveAccessibleName(
      'Critical: 4 investigations, Dec 10, 00:00 – Dec 10, 01:00. Select to show only this time window.'
    );
    expect(cell('medium', 0)).toHaveAccessibleName(
      'Medium: 1 investigation, Dec 10, 00:00 – Dec 10, 01:00. Select to show only this time window.'
    );
  });

  it('summarizes the counts per severity for assistive technology', () => {
    setup();

    expect(screen.getByTestId('alertzeroInvestigationsHeatmapGrid')).toHaveAccessibleName(
      'Investigations count by severity over time: 5 Critical, 2 High, 1 Medium, 4 Low. Use the arrow keys to move between cells.'
    );
  });

  it('gives the same count the same intensity in every row, and no count the neutral color', () => {
    setup();

    // Critical and Low both peak at the chart maximum, so both are at their full color.
    expect(cell('critical', 0).style.backgroundColor).not.toBe(
      cell('critical', 2).style.backgroundColor
    );
    expect(cell('critical', 1).style.backgroundColor).toBe(cell('low', 0).style.backgroundColor);
    expect(cell('critical', 0).style.backgroundColor).not.toBe(
      cell('low', 2).style.backgroundColor
    );
  });

  it('labels the time axis and shows the legend', () => {
    setup();

    expect(
      screen.getAllByTestId('alertzeroInvestigationsHeatmapTick').map((tick) => tick.textContent)
    ).toEqual(['00:00', '00:45', '01:30', '02:15', '03:00']);
    expect(screen.getByText('Less')).toBeInTheDocument();
    expect(screen.getByText('More')).toBeInTheDocument();
  });

  it('narrows the queue to the bucket of a clicked cell', () => {
    const { onSelectRange } = setup();

    fireEvent.click(cell('high', 1));

    expect(onSelectRange).toHaveBeenCalledWith(
      '2026-12-10T01:00:00.000Z',
      '2026-12-10T02:00:00.000Z'
    );
  });

  it('is one tab stop, with the arrow keys moving between cells', () => {
    setup();

    expect(cell('critical', 0)).toHaveAttribute('tabindex', '0');
    expect(cell('critical', 1)).toHaveAttribute('tabindex', '-1');

    act(() => cell('critical', 0).focus());
    fireEvent.keyDown(cell('critical', 0), { key: 'ArrowRight' });
    expect(cell('critical', 1)).toHaveFocus();
    fireEvent.keyDown(cell('critical', 1), { key: 'ArrowDown' });
    expect(cell('high', 1)).toHaveFocus();
    expect(cell('high', 1)).toHaveAttribute('tabindex', '0');
    expect(cell('critical', 0)).toHaveAttribute('tabindex', '-1');

    // The edges stop the focus rather than wrapping it.
    fireEvent.keyDown(cell('high', 1), { key: 'ArrowRight' });
    fireEvent.keyDown(cell('high', 2), { key: 'ArrowRight' });
    expect(cell('high', 2)).toHaveFocus();
  });

  it('says there is nothing to count for a range without buckets', () => {
    setup({ histogram: { ...HISTOGRAM, buckets: [], max: 0 } });

    expect(screen.getByTestId('alertzeroInvestigationsHeatmapMessage')).toHaveTextContent(
      'No investigations to count.'
    );
    expect(screen.queryByTestId('alertzeroInvestigationsHeatmapGrid')).toBeNull();
  });

  it('says so when the counts could not be loaded', () => {
    setup({ histogram: undefined, isError: true });

    expect(screen.getByTestId('alertzeroInvestigationsHeatmapMessage')).toHaveTextContent(
      'Could not load the investigations count.'
    );
    expect(screen.queryByTestId('alertzeroInvestigationsHeatmapGrid')).toBeNull();
  });
});
