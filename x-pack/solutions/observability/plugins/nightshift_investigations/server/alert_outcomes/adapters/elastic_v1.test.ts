/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AlertRef, CheckResult, IdentityProposal } from '../types';
import {
  CHECK_SEARCH_TIMEOUT_MS,
  ELASTIC_V1_ADAPTER_ID,
  ELASTICSEARCH_CONNECTOR_TYPE_ID,
  STALE_AFTER_MS,
  elasticV1AlertsAdapter,
  toCheckResult,
  tokenizeInstanceKey,
  wasActiveAt,
} from './elastic_v1';
import type { AdapterContext, ReportedCheck } from './types';

const POST = '2026-11-24T10:00:00.000Z';
const NOW = Date.parse('2026-11-24T10:30:00.000Z');

const alertDoc = (overrides: Record<string, unknown> = {}) => ({
  _source: {
    'kibana.alert.uuid': 'alert-1',
    'kibana.alert.instance.id': 'host-a',
    'kibana.alert.rule.uuid': 'rule-1',
    'kibana.alert.rule.name': 'High error rate',
    'kibana.alert.rule.rule_type_id': '.es-query',
    'kibana.alert.status': 'active',
    'kibana.alert.start': '2026-11-24T09:58:00.000Z',
    '@timestamp': '2026-11-24T10:25:00.000Z',
    ...overrides,
  },
});

const proposal = (overrides: Partial<IdentityProposal> = {}): IdentityProposal => ({
  source: 'elastic',
  connector_id: 'remote-es',
  identifying_metadata: { alert_id: 'alert-1' },
  ...overrides,
});

const createContext = ({
  hits = [alertDoc()],
  responseExtras = {},
  connector = {
    actionTypeId: ELASTICSEARCH_CONNECTOR_TYPE_ID,
    config: { selectedActions: ['search'] },
  },
  get,
  execute,
}: {
  hits?: unknown[];
  responseExtras?: Record<string, unknown>;
  connector?: Record<string, unknown>;
  get?: jest.Mock;
  execute?: jest.Mock;
} = {}) => {
  const actionsClient = {
    get: get ?? jest.fn().mockResolvedValue({ id: 'remote-es', ...connector }),
    execute:
      execute ??
      jest.fn().mockResolvedValue({ status: 'ok', data: { ...responseExtras, hits: { hits } } }),
  };
  return { context: { actionsClient } as unknown as AdapterContext, actionsClient };
};

describe('elastic v1 alerts adapter', () => {
  describe('resolve', () => {
    it('resolves one alert that was active when the post arrived', async () => {
      const { context, actionsClient } = createContext();
      await expect(
        elasticV1AlertsAdapter.resolve(proposal(), { postReceivedAt: POST }, context)
      ).resolves.toEqual({
        ref: {
          adapter: ELASTIC_V1_ADAPTER_ID,
          connector_id: 'remote-es',
          metadata: {
            alert_uuid: 'alert-1',
            instance_id: 'host-a',
            rule_id: 'rule-1',
            rule_name: 'High error rate',
            rule_type_id: '.es-query',
            alert_start: '2026-11-24T09:58:00.000Z',
          },
        },
      });
      expect(actionsClient.execute).toHaveBeenCalledWith({
        actionId: 'remote-es',
        params: {
          subAction: 'search',
          subActionParams: expect.objectContaining({
            index: '.alerts-*',
            query: { bool: { filter: [{ term: { 'kibana.alert.uuid': 'alert-1' } }] } },
          }),
        },
      });
    });

    it('pushes post-time bounds into Elasticsearch when looking up by rule and instance', async () => {
      const { context, actionsClient } = createContext();
      await expect(
        elasticV1AlertsAdapter.resolve(
          proposal({ identifying_metadata: { rule_id: 'rule-1', instance_key: 'host-a' } }),
          { postReceivedAt: POST },
          context
        )
      ).resolves.toHaveProperty('ref.metadata.alert_uuid', 'alert-1');

      const query = actionsClient.execute.mock.calls[0][0].params.subActionParams.query;
      expect(query).toEqual({
        bool: {
          filter: [
            { term: { 'kibana.alert.rule.uuid': 'rule-1' } },
            { term: { 'kibana.alert.instance.id': 'host-a' } },
            { range: { 'kibana.alert.start': { lte: '2026-11-24T10:02:00.000Z' } } },
            {
              bool: {
                should: [
                  { bool: { must_not: { exists: { field: 'kibana.alert.end' } } } },
                  { range: { 'kibana.alert.end': { gte: '2026-11-24T09:58:00.000Z' } } },
                ],
                minimum_should_match: 1,
              },
            },
          ],
        },
      });
    });

    it('resolves a rule-only post when exactly one alert for that rule was active', async () => {
      const { context, actionsClient } = createContext({
        hits: [alertDoc({ 'kibana.alert.instance.id': 'query matched' })],
      });
      await expect(
        elasticV1AlertsAdapter.resolve(
          proposal({ identifying_metadata: { rule_id: 'rule-1' } }),
          { postReceivedAt: POST },
          context
        )
      ).resolves.toHaveProperty('ref.metadata.alert_uuid', 'alert-1');
      expect(actionsClient.execute).toHaveBeenCalledTimes(1);
    });

    it('marks a rule-only post ambiguous when multiple alerts for that rule were active', async () => {
      const { context } = createContext({
        hits: [
          alertDoc({ 'kibana.alert.uuid': 'alert-1', 'kibana.alert.instance.id': 'aws,us-east-1' }),
          alertDoc({ 'kibana.alert.uuid': 'alert-2', 'kibana.alert.instance.id': 'gcp,us-west1' }),
        ],
      });
      await expect(
        elasticV1AlertsAdapter.resolve(
          proposal({ identifying_metadata: { rule_id: 'rule-1' } }),
          { postReceivedAt: POST },
          context
        )
      ).resolves.toMatchObject({ untrackable: 'ambiguous' });
    });

    it('falls back to normalized token matching when instance formatting differs from ES', async () => {
      const execute = jest
        .fn()
        .mockResolvedValueOnce({ status: 'ok', data: { hits: { hits: [] } } })
        .mockResolvedValueOnce({
          status: 'ok',
          data: {
            hits: {
              hits: [
                alertDoc({
                  'kibana.alert.uuid': 'alert-aws',
                  'kibana.alert.instance.id': 'aws,us-east-1',
                }),
                alertDoc({
                  'kibana.alert.uuid': 'alert-gcp',
                  'kibana.alert.instance.id': 'gcp,asia-southeast1',
                }),
              ],
            },
          },
        });
      const { context } = createContext({ execute });
      await expect(
        elasticV1AlertsAdapter.resolve(
          proposal({
            identifying_metadata: { rule_id: 'rule-1', instance_key: 'aws / us-east-1' },
          }),
          { postReceivedAt: POST },
          context
        )
      ).resolves.toHaveProperty('ref.metadata.alert_uuid', 'alert-aws');
    });

    it('does not match a different instance when a proposed instance_key disagrees', async () => {
      const execute = jest
        .fn()
        .mockResolvedValueOnce({ status: 'ok', data: { hits: { hits: [] } } })
        .mockResolvedValueOnce({
          status: 'ok',
          data: {
            hits: {
              hits: [
                alertDoc({
                  'kibana.alert.uuid': 'alert-gcp',
                  'kibana.alert.instance.id': 'gcp,asia-southeast1',
                }),
              ],
            },
          },
        });
      const { context } = createContext({ execute });
      await expect(
        elasticV1AlertsAdapter.resolve(
          proposal({
            identifying_metadata: { rule_id: 'rule-1', instance_key: 'aws / us-east-1' },
          }),
          { postReceivedAt: POST },
          context
        )
      ).resolves.toEqual({ untrackable: 'not_found' });
    });

    it('reads nested alert documents', async () => {
      const { context } = createContext({
        hits: [
          {
            _source: {
              kibana: {
                alert: {
                  uuid: 'alert-1',
                  status: 'active',
                  start: '2026-11-24T09:58:00.000Z',
                },
              },
            },
          },
        ],
      });
      await expect(
        elasticV1AlertsAdapter.resolve(proposal(), { postReceivedAt: POST }, context)
      ).resolves.toEqual({
        ref: {
          adapter: ELASTIC_V1_ADAPTER_ID,
          connector_id: 'remote-es',
          metadata: {
            alert_uuid: 'alert-1',
            alert_start: '2026-11-24T09:58:00.000Z',
          },
        },
      });
    });

    it.each([
      ['a local alert', proposal({ connector_id: 'local' }), 'no_readable_connector'],
      ['no connector', proposal({ connector_id: null }), 'no_readable_connector'],
      ['no identity', proposal({ identifying_metadata: {} }), 'insufficient_identity'],
    ])('does not search for %s', async (_, input, reason) => {
      const { context, actionsClient } = createContext();
      await expect(
        elasticV1AlertsAdapter.resolve(input, { postReceivedAt: POST }, context)
      ).resolves.toMatchObject({ untrackable: reason });
      expect(actionsClient.execute).not.toHaveBeenCalled();
    });

    it.each([
      ['another connector type', { actionTypeId: '.slack', config: {} }],
      [
        'a connector with search turned off',
        { actionTypeId: ELASTICSEARCH_CONNECTOR_TYPE_ID, config: { selectedActions: ['esql'] } },
      ],
    ])('needs a readable connector, not %s', async (_, connector) => {
      const { context } = createContext({ connector });
      await expect(
        elasticV1AlertsAdapter.resolve(proposal(), { postReceivedAt: POST }, context)
      ).resolves.toMatchObject({ untrackable: 'no_readable_connector' });
    });

    it.each([
      ['an authentication error', 'Elasticsearch authentication failed'],
      [
        'a privilege error',
        'security_exception: action [indices:data/read/search] is unauthorized',
      ],
    ])('maps %s to permanent access_denied', async (_, serviceMessage) => {
      const { context } = createContext({
        execute: jest
          .fn()
          .mockResolvedValue({ status: 'error', message: 'failed', serviceMessage }),
      });
      await expect(
        elasticV1AlertsAdapter.resolve(proposal(), { postReceivedAt: POST }, context)
      ).resolves.toEqual({ untrackable: 'access_denied', detail: serviceMessage });
    });

    it('treats transient search errors as retryable instead of permanent untrackable', async () => {
      const { context } = createContext({
        execute: jest.fn().mockResolvedValue({
          status: 'error',
          message: 'failed',
          serviceMessage: 'connect ECONNREFUSED',
        }),
      });
      await expect(
        elasticV1AlertsAdapter.resolve(proposal(), { postReceivedAt: POST }, context)
      ).resolves.toEqual({ transient_error: 'connect ECONNREFUSED' });
    });

    it.each([
      ['a timed-out search', { timed_out: true }],
      ['failed shards', { _shards: { total: 4, successful: 3, failed: 1 } }],
    ])('rejects partial ES results (%s) as transient errors', async (_, responseExtras) => {
      const { context } = createContext({ responseExtras });
      await expect(
        elasticV1AlertsAdapter.resolve(proposal(), { postReceivedAt: POST }, context)
      ).resolves.toHaveProperty('transient_error');
    });

    it('falls back to rule_id + instance_key when alert_id matches no documents', async () => {
      const execute = jest
        .fn()
        .mockResolvedValueOnce({ status: 'ok', data: { hits: { hits: [] } } })
        .mockResolvedValueOnce({ status: 'ok', data: { hits: { hits: [alertDoc()] } } });
      const { context } = createContext({ execute });
      await expect(
        elasticV1AlertsAdapter.resolve(
          proposal({
            identifying_metadata: {
              alert_id: 'not-a-kibana-uuid',
              rule_id: 'rule-1',
              instance_key: 'host-a',
            },
          }),
          { postReceivedAt: POST },
          context
        )
      ).resolves.toHaveProperty('ref.metadata.alert_uuid', 'alert-1');
    });

    it('reports an alert it cannot find', async () => {
      const { context } = createContext({ hits: [] });
      await expect(
        elasticV1AlertsAdapter.resolve(proposal(), { postReceivedAt: POST }, context)
      ).resolves.toEqual({ untrackable: 'not_found' });
    });

    it('rejects an alert that was not active when the post arrived', async () => {
      const { context } = createContext({
        hits: [alertDoc({ 'kibana.alert.start': '2026-11-24T11:00:00.000Z' })],
      });
      await expect(
        elasticV1AlertsAdapter.resolve(proposal(), { postReceivedAt: POST }, context)
      ).resolves.toEqual({ untrackable: 'inconsistent_timing' });
    });

    it('accepts several documents of the same alert', async () => {
      const { context } = createContext({ hits: [alertDoc(), alertDoc()] });
      await expect(
        elasticV1AlertsAdapter.resolve(proposal(), { postReceivedAt: POST }, context)
      ).resolves.toHaveProperty('ref.metadata.alert_uuid', 'alert-1');
    });
  });

  describe('tokenizeInstanceKey', () => {
    it('normalizes delimiters between Slack formatting and ES instance ids', () => {
      expect(tokenizeInstanceKey('aws / us-east-1')).toEqual(['aws', 'us-east-1']);
      expect(tokenizeInstanceKey('aws,us-east-1')).toEqual(['aws', 'us-east-1']);
    });
  });

  describe('wasActiveAt', () => {
    it.each([
      ['started before and still active', { start: '2026-11-24T09:00:00.000Z' }, true],
      ['started within clock tolerance after', { start: '2026-11-24T10:01:30.000Z' }, true],
      ['started well after', { start: '2026-11-24T10:05:00.000Z' }, false],
      [
        'ended before',
        { start: '2026-11-24T09:00:00.000Z', end: '2026-11-24T09:30:00.000Z' },
        false,
      ],
      [
        'ended just before, within tolerance',
        { start: '2026-11-24T09:00:00.000Z', end: '2026-11-24T09:59:00.000Z' },
        true,
      ],
      ['without a start', {}, false],
    ])('an alert that %s', (_, doc, expected) => {
      expect(wasActiveAt(doc, POST)).toBe(expected);
    });
  });

  describe('toCheckResult', () => {
    it('reports a recovery with the time the source recorded', () => {
      expect(
        toCheckResult(
          {
            status: 'recovered',
            end: '2026-11-24T10:20:00.000Z',
            timestamp: '2026-11-24T10:21:00.000Z',
          },
          NOW
        )
      ).toEqual({
        status: 'recovered',
        recovered_at: '2026-11-24T10:20:00.000Z',
        updated_at: '2026-11-24T10:21:00.000Z',
      });
    });

    it('stops tracking an alert the source stopped tracking', () => {
      expect(toCheckResult({ status: 'untracked' }, NOW)).toEqual({
        status: 'unknown',
        stop: 'untracked_by_source',
      });
    });

    it('reports an active alert nobody updated for a day as stale', () => {
      const timestamp = new Date(NOW - STALE_AFTER_MS - 1).toISOString();
      expect(toCheckResult({ status: 'active', timestamp }, NOW)).toEqual({
        status: 'stale',
        updated_at: timestamp,
      });
    });

    it('reports an active alert as firing, and a missing one as unknown', () => {
      expect(
        toCheckResult({ status: 'active', timestamp: '2026-11-24T10:25:00.000Z' }, NOW)
      ).toEqual({ status: 'firing', updated_at: '2026-11-24T10:25:00.000Z' });
      expect(toCheckResult(undefined, NOW)).toEqual({ status: 'unknown' });
    });

    it.each([
      ['unreadable', undefined],
      ['unrecognized', 'delayed'],
    ])('never reports an alert with an %s status as firing', (_, status) => {
      expect(toCheckResult({ status, timestamp: '2026-11-24T10:25:00.000Z' }, NOW)).toEqual({
        status: 'unknown',
        updated_at: '2026-11-24T10:25:00.000Z',
      });
    });
  });

  describe('check', () => {
    const ref = (uuid: string, connectorId = 'remote-es') => ({
      adapter: ELASTIC_V1_ADAPTER_ID,
      connector_id: connectorId,
      metadata: { alert_uuid: uuid },
    });
    const checkAll = async (refs: AlertRef[], context: AdapterContext) => {
      const results: CheckResult[] = [];
      await elasticV1AlertsAdapter.check(refs, context, NOW, async (reported) => {
        for (const { index, result } of reported) results[index] = result;
      });
      return results;
    };

    it('checks the alerts of a connector in one search and uses the latest document of each', async () => {
      const { context, actionsClient } = createContext({
        hits: [
          alertDoc({
            'kibana.alert.status': 'recovered',
            'kibana.alert.end': '2026-11-24T10:20:00.000Z',
          }),
          alertDoc(),
          alertDoc({ 'kibana.alert.uuid': 'alert-2' }),
        ],
      });
      const results = await checkAll([ref('alert-1'), ref('alert-2'), ref('alert-3')], context);
      expect(actionsClient.execute).toHaveBeenCalledTimes(1);
      expect(actionsClient.execute.mock.calls[0][0].params.subActionParams.query).toEqual({
        bool: { filter: [{ terms: { 'kibana.alert.uuid': ['alert-1', 'alert-2', 'alert-3'] } }] },
      });
      expect(results).toEqual([
        expect.objectContaining({ status: 'recovered' }),
        expect.objectContaining({ status: 'firing' }),
        { status: 'unknown' },
      ]);
    });

    it('searches each connector separately and isolates their errors', async () => {
      const execute = jest.fn(async ({ actionId }: { actionId: string }) =>
        actionId === 'broken'
          ? { status: 'error', message: 'access denied' }
          : { status: 'ok', data: { hits: { hits: [alertDoc()] } } }
      );
      const { context } = createContext({ execute });
      const results = await checkAll([ref('alert-1'), ref('alert-9', 'broken')], context);
      expect(execute).toHaveBeenCalledTimes(2);
      expect(results).toEqual([
        expect.objectContaining({ status: 'firing' }),
        { status: 'error', kind: 'access_denied', message: 'access denied' },
      ]);
    });

    it('keeps the results of one alert tracked through two connectors apart', async () => {
      const execute = jest.fn(async ({ actionId }: { actionId: string }) =>
        actionId === 'broken'
          ? { status: 'error', message: 'connect ECONNREFUSED' }
          : {
              status: 'ok',
              data: { hits: { hits: [alertDoc({ 'kibana.alert.status': 'recovered' })] } },
            }
      );
      const { context } = createContext({ execute });
      const results = await checkAll([ref('alert-1'), ref('alert-1', 'broken')], context);
      expect(results).toEqual([
        expect.objectContaining({ status: 'recovered' }),
        { status: 'error', kind: 'transient', message: 'connect ECONNREFUSED' },
      ]);
    });

    it.each<[string, Parameters<typeof createContext>[0]]>([
      [
        'its search action turned off',
        {
          connector: {
            actionTypeId: ELASTICSEARCH_CONNECTOR_TYPE_ID,
            config: { selectedActions: ['_test'] },
          },
        },
      ],
      [
        'been deleted',
        {
          get: jest.fn().mockRejectedValue(new Error('Saved object [action/remote-es] not found')),
        },
      ],
    ])(
      'counts a connector that has %s as an access failure without searching',
      async (_, options) => {
        const { context, actionsClient } = createContext(options);
        const [result] = await checkAll([ref('alert-1')], context);
        expect(result).toMatchObject({ status: 'error', kind: 'access_denied' });
        expect(actionsClient.execute).not.toHaveBeenCalled();
      }
    );

    it('keeps a connector that cannot be read for now as a transient error', async () => {
      const { context, actionsClient } = createContext({
        get: jest.fn().mockRejectedValue(new Error('connect ECONNREFUSED')),
      });
      const [result] = await checkAll([ref('alert-1')], context);
      expect(result).toEqual({
        status: 'error',
        kind: 'transient',
        message: 'connect ECONNREFUSED',
      });
      expect(actionsClient.execute).not.toHaveBeenCalled();
    });

    it('reports partial results as a transient error', async () => {
      const { context } = createContext({ responseExtras: { _shards: { failed: 1 } } });
      const [result] = await checkAll([ref('alert-1')], context);
      expect(result).toMatchObject({ status: 'error', kind: 'transient' });
    });

    it('reports each connector as it answers, and one that stops answering as a transient error', async () => {
      jest.useFakeTimers();
      try {
        const execute = jest.fn(({ actionId }: { actionId: string }) =>
          actionId === 'unresponsive'
            ? new Promise(() => {})
            : Promise.resolve({ status: 'ok', data: { hits: { hits: [alertDoc()] } } })
        );
        const { context } = createContext({ execute });
        const reports: ReportedCheck[][] = [];
        const done = elasticV1AlertsAdapter.check(
          [ref('alert-9', 'unresponsive'), ref('alert-1')],
          context,
          NOW,
          async (reported) => {
            reports.push(reported);
          }
        );
        await jest.advanceTimersByTimeAsync(0);
        expect(reports).toEqual([
          [{ index: 1, result: expect.objectContaining({ status: 'firing' }) }],
        ]);

        await jest.advanceTimersByTimeAsync(CHECK_SEARCH_TIMEOUT_MS);
        await done;
        expect(reports[1]).toEqual([
          {
            index: 0,
            result: {
              status: 'error',
              kind: 'transient',
              message: `The search did not respond within ${CHECK_SEARCH_TIMEOUT_MS / 1000}s`,
            },
          },
        ]);
      } finally {
        jest.useRealTimers();
      }
    });

    it('reports refs it cannot check as unknown', async () => {
      const { context, actionsClient } = createContext();
      const results = await checkAll(
        [{ adapter: ELASTIC_V1_ADAPTER_ID, connector_id: 'remote-es', metadata: {} }],
        context
      );
      expect(results).toEqual([{ status: 'unknown' }]);
      expect(actionsClient.execute).not.toHaveBeenCalled();
    });

    it('chunks large batches', async () => {
      const { context, actionsClient } = createContext({ hits: [] });
      await checkAll(
        Array.from({ length: 250 }, (_, i) => ref(`alert-${i}`)),
        context
      );
      expect(actionsClient.execute).toHaveBeenCalledTimes(3);
    });
  });
});
