/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import type { InvestigationSummary } from '@kbn/agentic-investigations-plugin/common';
import { InvestigationsHeatmap } from './investigations_heatmap';
import { buildHeatmapSeries } from './investigations_heatmap_series';

const NOW = new Date('2026-12-07T12:00:00.000Z');

const investigation = (id: string, createdAt: string, severity?: string) =>
  ({
    id,
    title: id,
    title_pending: false,
    created_at: createdAt,
    updated_at: createdAt,
    agent_id: 'a',
    in_progress: false,
    metadata: { status: 'open', ...(severity ? { severity } : {}) },
    subjects: [],
  }) as unknown as InvestigationSummary;

const series = buildHeatmapSeries({
  investigations: [
    investigation('a', '2026-12-06T10:00:00Z', 'critical'),
    investigation('b', '2026-12-06T11:00:00Z', 'critical'),
    investigation('c', '2026-12-03T03:00:00Z', 'low'),
  ],
  rangeFrom: 'now-7d',
  rangeTo: 'now',
  rows: 'severity',
  now: NOW,
});

const renderHeatmap = (props: Partial<React.ComponentProps<typeof InvestigationsHeatmap>> = {}) =>
  render(
    <EuiProvider>
      <I18nProvider>
        <InvestigationsHeatmap series={series} onSelect={jest.fn()} {...props} />
      </I18nProvider>
    </EuiProvider>
  );

describe('InvestigationsHeatmap', () => {
  it('shows a row per severity, with no summary line', () => {
    renderHeatmap();

    for (const label of ['Critical', 'High', 'Medium', 'Low', 'None']) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
    expect(screen.queryByTestId('nightshiftHeatmapSummary')).not.toBeInTheDocument();
  });

  it('selects the clicked square, and clears it when clicked again', () => {
    const onSelect = jest.fn();
    const { rerender } = renderHeatmap({ onSelect });
    const cells = screen
      .getAllByRole('button')
      .filter((button) => button.getAttribute('aria-disabled') !== 'true');

    fireEvent.click(cells[0]);
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ rowKey: expect.any(String), start: expect.any(Number) })
    );

    const selection = onSelect.mock.calls[0][0];
    rerender(
      <EuiProvider>
        <I18nProvider>
          <InvestigationsHeatmap series={series} selected={selection} onSelect={onSelect} />
        </I18nProvider>
      </EuiProvider>
    );
    fireEvent.click(screen.getAllByRole('button', { pressed: true })[0]);
    expect(onSelect).toHaveBeenLastCalledWith(undefined);
  });

  it('shows the time bucket total and its severity counts on hover', async () => {
    renderHeatmap();
    const critical = screen
      .getAllByRole('button')
      .find(
        (button) =>
          button.getAttribute('aria-label')?.startsWith('critical') &&
          button.getAttribute('aria-disabled') !== 'true'
      )!;

    fireEvent.mouseOver(critical);

    const tooltip = await screen.findByTestId('nightshiftHeatmapTooltip');
    expect(tooltip).toHaveTextContent('2 investigations');
    expect(tooltip).toHaveTextContent('Critical');
    expect(tooltip).toHaveTextContent('2');
  });

  it('does not print a total at the end of each row', () => {
    renderHeatmap();

    expect(screen.queryByText('2')).not.toBeInTheDocument();
  });

  it('says so when nothing was opened in the range', () => {
    renderHeatmap({
      series: buildHeatmapSeries({
        investigations: [],
        rangeFrom: 'now-7d',
        rangeTo: 'now',
        rows: 'severity',
        now: NOW,
      }),
    });

    expect(
      screen.getByText('No investigations were opened in this time range.')
    ).toBeInTheDocument();
  });

  it('by service, labels each row with the service name', () => {
    renderHeatmap({
      groupBy: 'service',
      series: buildHeatmapSeries({
        investigations: [
          {
            ...investigation('a', '2026-12-06T10:00:00Z', 'critical'),
            subjects: [
              { type: 'alert', id: 'x', snapshot: { id: 'x', rule_tags: ['service.name:cart'] } },
            ],
          } as unknown as InvestigationSummary,
        ],
        rangeFrom: 'now-7d',
        rangeTo: 'now',
        rows: 'service',
        now: NOW,
      }),
    });

    expect(screen.getByText('cart')).toBeInTheDocument();
    expect(screen.queryByText('Critical')).not.toBeInTheDocument();
  });

  it('pages through services ten at a time, and expands to fifty', () => {
    const onNext = jest.fn();
    const onSizeChange = jest.fn();
    const services = Array.from({ length: 12 }, (_, i) => `svc-${i}`);
    const fixed = buildHeatmapSeries({
      investigations: [],
      rangeFrom: 'now-7d',
      rangeTo: 'now',
      rows: 'service',
      fixedRows: { keys: services, offset: 0, limit: 10 },
      now: NOW,
    });
    renderHeatmap({
      groupBy: 'service',
      series: fixed,
      paging: {
        offset: 0,
        size: 10,
        total: 12,
        onNext,
        onPrevious: jest.fn(),
        onSizeChange,
      },
    });

    // Services with no investigations are still rows.
    expect(screen.getByText('svc-0')).toBeInTheDocument();
    expect(screen.getByTestId('nightshiftHeatmapPagingRange')).toHaveTextContent(
      'Services 1–10 of 12'
    );
    fireEvent.click(screen.getByTestId('nightshiftHeatmapNext'));
    expect(onNext).toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('nightshiftHeatmapSize'));
    expect(onSizeChange).toHaveBeenCalledWith(50);
  });
});
