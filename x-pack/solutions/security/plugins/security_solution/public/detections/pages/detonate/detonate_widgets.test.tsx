/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { DetonateWidgets } from './detonate_widgets';
import type { DetonationRow } from './detonation_rows';

const storage = { get: jest.fn(), set: jest.fn() };

jest.mock('../../../common/lib/kibana', () => ({
  useKibana: () => ({ services: { storage } }),
}));
jest.mock('@kbn/charts-theme', () => ({ useElasticChartsTheme: () => ({}) }));
jest.mock('@elastic/charts', () => ({
  Axis: () => null,
  BarSeries: () => null,
  Chart: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  Partition: () => null,
  PartitionLayout: { sunburst: 'sunburst' },
  Position: { Bottom: 'bottom', Left: 'left' },
  ScaleType: { Time: 'time', Linear: 'linear' },
  Settings: () => null,
}));

const row = (id: string, verdict?: DetonationRow['verdict']): DetonationRow => ({
  id,
  fileName: `${id}.exe`,
  sha256: id,
  environment: 'Windows 11 x64',
  status: 'complete',
  verdict,
  submitted: '2026-11-11T09:41:00.000Z',
  origin: 'manual',
  submittedBy: 'Someone',
});

const ROWS = [
  row('a', 'Malicious'),
  row('b', 'Malicious'),
  row('c', 'Suspicious'),
  row('d', 'Benign'),
  row('e', 'Benign'),
  row('f', 'Benign'),
  row('g'),
];

const renderWidgets = () =>
  render(
    <EuiProvider>
      <DetonateWidgets rows={ROWS} />
    </EuiProvider>
  );

describe('<DetonateWidgets />', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    storage.get.mockReturnValue(undefined);
  });

  it('shows the four charts, expanded, by default', () => {
    const { getByTestId, queryByTestId } = renderWidgets();

    expect(getByTestId('detonateWidgetVerdicts')).toBeInTheDocument();
    expect(getByTestId('detonateWidgetCoverageGaps')).toBeInTheDocument();
    expect(getByTestId('detonateWidgetTopIndicators')).toBeInTheDocument();
    expect(getByTestId('detonateWidgetTrend')).toBeInTheDocument();
    expect(queryByTestId('detonateWidgetsSummary')).not.toBeInTheDocument();
    expect(getByTestId('detonateWidgetsToggle')).toHaveAttribute('aria-expanded', 'true');
  });

  it('collapses to one summary row with the verdict counts, top gap and top indicator', () => {
    const { getByTestId, queryByTestId } = renderWidgets();

    fireEvent.click(getByTestId('detonateWidgetsToggle'));

    expect(queryByTestId('detonateWidgetVerdicts')).not.toBeInTheDocument();
    expect(getByTestId('detonateWidgetsVerdicts')).toHaveTextContent(
      'Malicious: 2Suspicious: 1Benign: 3'
    );
    expect(getByTestId('detonateWidgetsTopGap')).toHaveTextContent(
      'Top coverage gap: Suspicious Process Injection via CreateRemoteThread'
    );
    expect(getByTestId('detonateWidgetsTopIndicator')).toHaveTextContent(
      'Top indicator: IP 185.220.101.47'
    );
    expect(getByTestId('detonateWidgetsToggle')).toHaveAttribute('aria-expanded', 'false');
  });

  it('expands again', () => {
    const { getByTestId, queryByTestId } = renderWidgets();

    fireEvent.click(getByTestId('detonateWidgetsToggle'));
    fireEvent.click(getByTestId('detonateWidgetsToggle'));

    expect(getByTestId('detonateWidgetTrend')).toBeInTheDocument();
    expect(queryByTestId('detonateWidgetsSummary')).not.toBeInTheDocument();
  });

  it('remembers the choice', () => {
    const { getByTestId } = renderWidgets();

    fireEvent.click(getByTestId('detonateWidgetsToggle'));
    expect(storage.set).toHaveBeenLastCalledWith(
      'securitySolution.detonate.widgetsExpanded',
      false
    );

    fireEvent.click(getByTestId('detonateWidgetsToggle'));
    expect(storage.set).toHaveBeenLastCalledWith('securitySolution.detonate.widgetsExpanded', true);
  });

  it('starts collapsed when it was left collapsed', () => {
    storage.get.mockReturnValue(false);

    const { getByTestId, queryByTestId } = renderWidgets();

    expect(getByTestId('detonateWidgetsSummary')).toBeInTheDocument();
    expect(queryByTestId('detonateWidgetTrend')).not.toBeInTheDocument();
  });
});
