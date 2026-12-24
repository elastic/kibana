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
import { getEntityAnalyticsOverviewScopeId } from '../../../common/scope_time_ranges';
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
const mockOpenEntityFlyout = jest.fn();
jest.mock('../../../../flyout_v2/use_flyout_api', () => ({
  useFlyoutApi: () => ({ openEntityFlyout: mockOpenEntityFlyout }),
}));
let mockIsAgentBuilderEnabled = true;
jest.mock('../../../../agent_builder/hooks/use_agent_builder_availability', () => ({
  useAgentBuilderAvailability: () => ({ isAgentBuilderEnabled: mockIsAgentBuilderEnabled }),
}));
const mockOpenChat = jest.fn();
jest.mock('@kbn/charts-theme', () => ({ useElasticChartsTheme: () => ({}) }));
// Elastic Charts draws the marker of an annotation inside a button, and reports its clicks to the
// chart's settings.
let mockOnAnnotationClick: ((click: { lines: Array<{ datum: unknown }> }) => void) | undefined;
jest.mock('@elastic/charts', () => ({
  Chart: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Settings: ({ onAnnotationClick }: { onAnnotationClick?: typeof mockOnAnnotationClick }) => {
    mockOnAnnotationClick = onAnnotationClick;
    return null;
  },
  Tooltip: () => null,
  Axis: () => null,
  // The drawn levels are what matters: a level that is off must not be rendered at all.
  AreaSeries: ({ id }: { id: string }) => <div data-test-subj={`riskPostureArea-${id}`} />,
  // The flag of a spike is the marker the chart draws on the annotation.
  LineAnnotation: ({
    marker,
    dataValues,
  }: {
    marker: React.ReactNode;
    dataValues: Array<{ ariaLabel?: string }>;
  }) => (
    <button
      type="button"
      aria-label={dataValues[0].ariaLabel}
      onClick={() => mockOnAnnotationClick?.({ lines: [{ datum: dataValues[0] }] })}
    >
      {marker}
    </button>
  ),
  AnnotationDomainType: { XDomain: 'xDomain' },
  Position: { Left: 'left', Bottom: 'bottom', Top: 'top' },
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

/**
 * History where the oldest point had Critical 1 + High 4 = 5, and every other point the same 3 + 12
 * as the entity store now. The oldest to the second point is a lasting rise, not a spike.
 */
const seriesResponse = (timeRange: TimeRange, spikeAt?: number) => {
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
            Critical: k === oldest ? 1 : 3,
            High: k === oldest ? 4 : k === spikeAt ? 30 : 12,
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

/** Of the entities behind a spike, 3 crossed in; the query returns the two biggest risers. */
const spikeDetailsResponse = () => ({
  rawResponse: {
    columns: [
      { name: 'entity.id', type: 'keyword' },
      { name: 'entity.name', type: 'keyword' },
      { name: 'entity.EngineMetadata.Type', type: 'keyword' },
      { name: 'score_change', type: 'double' },
      { name: 'moved_in', type: 'long' },
    ],
    values: [
      ['host:a', 'host-a', 'host', 40, 3],
      ['user:b', 'user-b', 'user', 25, 3],
    ],
  },
});

interface Setup {
  seriesMissingIndex?: boolean;
  seriesError?: Error;
  timeRange?: TimeRange;
  spikeAt?: number;
  spikeDetailsError?: boolean;
}

const setup = ({
  seriesMissingIndex,
  seriesError,
  timeRange = '24h',
  spikeAt,
  spikeDetailsError,
}: Setup = {}) => {
  const esql = jest.fn(async ({ query }: { query: string }) => {
    if (query.includes('moved_in')) {
      if (spikeDetailsError) throw new Error('The query failed');
      return spikeDetailsResponse();
    }
    if (seriesMissingIndex) throw new Error('Unknown index [risk-score.risk-score-default]');
    if (seriesError) throw seriesError;
    return seriesResponse(timeRange, spikeAt);
  });
  mockUseKibana.mockReturnValue({
    services: {
      data: { search: { search: jest.fn(() => storeResponse()), esql } },
      agentBuilder: { openChat: mockOpenChat },
      docLinks: {
        links: { securitySolution: { entityAnalytics: { riskScorePrerequisites: '' } } },
      },
    },
  });
  render(
    <TestProviders>
      <RiskPostureSection timeRange={timeRange} />
    </TestProviders>
  );
  return { esql };
};

describe('RiskPostureSection', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockNavigatedTo = undefined;
    mockIsAgentBuilderEnabled = true;
    mockUsePrivileges.mockReturnValue({ isLoading: false, hasAllRequiredPrivileges: true });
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

  it('flags a short-lived jump in critical and high entities, whichever levels are shown', async () => {
    setup({ spikeAt: 4 });

    // 15 critical and high entities, then 33, then 15 again. The lasting rise from 5 is not flagged.
    expect(
      await screen.findByRole('button', {
        name: /^Spike: Critical and High entities rose from 15 to 33, /,
      })
    ).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Spike: / })).toHaveLength(1);

    // The flag is about both levels, so it stays when they are switched off.
    fireEvent.click(screen.getByRole('button', { name: 'Moderate' }));
    fireEvent.click(screen.getByRole('button', { name: 'Critical' }));
    fireEvent.click(screen.getByRole('button', { name: 'High' }));
    expect(screen.getByRole('button', { name: /^Spike: / })).toBeInTheDocument();
  });

  it('tells what changed behind a spike, and opens an entity that moved in', async () => {
    setup({ spikeAt: 4 });

    fireEvent.click(await screen.findByRole('button', { name: /^Spike: / }));

    expect(await screen.findByText(/rose from 15 to 33 between/)).toBeInTheDocument();
    expect(screen.getByText('What happened:')).toBeInTheDocument();
    // Two names, the rest counted.
    expect(await screen.findByRole('button', { name: 'host-a' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'user-b' })).toBeInTheDocument();
    expect(screen.getByText(/ and 1 more crossed into high or critical risk\./)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'host-a' }));
    expect(mockOpenEntityFlyout).toHaveBeenCalledWith(
      expect.objectContaining({
        entityId: 'host:a',
        entityName: 'host-a',
        engineType: 'host',
        scopeId: getEntityAnalyticsOverviewScopeId('24h'),
        mode: 'resolved',
      })
    );
  });

  it('keeps the numbers of a spike and says so when the entities behind it cannot be loaded', async () => {
    setup({ spikeAt: 4, spikeDetailsError: true });

    fireEvent.click(await screen.findByRole('button', { name: /^Spike: / }));

    expect(await screen.findByText(/Couldn't load which entities moved/)).toBeInTheDocument();
    expect(screen.getByText(/rose from 15 to 33 between/)).toBeInTheDocument();
  });

  it('opens a new Agent Builder conversation about a spike, ready to send, with its facts', async () => {
    setup({ spikeAt: 4 });

    fireEvent.click(await screen.findByRole('button', { name: /^Spike: / }));
    await screen.findByRole('button', { name: 'host-a' });
    fireEvent.click(screen.getByRole('button', { name: 'Investigate with AI' }));

    expect(mockOpenChat).toHaveBeenCalledWith(
      expect.objectContaining({
        newConversation: true,
        autoSendInitialMessage: false,
        sessionTag: 'security',
        initialMessage: expect.stringMatching(/from 15 to 33[\s\S]*host-a[\s\S]*and 1 more/),
      })
    );
  });

  it('offers no AI investigation to a user who cannot use Agent Builder', async () => {
    mockIsAgentBuilderEnabled = false;
    setup({ spikeAt: 4 });

    fireEvent.click(await screen.findByRole('button', { name: /^Spike: / }));
    await screen.findByRole('button', { name: 'host-a' });

    expect(screen.queryByRole('button', { name: 'Investigate with AI' })).not.toBeInTheDocument();
  });

  it('shows no flag when the counts only change a little', async () => {
    setup();

    await screen.findByTestId('riskPostureArea-High');
    expect(screen.queryByRole('button', { name: /^Spike: / })).not.toBeInTheDocument();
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
