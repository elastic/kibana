/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { ALERT_EVENTS_DATA_STREAM } from '@kbn/alerting-v2-constants';
import {
  countSelectedAlerts,
  getCutoffs,
  isAlertSelected,
  selectAlertsPage,
} from './select_alerts';

const ACTIVE_CUTOFF = '2026-01-01T00:00:00.000Z';
const INACTIVE_CUTOFF = '2026-06-01T00:00:00.000Z';
const BEFORE_ACTIVE = Date.parse('2025-12-01T00:00:00.000Z');
const BETWEEN = Date.parse('2026-03-01T00:00:00.000Z');
const AFTER_INACTIVE = Date.parse('2026-07-01T00:00:00.000Z');

const bothCutoffs = { active: ACTIVE_CUTOFF, inactive: INACTIVE_CUTOFF };

const bucket = (alertId: string, status: string, firstSeen: number, lastSeen: number) => ({
  key: { alert_id: alertId },
  first_seen: { value: firstSeen },
  last_seen: { value: lastSeen },
  latest_status: { top: [{ sort: [lastSeen], metrics: { 'alert.status': status } }] },
});

describe('getCutoffs', () => {
  const now = Date.parse('2026-01-11T00:00:00.000Z');

  it('subtracts each threshold in days from now', () => {
    expect(getCutoffs({ activeThresholdDays: 10, inactiveThresholdDays: 1 }, now)).toEqual({
      active: '2026-01-01T00:00:00.000Z',
      inactive: '2026-01-10T00:00:00.000Z',
    });
  });

  it('returns null for a threshold that is not set', () => {
    expect(getCutoffs({ inactiveThresholdDays: 1 }, now)).toEqual({
      active: null,
      inactive: '2026-01-10T00:00:00.000Z',
    });
  });
});

describe('isAlertSelected', () => {
  it.each(['pending', 'active', 'recovering'])(
    'selects %s alerts first seen before the active cutoff',
    (status) => {
      expect(
        isAlertSelected({ status, firstSeen: BEFORE_ACTIVE, lastSeen: AFTER_INACTIVE }, bothCutoffs)
      ).toBe(true);
      expect(
        isAlertSelected({ status, firstSeen: BETWEEN, lastSeen: AFTER_INACTIVE }, bothCutoffs)
      ).toBe(false);
    }
  );

  it('selects inactive alerts last seen before the inactive cutoff', () => {
    expect(
      isAlertSelected(
        { status: 'inactive', firstSeen: BEFORE_ACTIVE, lastSeen: BETWEEN },
        bothCutoffs
      )
    ).toBe(true);
    expect(
      isAlertSelected(
        { status: 'inactive', firstSeen: BEFORE_ACTIVE, lastSeen: AFTER_INACTIVE },
        bothCutoffs
      )
    ).toBe(false);
  });

  it('does not select by a threshold that is not set', () => {
    expect(
      isAlertSelected(
        { status: 'active', firstSeen: BEFORE_ACTIVE, lastSeen: BEFORE_ACTIVE },
        { active: null, inactive: INACTIVE_CUTOFF }
      )
    ).toBe(false);
    expect(
      isAlertSelected(
        { status: 'inactive', firstSeen: BEFORE_ACTIVE, lastSeen: BEFORE_ACTIVE },
        { active: ACTIVE_CUTOFF, inactive: null }
      )
    ).toBe(false);
  });

  it('does not select alerts without a known status', () => {
    expect(
      isAlertSelected(
        { status: undefined, firstSeen: BEFORE_ACTIVE, lastSeen: BEFORE_ACTIVE },
        bothCutoffs
      )
    ).toBe(false);
  });
});

describe('selectAlertsPage', () => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  const { signal } = new AbortController();

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('scopes the query to internal alert events in the space', async () => {
    esClient.search.mockResolvedValueOnce({
      aggregations: { alerts: { buckets: [] } },
    } as never);

    await selectAlertsPage({
      esClient,
      spaceId: 'space-a',
      cutoffs: bothCutoffs,
      cursor: null,
      signal,
    });

    expect(esClient.search).toHaveBeenCalledWith(
      expect.objectContaining({
        index: ALERT_EVENTS_DATA_STREAM,
        ignore_unavailable: true,
        allow_partial_search_results: false,
        query: {
          bool: {
            filter: [
              { term: { space_id: 'space-a' } },
              { term: { type: 'alert' } },
              { term: { source: 'internal' } },
              { exists: { field: 'alert.id' } },
            ],
          },
        },
      }),
      { signal }
    );
  });

  it('resumes after the cursor', async () => {
    esClient.search.mockResolvedValueOnce({
      aggregations: { alerts: { buckets: [] } },
    } as never);

    await selectAlertsPage({
      esClient,
      spaceId: 'space-a',
      cutoffs: bothCutoffs,
      cursor: 'alert-9',
      signal,
    });

    const [request] = esClient.search.mock.calls[0];
    expect(request?.aggs?.alerts.composite?.after).toEqual({ alert_id: 'alert-9' });
  });

  it('returns matching alerts and the last scanned alert as the next cursor', async () => {
    esClient.search.mockResolvedValueOnce({
      aggregations: {
        alerts: {
          buckets: [
            bucket('alert-1', 'active', BEFORE_ACTIVE, AFTER_INACTIVE),
            bucket('alert-2', 'active', BETWEEN, AFTER_INACTIVE),
            bucket('alert-3', 'inactive', BEFORE_ACTIVE, BETWEEN),
          ],
        },
      },
    } as never);

    const page = await selectAlertsPage({
      esClient,
      spaceId: 'space-a',
      cutoffs: bothCutoffs,
      cursor: null,
      signal,
    });

    expect(page).toEqual({ alertIds: ['alert-1', 'alert-3'], nextCursor: 'alert-3' });
  });

  it('returns a null cursor once every alert has been scanned', async () => {
    esClient.search.mockResolvedValueOnce({} as never);

    const page = await selectAlertsPage({
      esClient,
      spaceId: 'space-a',
      cutoffs: bothCutoffs,
      cursor: 'alert-3',
      signal,
    });

    expect(page).toEqual({ alertIds: [], nextCursor: null });
  });
});

describe('countSelectedAlerts', () => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  let client: AbortController;
  let budget: AbortController;

  const count = () =>
    countSelectedAlerts({
      esClient,
      spaceId: 'space-a',
      cutoffs: bothCutoffs,
      signal: client.signal,
      budgetSignal: budget.signal,
    });

  const firstPage = {
    aggregations: {
      alerts: {
        buckets: [
          bucket('alert-1', 'active', BEFORE_ACTIVE, AFTER_INACTIVE),
          bucket('alert-2', 'active', BETWEEN, AFTER_INACTIVE),
        ],
      },
    },
  };

  const searchUntilAborted = () =>
    esClient.search.mockImplementationOnce(
      (_request, options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener('abort', () => reject(new Error('Request aborted')));
        }) as never
    );

  beforeEach(() => {
    jest.clearAllMocks();
    client = new AbortController();
    budget = new AbortController();
  });

  it('counts selected alerts across every page', async () => {
    esClient.search
      .mockResolvedValueOnce({
        aggregations: {
          alerts: {
            buckets: [
              bucket('alert-1', 'active', BEFORE_ACTIVE, AFTER_INACTIVE),
              bucket('alert-2', 'active', BETWEEN, AFTER_INACTIVE),
            ],
          },
        },
      } as never)
      .mockResolvedValueOnce({
        aggregations: {
          alerts: { buckets: [bucket('alert-3', 'inactive', BEFORE_ACTIVE, BETWEEN)] },
        },
      } as never)
      .mockResolvedValueOnce({ aggregations: { alerts: { buckets: [] } } } as never);

    await expect(count()).resolves.toEqual({ count: 2, complete: true });

    expect(esClient.search).toHaveBeenCalledTimes(3);
    expect(esClient.search.mock.calls[1][0]?.aggs?.alerts.composite?.after).toEqual({
      alert_id: 'alert-2',
    });
    expect(esClient.search.mock.calls[2][0]?.aggs?.alerts.composite?.after).toEqual({
      alert_id: 'alert-3',
    });
  });

  it('returns 0 when the space has no alerts', async () => {
    esClient.search.mockResolvedValueOnce({} as never);

    await expect(count()).resolves.toEqual({ count: 0, complete: true });
  });

  it('stops between pages once the budget runs out', async () => {
    esClient.search.mockImplementationOnce(async () => {
      budget.abort();
      return firstPage as never;
    });

    await expect(count()).resolves.toEqual({ count: 1, complete: false });
    expect(esClient.search).toHaveBeenCalledTimes(1);
  });

  it('cancels the in-flight page when the budget runs out and keeps the earlier pages', async () => {
    esClient.search.mockResolvedValueOnce(firstPage as never);
    searchUntilAborted();

    const result = count();
    await new Promise(setImmediate);
    budget.abort();

    await expect(result).resolves.toEqual({ count: 1, complete: false });
  });

  it('rethrows when the client aborts', async () => {
    searchUntilAborted();

    const result = count();
    client.abort();

    await expect(result).rejects.toThrow('Request aborted');
  });

  it('rethrows other errors', async () => {
    esClient.search.mockRejectedValueOnce(new Error('boom'));

    await expect(count()).rejects.toThrow('boom');
  });
});
