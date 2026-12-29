/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { of } from 'rxjs';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TestProviders } from '../../../../common/mock';
import { useKibana } from '../../../../common/lib/kibana';
import { useMissingRiskEnginePrivileges } from '../../../hooks/use_missing_risk_engine_privileges';
import { QueryTimeoutError } from '../../home/queries/query_timeout';
import type { TimeRange } from '../../home/queries/time_range';
import { RiskPostureSection } from './risk_posture_section';
import { getPostureWindow, postureColumn, scoredColumn } from './queries/risk_posture_series_query';
import { POSTURE_LEVELS } from './risk_posture_types';

jest.mock('../../../../common/lib/kibana');
jest.mock('../../../hooks/use_missing_risk_engine_privileges');
jest.mock('../../../../common/hooks/use_space_id', () => ({ useSpaceId: () => 'default' }));
jest.mock('../../../../common/hooks/use_resolved_latest_entities_index_name', () => ({
  useResolvedLatestEntitiesIndexName: () => ({
    data: { indexName: '.entities.v2.latest.security_default' },
    isError: false,
  }),
}));
let mockNavigatedTo: string | undefined;
jest.mock('@kbn/security-solution-navigation/links', () => ({
  useGetLinkProps: () => (params: { path: string }) => ({
    href: `/entity_analytics_home_page${params.path}`,
    onClick: () => {
      mockNavigatedTo = params.path;
    },
  }),
}));
jest.mock('@kbn/charts-theme', () => ({ useElasticChartsTheme: () => ({}) }));
jest.mock('@elastic/charts', () => ({
  Chart: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Settings: () => null,
  Tooltip: () => null,
  Axis: () => null,
  // The drawn levels are what matters: a level that is off must not be rendered at all.
  AreaSeries: ({ id }: { id: string }) => <div data-test-subj={`riskPostureArea-${id}`} />,
  Position: { Left: 'left', Bottom: 'bottom' },
  ScaleType: { Linear: 'linear', Time: 'time' },
  CurveType: { CURVE_MONOTONE_X: 'curveMonotoneX', LINEAR: 'linear' },
}));

const mockUseKibana = useKibana as jest.Mock;
const mockUsePrivileges = useMissingRiskEnginePrivileges as jest.Mock;

/** Current counts in the entity store: Critical 3 + High 12 = 15 high-risk. */
const STORE_COUNTS = { Critical: 3, High: 12, Moderate: 3, Low: 3 };

const storeResponse = () =>
  of({
    rawResponse: {
      aggregations: {
        risk_levels: {
          levels: {
            buckets: Object.entries(STORE_COUNTS).map(([key, doc_count]) => ({ key, doc_count })),
          },
        },
        group_risk_levels: { levels: { buckets: [] } },
      },
    },
  });

/** History where the oldest point had Critical 1 + High 4 = 5, and every other point 2 + 5. */
const seriesResponse = (timeRange: TimeRange) => {
  const { points } = getPostureWindow(timeRange);
  const oldest = points - 1;
  const columns: Array<{ name: string; type: string }> = [];
  const row: number[] = [];
  for (let k = 0; k < points; k++) {
    POSTURE_LEVELS.forEach((level) => {
      columns.push({ name: postureColumn(level, k), type: 'long' });
      row.push(
        (
          {
            Critical: k === oldest ? 1 : 2,
            High: k === oldest ? 4 : 5,
            Moderate: 3,
            Low: 3,
          } as const
        )[level]
      );
    });
    columns.push({ name: scoredColumn(k), type: 'long' });
    row.push(20);
  }
  return { rawResponse: { columns, values: [row] } };
};

interface Setup {
  seriesMissingIndex?: boolean;
  seriesError?: Error;
  timeRange?: TimeRange;
}

const setup = ({ seriesMissingIndex, seriesError, timeRange = '24h' }: Setup = {}) => {
  const onTimeRangeChange = jest.fn();
  const esql = jest.fn(async ({ query }: { query: string }) => {
    if (seriesMissingIndex) throw new Error('Unknown index [risk-score.risk-score-default]');
    if (seriesError) throw seriesError;
    return seriesResponse(timeRange);
  });
  mockUseKibana.mockReturnValue({
    services: {
      data: { search: { search: jest.fn(() => storeResponse()), esql } },
      docLinks: {
        links: { securitySolution: { entityAnalytics: { riskScorePrerequisites: '' } } },
      },
    },
  });
  render(
    <TestProviders>
      <RiskPostureSection timeRange={timeRange} onTimeRangeChange={onTimeRangeChange} />
    </TestProviders>
  );
  return { esql, onTimeRangeChange };
};

describe('RiskPostureSection', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockNavigatedTo = undefined;
    mockUsePrivileges.mockReturnValue({ isLoading: false, hasAllRequiredPrivileges: true });
  });

  it('changes the page time range from the section header', () => {
    const { onTimeRangeChange } = setup();

    fireEvent.click(screen.getByTestId('eaTimeRange-30d'));

    expect(onTimeRangeChange).toHaveBeenCalledWith('30d');
  });

  it('shows the critical and high entities now, their change over the range and every level count', async () => {
    setup();

    expect(await screen.findByTestId('riskPostureHeadline')).toHaveTextContent('15');
    expect(screen.getByText('Critical- and high-risk entities')).toBeInTheDocument();
    // 15 now against 5 at the start of the range.
    expect(screen.getByTestId('riskPostureChange')).toHaveTextContent('+10');
    expect(await screen.findByTestId('riskPostureArea-Critical')).toBeInTheDocument();
    expect(screen.getByTestId('riskPostureArea-High')).toBeInTheDocument();
    expect(screen.queryByTestId('riskPostureArea-Moderate')).not.toBeInTheDocument();

    // Every level has its current count, drawn or not.
    expect(screen.getByTestId('riskPostureLegend-Critical')).toHaveTextContent('3');
    expect(screen.getByTestId('riskPostureLegend-High')).toHaveTextContent('12');
    expect(screen.getByTestId('riskPostureLegend-Moderate')).toHaveTextContent('3');
    expect(screen.getByRole('button', { name: 'Critical' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(screen.getByRole('button', { name: 'Moderate' })).toHaveAttribute(
      'aria-pressed',
      'false'
    );
  });

  it('draws a level and counts it in the headline when it is switched on, and keeps one level on', async () => {
    setup();
    await screen.findByTestId('riskPostureArea-High');

    fireEvent.click(screen.getByRole('button', { name: 'Moderate' }));

    expect(screen.getByTestId('riskPostureArea-Moderate')).toBeInTheDocument();
    expect(screen.getByTestId('riskPostureHeadline')).toHaveTextContent('18');
    expect(screen.getByText('Critical-, high-, and moderate-risk entities')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Low' }));
    expect(screen.getByText('Entities at low risk or above')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Low' }));

    fireEvent.click(screen.getByRole('button', { name: 'Critical' }));
    fireEvent.click(screen.getByRole('button', { name: 'High' }));
    fireEvent.click(screen.getByRole('button', { name: 'Moderate' }));

    // The last shown level cannot be switched off.
    expect(screen.getByTestId('riskPostureArea-Moderate')).toBeInTheDocument();
    expect(screen.getByText('Moderate-risk entities')).toBeInTheDocument();
  });

  it('opens All entities filtered on the level of a legend row and on the shown levels from the headline', async () => {
    setup({ timeRange: '7d' });
    await screen.findByTestId('riskPostureArea-High');

    fireEvent.click(screen.getByRole('link', { name: 'Show the high entities in All entities' }));
    expect(mockNavigatedTo).toBe('?eaTimeRange=7d&eaRiskLevels=High');

    expect(screen.getByTestId('riskPostureHeadline')).toHaveAttribute(
      'href',
      '/entity_analytics_home_page?eaTimeRange=7d&eaRiskLevels=Critical%2CHigh'
    );
  });

  it('shows the current numbers, and no change, when there is no risk score history yet', async () => {
    setup({ seriesMissingIndex: true });

    expect(await screen.findByTestId('riskPostureNotEnoughHistory')).toBeInTheDocument();
    expect(screen.queryByTestId('riskPostureArea-High')).not.toBeInTheDocument();
    expect(screen.getByTestId('riskPostureHeadline')).toHaveTextContent('15');
    expect(screen.queryByTestId('riskPostureChange')).not.toBeInTheDocument();
    expect(screen.queryByTestId('riskPostureSeriesError')).not.toBeInTheDocument();
    expect(screen.getByTestId('riskPostureLegend-High')).toHaveTextContent('12');
  });

  it('keeps the current numbers when the history query times out', async () => {
    setup({ seriesError: new QueryTimeoutError() });

    expect(await screen.findByTestId('riskPostureSeriesError')).toHaveTextContent(
      'took longer than 90 seconds'
    );
    expect(screen.getByTestId('riskPostureHeadline')).toHaveTextContent('15');
    expect(screen.getByTestId('riskPostureLegend-Critical')).toHaveTextContent('3');
  });

  it('asks nothing and says what is missing when the user cannot read risk scores', async () => {
    mockUsePrivileges.mockReturnValue({
      isLoading: false,
      hasAllRequiredPrivileges: false,
      missingPrivileges: {
        indexPrivileges: [['risk-score.risk-score-*', ['read']]],
        clusterPrivileges: { enable: [], run: [] },
      },
    });
    const { esql } = setup();

    expect(await screen.findByText('Insufficient privileges')).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByTestId('riskPostureHeadline')).not.toBeInTheDocument()
    );
    expect(esql).not.toHaveBeenCalled();
  });

  it('says the privilege check failed, instead of loading for ever, when it cannot be read', async () => {
    mockUsePrivileges.mockReturnValue({ isLoading: true, isError: true });
    const { esql } = setup();

    expect(
      await screen.findByText("Couldn't check your risk score privileges")
    ).toBeInTheDocument();
    expect(esql).not.toHaveBeenCalled();
  });
});
