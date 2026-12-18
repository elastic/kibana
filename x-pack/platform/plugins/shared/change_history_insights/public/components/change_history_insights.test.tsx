/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import type {
  InsufficientDataReason,
  MetricComparison,
  MetricComparisonDirection,
  MetricComparisonVerdict,
  ObjectInsightsResponse,
  VersionInsight,
} from '../../common';
import { ChangeHistoryInsightsView } from './change_history_insights';

const HOUR = 60 * 60 * 1000;

const compared = (
  baselineVersionId: string,
  verdict: MetricComparisonVerdict,
  direction: MetricComparisonDirection,
  percentChange: number
): MetricComparison => ({ baselineVersionId, verdict, direction, percentChange });

const insufficient = (
  baselineVersionId: string,
  reason: InsufficientDataReason
): MetricComparison => ({ baselineVersionId, verdict: 'insufficient_data', reason });

const version = (
  overrides: Partial<VersionInsight['window']>,
  metrics: VersionInsight['metrics'],
  rest: Partial<Omit<VersionInsight, 'window' | 'metrics'>> = {}
): VersionInsight => ({
  window: {
    versionId: 'version-id-unknown',
    from: '2026-11-01T00:00:00.000Z',
    to: '2026-11-02T00:00:00.000Z',
    durationMs: 24 * HOUR,
    isCurrent: false,
    state: 'active',
    ...overrides,
  },
  action: 'update',
  actor: { username: 'elastic' },
  metrics,
  ...rest,
});

const insights: ObjectInsightsResponse = {
  providerId: 'alerting-v2-rule',
  objectId: 'rule-1',
  objectTitle: 'CPU usage rule',
  hasMore: false,
  metricDefinitions: [
    { id: 'executions', label: 'Executions', computePerDayRate: true },
    {
      id: 'failures',
      label: 'Failures',
      computePerDayRate: true,
      lowerIsBetter: true,
    },
    {
      id: 'successRate',
      label: 'Success rate',
      format: 'percent',
      lowerIsBetter: false,
    },
  ],
  versions: [
    version(
      { versionId: 'v4', sequence: 4, durationMs: HOUR / 2, isCurrent: true },
      {
        executions: {
          value: 3,
          perDay: null,
          comparison: insufficient('v2', 'window_too_short'),
        },
        failures: {
          value: 15,
          perDay: null,
          comparison: insufficient('v2', 'window_too_short'),
        },
        successRate: {
          value: 0.99,
          perDay: null,
          comparison: compared('v2', 'improved', 'up', 10),
        },
      },
      {
        baselineVersionId: 'v2',
        actor: { username: 'jdoe', fullName: 'Jane Doe' },
        changeSummary: 'Changed threshold',
      }
    ),
    version({ versionId: 'v3', sequence: 3, state: 'deleted' }, {}, { action: 'delete' }),
    version(
      { versionId: 'v2', sequence: 2, durationMs: 48 * HOUR },
      {
        executions: { value: 100, perDay: 50 },
        failures: { value: 0, perDay: 0 },
        successRate: { value: 0.9, perDay: null },
      },
      { baselineVersionId: 'abcdef0123456789' }
    ),
    version(
      { versionId: 'abcdef0123456789' },
      {
        executions: { value: null, perDay: null },
        failures: { value: null, perDay: null },
        successRate: { value: null, perDay: null },
      },
      { action: 'create' }
    ),
  ],
};

const deltaTexts = (container: HTMLElement): string[] =>
  within(container)
    .queryAllByTestId('changeHistoryInsightsDelta')
    .map((badge) => badge.textContent ?? '');

const noteTexts = (container: HTMLElement): string[] =>
  within(container)
    .queryAllByTestId('changeHistoryInsightsComparisonNote')
    .map((note) => note.textContent ?? '');

const tableRows = (): HTMLElement[] =>
  within(screen.getByTestId('changeHistoryInsightsTable')).getAllByRole('row').slice(1);

describe('ChangeHistoryInsightsView', () => {
  describe('with preloaded data', () => {
    it('renders the header and every version without a refresh button', () => {
      render(<ChangeHistoryInsightsView data={insights} />);

      expect(screen.getByRole('heading', { name: 'CPU usage rule' })).toBeInTheDocument();
      expect(screen.getByText('4 versions')).toBeInTheDocument();
      expect(screen.queryByTestId('changeHistoryInsightsRefresh')).not.toBeInTheDocument();

      const [current, deleted, middle, oldest] = tableRows();
      expect(within(current).getByText('v4')).toBeInTheDocument();
      expect(within(current).getByText('Current')).toBeInTheDocument();
      expect(within(current).getByText('Changed threshold')).toBeInTheDocument();
      expect(within(current).getByText(/^Jane Doe on /)).toBeInTheDocument();
      expect(within(current).getByText('30m')).toBeInTheDocument();
      expect(within(deleted).getByText('Deleted')).toBeInTheDocument();
      expect(within(deleted).getByText('delete')).toBeInTheDocument();
      expect(within(middle).getByText('2d')).toBeInTheDocument();
      expect(within(oldest).getByText('abcdef01')).toBeInTheDocument();
      expect(within(oldest).getByText(/^elastic on /)).toBeInTheDocument();
    });

    it('renders missing values as an em dash and zero as 0', () => {
      render(<ChangeHistoryInsightsView data={insights} />);

      const [, , middle, oldest] = tableRows();
      expect(within(middle).getByText('0')).toBeInTheDocument();
      expect(within(middle).getByText('0/day')).toBeInTheDocument();
      expect(within(middle).getByText('50/day')).toBeInTheDocument();
      expect(within(oldest).getAllByText('—')).toHaveLength(3);
      expect(
        within(oldest).queryByTestId('changeHistoryInsightsComparisonBar')
      ).not.toBeInTheDocument();
    });

    it('notes suppressed rates only for rate metrics on short-lived versions with a value', () => {
      render(<ChangeHistoryInsightsView data={insights} />);

      const [current, deleted, middle, oldest] = tableRows();
      expect(within(current).getAllByText('Too short for rate')).toHaveLength(2);
      expect(within(deleted).queryByText('Too short for rate')).not.toBeInTheDocument();
      expect(within(middle).queryByText('Too short for rate')).not.toBeInTheDocument();
      expect(within(oldest).queryByText('Too short for rate')).not.toBeInTheDocument();
    });

    it('renders the server comparison for each version and nothing where there is none', () => {
      render(<ChangeHistoryInsightsView data={insights} />);

      const [current, deleted, middle, oldest] = tableRows();
      expect(deltaTexts(current)).toEqual(['+10% Improved']);
      expect(deltaTexts(deleted)).toEqual([]);
      expect(deltaTexts(middle)).toEqual([]);
      expect(deltaTexts(oldest)).toEqual([]);
    });

    it('leaves a too-short current window to the rate note instead of repeating it', () => {
      render(<ChangeHistoryInsightsView data={insights} />);

      const [current] = tableRows();
      expect(within(current).getAllByText('Too short for rate')).toHaveLength(2);
      expect(noteTexts(current)).toEqual([]);
      expect(noteTexts(screen.getByTestId('changeHistoryInsightsSummary'))).toEqual([]);
    });

    it('renders regressed, low volume, and short baseline verdicts', () => {
      const data: ObjectInsightsResponse = {
        ...insights,
        metricDefinitions: [
          { id: 'failures', label: 'Failures', lowerIsBetter: true },
          { id: 'breaches', label: 'Breaches', lowerIsBetter: true, minSampleCount: 5 },
          { id: 'alerts', label: 'Alerts', computePerDayRate: true, lowerIsBetter: true },
        ],
        versions: [
          version(
            { versionId: 'v2', sequence: 2, durationMs: 24 * HOUR, isCurrent: true },
            {
              failures: {
                value: 30,
                perDay: null,
                comparison: compared('v1', 'regressed', 'up', 50),
              },
              breaches: {
                value: 1,
                perDay: null,
                comparison: insufficient('v1', 'low_sample_count'),
              },
              alerts: {
                value: 12,
                perDay: 12,
                comparison: insufficient('v1', 'window_too_short'),
              },
            },
            { baselineVersionId: 'v1' }
          ),
          version(
            { versionId: 'v1', sequence: 1, durationMs: HOUR / 2 },
            {
              failures: { value: 20, perDay: null },
              breaches: { value: 0, perDay: null },
              alerts: { value: 4, perDay: null },
            }
          ),
        ],
      };
      render(<ChangeHistoryInsightsView data={data} />);
      const insufficientNotes = [
        expect.stringMatching(/^Low volume/),
        expect.stringMatching(/^Baseline too short/),
      ];

      const [current, previous] = tableRows();
      expect(deltaTexts(current)).toEqual(['+50% Regressed']);
      expect(noteTexts(current)).toEqual(insufficientNotes);
      expect(deltaTexts(previous)).toEqual([]);
      expect(noteTexts(previous)).toEqual([]);

      const summary = screen.getByTestId('changeHistoryInsightsSummary');
      expect(within(summary).getByText('v2 compared with v1')).toBeInTheDocument();
      expect(deltaTexts(summary)).toEqual(['+50% Regressed']);
      expect(noteTexts(summary)).toEqual(insufficientNotes);
    });

    it('summarizes the latest version against the previous one', () => {
      render(<ChangeHistoryInsightsView data={insights} />);

      const summary = screen.getByTestId('changeHistoryInsightsSummary');
      expect(within(summary).getByText('v4 compared with v2')).toBeInTheDocument();
      expect(within(summary).getByText('99%')).toBeInTheDocument();
      expect(deltaTexts(summary)).toEqual(['+10% Improved']);
    });

    it('renders no change and neutral changes, and scales bars by the comparable value', () => {
      const data: ObjectInsightsResponse = {
        ...insights,
        metricDefinitions: [
          { id: 'alerts', label: 'Alerts', computePerDayRate: true, lowerIsBetter: true },
          { id: 'avgDuration', label: 'Average duration', format: 'duration_ms' },
        ],
        versions: [
          version(
            { versionId: 'v2', sequence: 2, durationMs: 24 * HOUR, isCurrent: true },
            {
              alerts: {
                value: 10,
                perDay: 10,
                comparison: compared('v1', 'no_change', 'flat', 0),
              },
              avgDuration: {
                value: 200,
                perDay: null,
                comparison: compared('v1', 'changed', 'up', 100),
              },
            },
            { baselineVersionId: 'v1' }
          ),
          version(
            { versionId: 'v1', sequence: 1, durationMs: 48 * HOUR },
            {
              alerts: { value: 20, perDay: 10 },
              avgDuration: { value: 100, perDay: null },
            }
          ),
        ],
      };
      render(<ChangeHistoryInsightsView data={data} />);

      const [current, previous] = tableRows();
      expect(deltaTexts(current)).toEqual(['0%', '+100%']);
      expect(deltaTexts(screen.getByTestId('changeHistoryInsightsSummary'))).toEqual([
        '0%',
        '+100%',
      ]);

      const barFills = (row: HTMLElement): Array<string | null | undefined> =>
        within(row)
          .getAllByTestId('changeHistoryInsightsComparisonBar')
          .map((bar) => bar.firstElementChild?.getAttribute('style'));
      expect(barFills(current)).toEqual(['width: 100%;', 'width: 100%;']);
      expect(barFills(previous)).toEqual(['width: 100%;', 'width: 50%;']);
    });

    describe('with a disabled version', () => {
      const metricDefinitions: ObjectInsightsResponse['metricDefinitions'] = [
        { id: 'breaches', label: 'Breaches', computePerDayRate: true, lowerIsBetter: true },
        { id: 'uniqueAlerts', label: 'Unique alerts', lowerIsBetter: true },
      ];
      const firstActive = version(
        { versionId: 'v1', sequence: 1, durationMs: 96 * HOUR },
        { breaches: { value: 40, perDay: 10 }, uniqueAlerts: { value: 3, perDay: null } }
      );
      const disabled = (overrides: Partial<VersionInsight['window']>) =>
        version(
          { versionId: 'v2', sequence: 2, durationMs: 2 * HOUR, state: 'inactive', ...overrides },
          { breaches: { value: 0, perDay: null }, uniqueAlerts: { value: 0, perDay: null } },
          { changeSummary: 'Disabled' }
        );

      it('compares the re-enabled version with the last active version before the disable', () => {
        render(
          <ChangeHistoryInsightsView
            data={{
              ...insights,
              metricDefinitions,
              versions: [
                version(
                  { versionId: 'v3', sequence: 3, durationMs: 24 * HOUR, isCurrent: true },
                  {
                    breaches: {
                      value: 10,
                      perDay: 10,
                      comparison: compared('v1', 'no_change', 'flat', 0),
                    },
                    uniqueAlerts: {
                      value: 3,
                      perDay: null,
                      comparison: compared('v1', 'no_change', 'flat', 0),
                    },
                  },
                  { baselineVersionId: 'v1' }
                ),
                disabled({}),
                firstActive,
              ],
            }}
          />
        );

        const [reEnabled, inactive, active] = tableRows();
        expect(within(inactive).getByText('Inactive')).toBeInTheDocument();
        expect(within(inactive).getAllByText('0')).toHaveLength(2);
        expect(deltaTexts(inactive)).toEqual([]);
        expect(
          within(inactive).queryByTestId('changeHistoryInsightsComparisonBar')
        ).not.toBeInTheDocument();
        expect(within(inactive).queryByText('Too short for rate')).not.toBeInTheDocument();
        expect(within(reEnabled).queryByText('Inactive')).not.toBeInTheDocument();
        expect(within(active).queryByText('Inactive')).not.toBeInTheDocument();

        expect(deltaTexts(reEnabled)).toEqual(['0%', '0%']);
        const summary = screen.getByTestId('changeHistoryInsightsSummary');
        expect(within(summary).getByText('v3 compared with v1')).toBeInTheDocument();
        expect(deltaTexts(summary)).toEqual(['0%', '0%']);
      });

      it('marks a currently disabled version and summarizes the last active version instead', () => {
        render(
          <ChangeHistoryInsightsView
            data={{
              ...insights,
              metricDefinitions,
              versions: [disabled({ isCurrent: true }), firstActive],
            }}
          />
        );

        const [current] = tableRows();
        expect(within(current).getByText('Current')).toBeInTheDocument();
        expect(within(current).getByText('Inactive')).toBeInTheDocument();
        expect(deltaTexts(current)).toEqual([]);

        const summary = screen.getByTestId('changeHistoryInsightsSummary');
        expect(
          within(summary).getByText('v1, no earlier version to compare with')
        ).toBeInTheDocument();
        expect(deltaTexts(summary)).toEqual([]);
      });
    });

    it('skips rate deltas and bars when the server suppressed the per-day rate', () => {
      render(<ChangeHistoryInsightsView data={insights} />);

      const [current] = tableRows();
      expect(within(current).getByText('3')).toBeInTheDocument();
      expect(within(current).getAllByTestId('changeHistoryInsightsComparisonBar')).toHaveLength(1);
    });

    it('shows an empty prompt when there are no versions', () => {
      render(<ChangeHistoryInsightsView data={{ ...insights, versions: [] }} />);

      expect(screen.getByTestId('changeHistoryInsightsEmpty')).toBeInTheDocument();
      expect(screen.queryByTestId('changeHistoryInsightsTable')).not.toBeInTheDocument();
    });

    it('notes when older versions are not shown', () => {
      const { rerender } = render(<ChangeHistoryInsightsView data={insights} />);
      expect(screen.queryByTestId('changeHistoryInsightsHasMore')).not.toBeInTheDocument();

      rerender(<ChangeHistoryInsightsView data={{ ...insights, hasMore: true }} />);
      expect(screen.getByTestId('changeHistoryInsightsHasMore')).toHaveTextContent(
        'Showing the latest 4 versions.'
      );
    });
  });

  describe('with http', () => {
    const http = httpServiceMock.createStartContract();
    const fetchProps = {
      http,
      providerId: 'alerting-v2-rule',
      objectId: 'rule-1',
      limit: 5,
    };

    beforeEach(() => {
      http.get.mockReset();
    });

    it('shows a loading state, then the fetched insights', async () => {
      http.get.mockResolvedValue(insights);

      render(<ChangeHistoryInsightsView {...fetchProps} />);

      expect(screen.getByTestId('changeHistoryInsightsLoading')).toBeInTheDocument();
      expect(await screen.findByText('CPU usage rule')).toBeInTheDocument();
      expect(http.get).toHaveBeenCalledWith(
        '/internal/change_history_insights/providers/alerting-v2-rule/objects/rule-1',
        expect.objectContaining({ query: { limit: 5 } })
      );
    });

    it('shows the server error and retries on request', async () => {
      http.get.mockRejectedValueOnce(
        Object.assign(new Error('Forbidden'), {
          request: {},
          body: { message: 'Missing privileges for rule-1' },
        })
      );
      http.get.mockResolvedValueOnce(insights);

      render(<ChangeHistoryInsightsView {...fetchProps} />);

      const callout = await screen.findByTestId('changeHistoryInsightsError');
      expect(callout).toHaveTextContent('Missing privileges for rule-1');

      await userEvent.click(screen.getByTestId('changeHistoryInsightsRetry'));

      expect(await screen.findByText('CPU usage rule')).toBeInTheDocument();
      expect(http.get).toHaveBeenCalledTimes(2);
    });

    it('refetches when the refresh button is clicked', async () => {
      http.get.mockResolvedValueOnce(insights);
      http.get.mockResolvedValueOnce({
        ...insights,
        objectTitle: 'Renamed rule',
      });

      render(<ChangeHistoryInsightsView {...fetchProps} />);
      await screen.findByText('CPU usage rule');

      await userEvent.click(screen.getByTestId('changeHistoryInsightsRefresh'));

      expect(await screen.findByText('Renamed rule')).toBeInTheDocument();
    });

    it('cancels the in-flight request on unmount', () => {
      http.get.mockReturnValue(new Promise(() => {}));

      const { unmount } = render(<ChangeHistoryInsightsView {...fetchProps} />);
      unmount();

      expect(http.get).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          signal: expect.objectContaining({ aborted: true }),
        })
      );
    });

    it('cancels the previous request and drops stale data when the object changes', async () => {
      http.get.mockResolvedValueOnce(insights);
      const { rerender } = render(<ChangeHistoryInsightsView {...fetchProps} />);
      await screen.findByText('CPU usage rule');

      http.get.mockReturnValue(new Promise(() => {}));
      rerender(<ChangeHistoryInsightsView {...fetchProps} objectId="rule-2" />);

      await waitFor(() =>
        expect(screen.getByTestId('changeHistoryInsightsLoading')).toBeInTheDocument()
      );
      expect(screen.queryByText('CPU usage rule')).not.toBeInTheDocument();
      expect(http.get).toHaveBeenLastCalledWith(
        '/internal/change_history_insights/providers/alerting-v2-rule/objects/rule-2',
        expect.anything()
      );
    });

    it('notes when no earlier active version is in the current view because more history exists', () => {
      const singleVersion: ObjectInsightsResponse = {
        ...insights,
        versions: [
          {
            ...insights.versions[0],
            baselineVersionId: undefined,
            metrics: {
              executions: { value: 10, perDay: 10 },
              failures: { value: 5, perDay: 5 },
              successRate: { value: 0.9, perDay: null },
            },
          },
        ],
        hasMore: true,
      };

      const { rerender } = render(<ChangeHistoryInsightsView data={singleVersion} />);
      expect(screen.getByTestId('changeHistoryInsightsSummary')).toHaveTextContent(
        'v4, no earlier active version in this view'
      );

      rerender(<ChangeHistoryInsightsView data={{ ...singleVersion, hasMore: false }} />);
      expect(screen.getByTestId('changeHistoryInsightsSummary')).toHaveTextContent(
        'v4, no earlier version to compare with'
      );
    });

    it('ignores a stale resolution from an aborted request', async () => {
      let resolveStale!: (value: ObjectInsightsResponse) => void;
      http.get.mockReturnValueOnce(
        new Promise<ObjectInsightsResponse>((resolve) => {
          resolveStale = resolve;
        })
      );
      http.get.mockResolvedValueOnce({
        ...insights,
        objectId: 'rule-2',
        objectTitle: 'Rule two',
      });

      const { rerender } = render(<ChangeHistoryInsightsView {...fetchProps} />);
      rerender(<ChangeHistoryInsightsView {...fetchProps} objectId="rule-2" />);

      expect(await screen.findByText('Rule two')).toBeInTheDocument();

      await act(async () => {
        resolveStale({ ...insights, objectTitle: 'Stale rule one' });
        await Promise.resolve();
      });

      expect(screen.getByText('Rule two')).toBeInTheDocument();
      expect(screen.queryByText('Stale rule one')).not.toBeInTheDocument();
    });

    it('ignores a stale rejection from an aborted request', async () => {
      let rejectStale!: (error: Error) => void;
      http.get.mockReturnValueOnce(
        new Promise<ObjectInsightsResponse>((_resolve, reject) => {
          rejectStale = reject;
        })
      );
      http.get.mockResolvedValueOnce({
        ...insights,
        objectId: 'rule-2',
        objectTitle: 'Rule two',
      });

      const { rerender } = render(<ChangeHistoryInsightsView {...fetchProps} />);
      rerender(<ChangeHistoryInsightsView {...fetchProps} objectId="rule-2" />);

      expect(await screen.findByText('Rule two')).toBeInTheDocument();

      await act(async () => {
        rejectStale(new Error('Stale failure'));
        await Promise.resolve();
      });

      expect(screen.getByText('Rule two')).toBeInTheDocument();
      expect(screen.queryByTestId('changeHistoryInsightsError')).not.toBeInTheDocument();
    });
  });
});
