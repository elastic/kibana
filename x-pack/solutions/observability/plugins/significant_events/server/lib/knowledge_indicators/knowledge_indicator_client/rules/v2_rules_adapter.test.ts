/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { Parser } from '@elastic/esql';
import { ALERTING_ERROR_CODES } from '@kbn/alerting-v2-plugin/server';
import { MAX_BULK_ITEMS } from '@kbn/alerting-v2-schemas';
import { PROJECT_ROUTING_ALL } from '@kbn/cps-server-utils';
import { RulesAdapterV2, type RulesAdapterV2Params } from './v2_rules_adapter';
import {
  BulkCreateRulesError,
  LEGACY_RULE_STREAM_TAG_PREFIX,
  NIGHTSHIFT_RULE_SOURCE_TAG_PREFIX,
  type SignificantEventsRuleDefinition,
} from './rules_management_client';
import {
  METRIC_SERIES_EVERY,
  METRIC_SERIES_LIMIT,
  METRIC_SERIES_LOOKBACK,
  METRIC_SERIES_RULE_TAG,
} from '../../../significant_events/rules/metric_series_contract';

function makeRulesClientMock() {
  return {
    createRule: jest.fn(),
    bulkCreateRules: jest.fn(),
    updateRule: jest.fn(),
    bulkDeleteRules: jest.fn(),
    bulkEnableRules: jest.fn().mockResolvedValue({ errors: [] }),
    bulkDisableRules: jest.fn().mockResolvedValue({ errors: [] }),
    ruleExists: jest.fn(),
    findRules: jest.fn().mockResolvedValue({ items: [], total: 0, page: 1, perPage: 500 }),
    getTags: jest.fn().mockResolvedValue([]),
  };
}

function makeAdapter(
  mock: ReturnType<typeof makeRulesClientMock>,
  { cpsEnabled }: Pick<RulesAdapterV2Params, 'cpsEnabled'> = { cpsEnabled: false }
) {
  return new RulesAdapterV2({ rulesClient: mock, cpsEnabled });
}

function lastCreateCall(mock: ReturnType<typeof makeRulesClientMock>) {
  const call = mock.createRule.mock.calls[mock.createRule.mock.calls.length - 1][0];
  return call;
}

function lastUpdateCall(mock: ReturnType<typeof makeRulesClientMock>) {
  const call = mock.updateRule.mock.calls[mock.updateRule.mock.calls.length - 1][0];
  return call;
}

const createDefinition: SignificantEventsRuleDefinition = {
  name: 'High error rate (match count)',
  sourceId: 'my-stream',
  timestampField: '@timestamp',
  esqlQuery: 'FROM logs-* | WHERE level == "error"',
  schedule: { interval: METRIC_SERIES_EVERY },
};

const updateDefinition: SignificantEventsRuleDefinition = {
  name: 'Updated title (match count)',
  sourceId: 'my-stream',
  timestampField: '@timestamp',
  esqlQuery: 'FROM logs-* | WHERE level == "error"',
  schedule: { interval: METRIC_SERIES_EVERY },
};

function expectMetricSeriesBreach(query: string) {
  expect(query).toContain('STATS metric_value = COUNT(*)');
  expect(query).toContain('KEEP bucket, metric_value');
  expect(query).toContain('SORT bucket DESC');
  expect(query).toContain(`LIMIT ${METRIC_SERIES_LIMIT}`);
  expect(query).not.toContain('LIMIT 1000');
  expect(query).not.toContain('TO_LONG');
  expect(query).not.toContain('DATE_FORMAT');
}

describe('RulesAdapterV2', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('findRuleEnabledStates', () => {
    it('finds states by id in pages of at most 500', async () => {
      const mock = makeRulesClientMock();
      mock.findRules.mockImplementation(async ({ filter }: { filter: string }) => ({
        items: [...filter.matchAll(/id: "([^"]+)"/g)].map(([, id]) => ({
          id,
          enabled: id !== 'rule-0',
        })),
      }));
      const ids = Array.from({ length: 501 }, (_, index) => `rule-${index}`);
      const result = await makeAdapter(mock).findRuleEnabledStates(ids);

      expect(mock.findRules).toHaveBeenCalledTimes(2);
      expect(mock.findRules.mock.calls[0][0]).toMatchObject({ perPage: 500 });
      expect(mock.findRules.mock.calls[1][0]).toMatchObject({
        filter: 'id: "rule-500"',
        perPage: 1,
      });
      expect(result.size).toBe(501);
      expect(result.get('rule-0')).toBe(false);
      expect(result.get('rule-500')).toBe(true);
    });

    it('skips the lookup for an empty set', async () => {
      const mock = makeRulesClientMock();
      expect(await makeAdapter(mock).findRuleEnabledStates([])).toEqual(new Map());
      expect(mock.findRules).not.toHaveBeenCalled();
    });
  });

  describe('v2 body mapping', () => {
    it('maps createRule body to metric-series signal shape', async () => {
      const mock = makeRulesClientMock();
      mock.createRule.mockResolvedValue({} as never);
      const adapter = makeAdapter(mock);
      await adapter.createRule('rule-1', createDefinition);

      const data = lastCreateCall(mock).data as {
        id: string;
        kind: string;
        metadata: { name: string; tags: string[] };
        time_field: string;
        schedule: { every: string; lookback: string };
        grouping: { fields: string[] };
        query: { base: string };
      };

      expect(data.kind).toBe('signal');
      expect(data.metadata).toEqual({
        name: 'High error rate (match count)',
        tags: ['nightshift:source:my-stream', METRIC_SERIES_RULE_TAG],
      });
      expect(data.time_field).toBe('@timestamp');
      expect(data.schedule).toEqual({
        every: METRIC_SERIES_EVERY,
        lookback: METRIC_SERIES_LOOKBACK,
      });
      expect(data.grouping).toEqual({ fields: ['bucket'] });
      expectMetricSeriesBreach(data.query.base);
      expect(data.id).toBe('rule-1');
    });

    it('keeps the source id in the ownership tag, including dots', async () => {
      const mock = makeRulesClientMock();
      mock.createRule.mockResolvedValue({} as never);
      const adapter = makeAdapter(mock);

      await adapter.createRule('rule-1', { ...createDefinition, sourceId: 'logs.nginx' });

      const data = lastCreateCall(mock).data as { metadata: { tags: string[] } };
      expect(data.metadata.tags).toEqual(['nightshift:source:logs.nginx', METRIC_SERIES_RULE_TAG]);
    });

    it('rejects STATS queries until rule-on-rule provisioning', async () => {
      const mock = makeRulesClientMock();
      const adapter = makeAdapter(mock);
      const statsQuery =
        'FROM logs-* | STATS count = COUNT(*) BY bucket = BUCKET(@timestamp, 5 minutes) | WHERE count > 0';

      await expect(
        adapter.createRule('rule-stats', {
          ...createDefinition,
          esqlQuery: statsQuery,
        })
      ).rejects.toThrow(/filter-only/);

      expect(mock.createRule).not.toHaveBeenCalled();
    });

    it('maps updateRule body to metric-series partial shape (no kind)', async () => {
      const mock = makeRulesClientMock();
      mock.updateRule.mockResolvedValue({} as never);
      const adapter = makeAdapter(mock);
      await adapter.updateRule('rule-1', updateDefinition);

      const data = lastUpdateCall(mock).data as {
        metadata: { name: string; tags: string[] };
        schedule: { every: string; lookback: string };
        grouping: { fields: string[] };
        query: { base: string };
      };

      expect(data.metadata.name).toBe('Updated title (match count)');
      expect(data.metadata.tags).toEqual(['nightshift:source:my-stream', METRIC_SERIES_RULE_TAG]);
      expect(data.schedule).toEqual({
        every: METRIC_SERIES_EVERY,
        lookback: METRIC_SERIES_LOOKBACK,
      });
      expect(data.grouping).toEqual({ fields: ['bucket'] });
      expectMetricSeriesBreach(data.query.base);
    });

    it('forwards timestampField as time_field and into the compiled BUCKET', async () => {
      const mock = makeRulesClientMock();
      mock.updateRule.mockResolvedValue({} as never);
      const adapter = makeAdapter(mock);
      await adapter.updateRule('rule-1', {
        ...updateDefinition,
        timestampField: 'event.ingested',
      });

      const data = lastUpdateCall(mock).data as {
        time_field: string;
        query: { base: string };
      };
      expect(data.time_field).toBe('event.ingested');
      expect(data.query.base).toContain('BUCKET(event.ingested, 1 minute)');
    });
  });

  describe('CPS project routing', () => {
    const SET_DIRECTIVE = `SET project_routing="${PROJECT_ROUTING_ALL}";`;

    it('omits the project routing directive when CPS is disabled', async () => {
      const mock = makeRulesClientMock();
      mock.createRule.mockResolvedValue({} as never);
      const adapter = makeAdapter(mock, { cpsEnabled: false });
      await adapter.createRule('rule-1', createDefinition);

      expect(lastCreateCall(mock).data.query.base).not.toContain('SET project_routing');
    });

    it('scopes the create breach query across all projects when CPS is enabled', async () => {
      const mock = makeRulesClientMock();
      mock.createRule.mockResolvedValue({} as never);
      const adapter = makeAdapter(mock, { cpsEnabled: true });
      await adapter.createRule('rule-1', createDefinition);

      const query = lastCreateCall(mock).data.query.base;
      expect(query.startsWith(SET_DIRECTIVE)).toBe(true);
      expectMetricSeriesBreach(query);
    });

    it('scopes the update breach query across all projects when CPS is enabled', async () => {
      const mock = makeRulesClientMock();
      mock.updateRule.mockResolvedValue({} as never);
      const adapter = makeAdapter(mock, { cpsEnabled: true });
      await adapter.updateRule('rule-1', updateDefinition);

      const query = lastUpdateCall(mock).data.query.base;
      expect(query.startsWith(SET_DIRECTIVE)).toBe(true);
      expectMetricSeriesBreach(query);
    });

    it('emits a query Alerting v2 rule validation accepts', async () => {
      const mock = makeRulesClientMock();
      mock.createRule.mockResolvedValue({} as never);
      const adapter = makeAdapter(mock, { cpsEnabled: true });
      await adapter.createRule('rule-1', createDefinition);

      expect(Parser.parseErrors(lastCreateCall(mock).data.query.base)).toEqual([]);
    });
  });

  describe('createRule', () => {
    it('falls back to updateRule on 409 conflict', async () => {
      const mock = makeRulesClientMock();
      mock.createRule.mockRejectedValueOnce(Boom.conflict('exists'));
      mock.updateRule.mockResolvedValue({} as never);
      const adapter = makeAdapter(mock);

      await adapter.createRule('rule-1', createDefinition);

      expect(mock.createRule).toHaveBeenCalledTimes(1);
      expect(mock.updateRule).toHaveBeenCalledTimes(1);
    });

    it('rethrows non-409 create errors', async () => {
      const mock = makeRulesClientMock();
      mock.createRule.mockRejectedValueOnce(Boom.badRequest('invalid'));
      const adapter = makeAdapter(mock);

      await expect(adapter.createRule('rule-1', createDefinition)).rejects.toMatchObject({
        output: { statusCode: 400 },
      });
    });
  });

  describe('bulkCreateRules', () => {
    it('creates enabled rules in one v2 request and returns createdIds', async () => {
      const mock = makeRulesClientMock();
      mock.bulkCreateRules.mockResolvedValue({ items: [{ id: 'rule-1' }], errors: [] } as never);
      const adapter = makeAdapter(mock);

      const result = await adapter.bulkCreateRules([
        { id: 'rule-1', definition: createDefinition },
      ]);

      expect(result).toEqual({ createdIds: ['rule-1'] });
      expect(mock.bulkCreateRules).toHaveBeenCalledWith({
        items: [
          expect.objectContaining({
            id: 'rule-1',
            enabled: true,
            kind: 'signal',
            metadata: {
              name: createDefinition.name,
              tags: ['nightshift:source:my-stream', METRIC_SERIES_RULE_TAG],
            },
          }),
        ],
      });
    });

    it('updates conflicts with the matching definitions, limits fallback concurrency, and excludes them from createdIds', async () => {
      const mock = makeRulesClientMock();
      const rules = Array.from({ length: 11 }, (_, index) => ({
        id: `rule-${index}`,
        definition: { ...createDefinition, name: `Rule ${index}` },
      }));
      mock.bulkCreateRules.mockResolvedValue({
        items: [],
        errors: rules.map(({ id }) => ({
          id,
          error: {
            code: ALERTING_ERROR_CODES.RULE_ALREADY_EXISTS,
            message: 'already exists',
          },
        })),
      } as never);
      let activeUpdates = 0;
      let maxActiveUpdates = 0;
      mock.updateRule.mockImplementation(async () => {
        activeUpdates += 1;
        maxActiveUpdates = Math.max(maxActiveUpdates, activeUpdates);
        await Promise.resolve();
        activeUpdates -= 1;
        return {} as never;
      });
      const adapter = makeAdapter(mock);

      const result = await adapter.bulkCreateRules(rules);

      expect(result).toEqual({ createdIds: [] });
      expect(mock.updateRule).toHaveBeenCalledTimes(11);
      expect(maxActiveUpdates).toBe(10);
      expect(mock.updateRule).toHaveBeenCalledWith({
        id: 'rule-10',
        data: expect.objectContaining({
          metadata: expect.objectContaining({ name: 'Rule 10' }),
        }),
      });
    });

    it('skips conflict updates and throws when fatal errors are present', async () => {
      const mock = makeRulesClientMock();
      mock.bulkCreateRules.mockResolvedValue({
        items: [{ id: 'rule-created' }],
        errors: [
          {
            id: 'rule-conflict',
            error: {
              code: ALERTING_ERROR_CODES.RULE_ALREADY_EXISTS,
              message: 'already exists',
            },
          },
          {
            id: 'rule-failed',
            error: {
              code: ALERTING_ERROR_CODES.INTERNAL_SERVER_ERROR,
              message: 'storage unavailable',
            },
          },
        ],
      } as never);
      const adapter = makeAdapter(mock);

      const thrown = await adapter
        .bulkCreateRules([
          { id: 'rule-created', definition: createDefinition },
          { id: 'rule-conflict', definition: createDefinition },
          { id: 'rule-failed', definition: updateDefinition },
        ])
        .catch((error) => error);

      expect(thrown).toBeInstanceOf(BulkCreateRulesError);
      expect(thrown).toMatchObject({
        createdIds: ['rule-created'],
        conflictIds: ['rule-conflict'],
        failedIds: ['rule-failed'],
      });
      expect(thrown.cause).toHaveProperty(
        'message',
        expect.stringContaining('rule-failed [INTERNAL_SERVER_ERROR]: storage unavailable')
      );
      expect(mock.updateRule).not.toHaveBeenCalled();
    });

    it('preserves created and conflict ids when a conflict update fails', async () => {
      const mock = makeRulesClientMock();
      const updateError = Boom.serverUnavailable('update failed');
      mock.bulkCreateRules.mockResolvedValue({
        items: [{ id: 'rule-created' }],
        errors: [
          {
            id: 'rule-1',
            error: {
              code: ALERTING_ERROR_CODES.RULE_ALREADY_EXISTS,
              message: 'already exists',
            },
          },
        ],
      } as never);
      mock.updateRule.mockRejectedValue(updateError);
      const adapter = makeAdapter(mock);

      const thrown = await adapter
        .bulkCreateRules([
          { id: 'rule-created', definition: createDefinition },
          { id: 'rule-1', definition: createDefinition },
        ])
        .catch((error) => error);

      expect(thrown).toBeInstanceOf(BulkCreateRulesError);
      expect(thrown).toMatchObject({
        cause: updateError,
        createdIds: ['rule-created'],
        conflictIds: ['rule-1'],
        failedIds: ['rule-1'],
      });
    });

    it('does not recreate a conflicted rule deleted before its update', async () => {
      const mock = makeRulesClientMock();
      const updateError = Boom.notFound('deleted after conflict');
      mock.bulkCreateRules.mockResolvedValue({
        items: [{ id: 'rule-created' }],
        errors: [
          {
            id: 'rule-conflict',
            error: {
              code: ALERTING_ERROR_CODES.RULE_ALREADY_EXISTS,
              message: 'already exists',
            },
          },
        ],
      } as never);
      mock.updateRule.mockRejectedValue(updateError);
      const adapter = makeAdapter(mock);

      const thrown = await adapter
        .bulkCreateRules([
          { id: 'rule-created', definition: createDefinition },
          { id: 'rule-conflict', definition: createDefinition },
        ])
        .catch((error) => error);

      expect(thrown).toBeInstanceOf(BulkCreateRulesError);
      expect(thrown).toMatchObject({
        cause: updateError,
        createdIds: ['rule-created'],
        conflictIds: ['rule-conflict'],
        failedIds: ['rule-conflict'],
      });
      expect(mock.createRule).not.toHaveBeenCalled();
    });

    it('updates all known-existing rules after the bulk schedule preflight rejects them', async () => {
      const mock = makeRulesClientMock();
      const rules = Array.from({ length: 51 }, (_, index) => ({
        id: `rule-${index}`,
        definition: createDefinition,
      }));
      const requestError = Boom.badRequest('schedule limit exceeded', {
        code: ALERTING_ERROR_CODES.MAX_SCHEDULES_PER_MINUTE_EXCEEDED,
      });
      mock.bulkCreateRules.mockRejectedValueOnce(requestError);
      mock.ruleExists.mockResolvedValue(true);
      mock.updateRule.mockResolvedValue({} as never);
      const adapter = makeAdapter(mock);

      await expect(adapter.bulkCreateRules(rules)).resolves.toEqual({ createdIds: [] });

      expect(mock.bulkCreateRules).toHaveBeenCalledTimes(1);
      expect(mock.ruleExists).toHaveBeenCalledTimes(51);
      expect(mock.updateRule).toHaveBeenCalledTimes(51);
    });

    it('retries a rejected mixed batch with only net-new rules', async () => {
      const mock = makeRulesClientMock();
      const requestError = Boom.badRequest('schedule limit exceeded', {
        code: ALERTING_ERROR_CODES.MAX_SCHEDULES_PER_MINUTE_EXCEEDED,
      });
      mock.bulkCreateRules
        .mockRejectedValueOnce(requestError)
        .mockResolvedValueOnce({ items: [{ id: 'rule-new' }], errors: [] } as never);
      mock.ruleExists.mockImplementation(({ id }: { id: string }) =>
        Promise.resolve(id === 'rule-existing')
      );
      mock.updateRule.mockResolvedValue({} as never);
      const adapter = makeAdapter(mock);

      await expect(
        adapter.bulkCreateRules([
          { id: 'rule-existing', definition: updateDefinition },
          { id: 'rule-new', definition: createDefinition },
        ])
      ).resolves.toEqual({ createdIds: ['rule-new'] });

      expect(mock.bulkCreateRules).toHaveBeenCalledTimes(2);
      const retryRules = mock.bulkCreateRules.mock.calls[1][0].items as Array<{ id: string }>;
      expect(retryRules.map(({ id }) => id)).toEqual(['rule-new']);
      expect(mock.updateRule).toHaveBeenCalledTimes(1);
      expect(mock.updateRule).toHaveBeenCalledWith({
        id: 'rule-existing',
        data: expect.objectContaining({
          metadata: expect.objectContaining({ name: updateDefinition.name }),
        }),
      });
    });

    it('still updates a retry-time conflict alongside a known-existing rule', async () => {
      const mock = makeRulesClientMock();
      const requestError = Boom.badRequest('schedule limit exceeded', {
        code: ALERTING_ERROR_CODES.MAX_SCHEDULES_PER_MINUTE_EXCEEDED,
      });
      mock.bulkCreateRules.mockRejectedValueOnce(requestError).mockResolvedValueOnce({
        items: [],
        errors: [
          {
            id: 'rule-raced',
            error: {
              code: ALERTING_ERROR_CODES.RULE_ALREADY_EXISTS,
              message: 'already exists',
            },
          },
        ],
      } as never);
      mock.ruleExists.mockImplementation(({ id }: { id: string }) =>
        Promise.resolve(id === 'rule-existing')
      );
      mock.updateRule.mockResolvedValue({} as never);
      const adapter = makeAdapter(mock);

      await expect(
        adapter.bulkCreateRules([
          { id: 'rule-existing', definition: updateDefinition },
          { id: 'rule-raced', definition: createDefinition },
        ])
      ).resolves.toEqual({ createdIds: [] });

      expect(mock.updateRule.mock.calls.map(([{ id }]) => id)).toEqual([
        'rule-existing',
        'rule-raced',
      ]);
    });

    it('preserves retry-created and known-conflict ids when the retry has a fatal error', async () => {
      const mock = makeRulesClientMock();
      const requestError = Boom.badRequest('schedule limit exceeded', {
        code: ALERTING_ERROR_CODES.MAX_SCHEDULES_PER_MINUTE_EXCEEDED,
      });
      mock.bulkCreateRules.mockRejectedValueOnce(requestError).mockResolvedValueOnce({
        items: [{ id: 'rule-created' }],
        errors: [
          {
            id: 'rule-failed',
            error: {
              code: ALERTING_ERROR_CODES.INTERNAL_SERVER_ERROR,
              message: 'storage unavailable',
            },
          },
        ],
      } as never);
      mock.ruleExists.mockImplementation(({ id }: { id: string }) =>
        Promise.resolve(id === 'rule-existing')
      );
      const adapter = makeAdapter(mock);

      const thrown = await adapter
        .bulkCreateRules([
          { id: 'rule-existing', definition: updateDefinition },
          { id: 'rule-created', definition: createDefinition },
          { id: 'rule-failed', definition: createDefinition },
        ])
        .catch((error) => error);

      expect(thrown).toBeInstanceOf(BulkCreateRulesError);
      expect(thrown).toMatchObject({
        createdIds: ['rule-created'],
        conflictIds: ['rule-existing'],
        failedIds: ['rule-failed'],
      });
      expect(mock.updateRule).not.toHaveBeenCalled();
    });

    it('does not recreate a known-existing rule deleted before its fallback update', async () => {
      const mock = makeRulesClientMock();
      const requestError = Boom.badRequest('schedule limit exceeded', {
        code: ALERTING_ERROR_CODES.MAX_SCHEDULES_PER_MINUTE_EXCEEDED,
      });
      const updateError = Boom.notFound('deleted after lookup');
      mock.bulkCreateRules
        .mockRejectedValueOnce(requestError)
        .mockResolvedValueOnce({ items: [{ id: 'rule-created' }], errors: [] } as never);
      mock.ruleExists.mockImplementation(({ id }: { id: string }) =>
        Promise.resolve(id === 'rule-existing')
      );
      mock.updateRule.mockRejectedValue(updateError);
      const adapter = makeAdapter(mock);

      const thrown = await adapter
        .bulkCreateRules([
          { id: 'rule-existing', definition: updateDefinition },
          { id: 'rule-created', definition: createDefinition },
        ])
        .catch((error) => error);

      expect(thrown).toBeInstanceOf(BulkCreateRulesError);
      expect(thrown).toMatchObject({
        cause: updateError,
        createdIds: ['rule-created'],
        conflictIds: ['rule-existing'],
        failedIds: ['rule-existing'],
      });
      expect(mock.createRule).not.toHaveBeenCalled();
    });

    it('classifies known conflicts separately when the net-new retry is still rejected', async () => {
      const mock = makeRulesClientMock();
      const requestError = Boom.badRequest('schedule limit exceeded', {
        code: ALERTING_ERROR_CODES.MAX_SCHEDULES_PER_MINUTE_EXCEEDED,
      });
      mock.bulkCreateRules.mockRejectedValue(requestError);
      mock.ruleExists.mockImplementation(({ id }: { id: string }) =>
        Promise.resolve(id === 'rule-existing')
      );
      const adapter = makeAdapter(mock);

      const thrown = await adapter
        .bulkCreateRules([
          { id: 'rule-existing', definition: updateDefinition },
          { id: 'rule-new', definition: createDefinition },
        ])
        .catch((error) => error);

      expect(thrown).toBeInstanceOf(BulkCreateRulesError);
      expect(thrown).toMatchObject({
        cause: requestError,
        createdIds: [],
        conflictIds: ['rule-existing'],
        failedIds: ['rule-new'],
      });
      expect(mock.bulkCreateRules).toHaveBeenCalledTimes(2);
      expect(mock.updateRule).not.toHaveBeenCalled();
    });

    it('rethrows a genuine net-new schedule limit failure unchanged', async () => {
      const mock = makeRulesClientMock();
      const requestError = Boom.badRequest('schedule limit exceeded', {
        code: ALERTING_ERROR_CODES.MAX_SCHEDULES_PER_MINUTE_EXCEEDED,
      });
      mock.bulkCreateRules.mockRejectedValue(requestError);
      mock.ruleExists.mockResolvedValue(false);
      const adapter = makeAdapter(mock);

      await expect(
        adapter.bulkCreateRules([{ id: 'rule-1', definition: createDefinition }])
      ).rejects.toBe(requestError);
      expect(mock.bulkCreateRules).toHaveBeenCalledTimes(1);
      expect(mock.updateRule).not.toHaveBeenCalled();
    });

    it('propagates non-schedule whole-request failures without existence checks', async () => {
      const mock = makeRulesClientMock();
      const requestError = Boom.serverUnavailable('storage unavailable');
      mock.bulkCreateRules.mockRejectedValue(requestError);
      const adapter = makeAdapter(mock);

      await expect(
        adapter.bulkCreateRules([{ id: 'rule-1', definition: createDefinition }])
      ).rejects.toBe(requestError);
      expect(mock.ruleExists).not.toHaveBeenCalled();
      expect(mock.updateRule).not.toHaveBeenCalled();
    });
  });

  describe('updateRule', () => {
    it('falls back to createRule on 404 not found', async () => {
      const mock = makeRulesClientMock();
      mock.updateRule.mockRejectedValueOnce(Boom.notFound('missing'));
      mock.createRule.mockResolvedValueOnce({} as never);
      const adapter = makeAdapter(mock);

      await adapter.updateRule('rule-1', updateDefinition);

      expect(mock.updateRule).toHaveBeenCalledTimes(1);
      expect(mock.createRule).toHaveBeenCalledTimes(1);
    });

    it('swallows 409 on create fallback after update 404', async () => {
      const mock = makeRulesClientMock();
      mock.updateRule.mockRejectedValueOnce(Boom.notFound('missing'));
      mock.createRule.mockRejectedValueOnce(Boom.conflict('race'));
      const adapter = makeAdapter(mock);

      await expect(adapter.updateRule('rule-1', updateDefinition)).resolves.toBeUndefined();
      expect(mock.createRule).toHaveBeenCalledTimes(1);
    });
  });

  describe('updateExistingRule', () => {
    it('creates nothing and resolves false when the rule is gone', async () => {
      const mock = makeRulesClientMock();
      mock.updateRule.mockRejectedValueOnce(Boom.notFound('missing'));
      const adapter = makeAdapter(mock);

      await expect(adapter.updateExistingRule('rule-1', updateDefinition)).resolves.toBe(false);
      expect(mock.createRule).not.toHaveBeenCalled();
    });
  });

  describe('findOwnedRuleIds', () => {
    it('looks up both the source tag and the legacy stream tag for the source', async () => {
      const mock = makeRulesClientMock();
      mock.findRules.mockResolvedValue({ items: [], total: 0, page: 1, perPage: 500 });
      const adapter = makeAdapter(mock);

      await expect(adapter.findOwnedRuleIds('my-stream')).resolves.toEqual([]);
      expect(mock.findRules).toHaveBeenCalledWith({
        filter: 'metadata.tags: "nightshift:source:my-stream"',
        perPage: 500,
        page: 1,
      });
      expect(mock.findRules).toHaveBeenCalledWith({
        filter: 'metadata.tags: "sigevents:stream:my-stream"',
        perPage: 500,
        page: 1,
      });
    });

    it('looks up the raw source id on both the current and legacy tags', async () => {
      const mock = makeRulesClientMock();
      mock.findRules.mockResolvedValue({ items: [], total: 0, page: 1, perPage: 500 });
      const adapter = makeAdapter(mock);

      await adapter.findOwnedRuleIds('logs.nginx');

      expect(mock.findRules).toHaveBeenCalledWith({
        filter: 'metadata.tags: "nightshift:source:logs.nginx"',
        perPage: 500,
        page: 1,
      });
      expect(mock.findRules).toHaveBeenCalledWith({
        filter: 'metadata.tags: "sigevents:stream:logs.nginx"',
        perPage: 500,
        page: 1,
      });
    });

    it('unions current and legacy owned rules so pre-upgrade rules are reconciled as orphans', async () => {
      const mock = makeRulesClientMock();
      mock.findRules.mockImplementation(async ({ filter }: { filter: string }) => ({
        items: filter.includes('nightshift:source:')
          ? [{ id: 'new-1' }]
          : [{ id: 'legacy-1' }, { id: 'new-1' }],
        total: filter.includes('nightshift:source:') ? 1 : 2,
        page: 1,
        perPage: 500,
      }));
      const adapter = makeAdapter(mock);

      await expect(adapter.findOwnedRuleIds('my-stream')).resolves.toEqual(['new-1', 'legacy-1']);
    });

    it('pages until all owned rule ids are collected', async () => {
      const mock = makeRulesClientMock();
      mock.findRules.mockImplementation(
        async ({ filter, page }: { filter: string; page: number }) => {
          if (filter.includes('sigevents:stream:')) {
            return { items: [], total: 0, page: 1, perPage: 500 };
          }
          return page === 1
            ? { items: [{ id: 'r1' }, { id: 'r2' }], total: 3, page: 1, perPage: 500 }
            : { items: [{ id: 'r3' }], total: 3, page: 2, perPage: 500 };
        }
      );
      const adapter = makeAdapter(mock);

      await expect(adapter.findOwnedRuleIds('my-stream')).resolves.toEqual(['r1', 'r2', 'r3']);
      expect(mock.findRules).toHaveBeenCalledWith({
        filter: 'metadata.tags: "nightshift:source:my-stream"',
        perPage: 500,
        page: 2,
      });
    });
  });

  describe('findExistingRuleIds', () => {
    it('returns only IDs that resolve to live rules', async () => {
      const mock = makeRulesClientMock();
      mock.ruleExists.mockImplementation(({ id }: { id: string }) =>
        Promise.resolve(id === 'live-rule')
      );
      const adapter = makeAdapter(mock);

      await expect(adapter.findExistingRuleIds(['deleted-rule', 'live-rule'])).resolves.toEqual([
        'live-rule',
      ]);
      expect(mock.ruleExists).toHaveBeenCalledTimes(2);
    });

    it('propagates lookup failures', async () => {
      const mock = makeRulesClientMock();
      mock.ruleExists.mockRejectedValueOnce(new Error('lookup failed'));
      const adapter = makeAdapter(mock);

      await expect(adapter.findExistingRuleIds(['rule-1'])).rejects.toThrow('lookup failed');
    });

    it('limits concurrent existence checks', async () => {
      const mock = makeRulesClientMock();
      let activeChecks = 0;
      let maxActiveChecks = 0;
      mock.ruleExists.mockImplementation(async () => {
        activeChecks += 1;
        maxActiveChecks = Math.max(maxActiveChecks, activeChecks);
        await Promise.resolve();
        activeChecks -= 1;
        return true;
      });
      const adapter = makeAdapter(mock);
      const ruleIds = Array.from({ length: 11 }, (_, index) => `rule-${index}`);

      await expect(adapter.findExistingRuleIds(ruleIds)).resolves.toEqual(ruleIds);
      expect(maxActiveChecks).toBe(10);
    });
  });

  describe('bulkDeleteRules', () => {
    it('no-ops for an empty id list', async () => {
      const mock = makeRulesClientMock();
      const adapter = makeAdapter(mock);
      await adapter.bulkDeleteRules([]);
      expect(mock.bulkDeleteRules).not.toHaveBeenCalled();
    });

    it('forwards ids to the rules client', async () => {
      const mock = makeRulesClientMock();
      mock.bulkDeleteRules.mockResolvedValue({ affected_count: 2, errors: [] });
      const adapter = makeAdapter(mock);

      await adapter.bulkDeleteRules(['a', 'b']);
      expect(mock.bulkDeleteRules).toHaveBeenCalledWith({ ids: ['a', 'b'] });
    });

    it('ignores RULE_NOT_FOUND errors', async () => {
      const mock = makeRulesClientMock();
      mock.bulkDeleteRules.mockResolvedValue({
        affected_count: 0,
        errors: [
          {
            id: 'missing',
            error: { code: ALERTING_ERROR_CODES.RULE_NOT_FOUND, message: 'gone' },
          },
        ],
      });
      const adapter = makeAdapter(mock);
      await expect(adapter.bulkDeleteRules(['missing'])).resolves.toBeUndefined();
    });

    it('throws on non-not-found bulk errors', async () => {
      const mock = makeRulesClientMock();
      mock.bulkDeleteRules.mockResolvedValue({
        affected_count: 0,
        errors: [{ id: 'x', error: { code: 'other', message: 'boom' } }],
      });
      const adapter = makeAdapter(mock);
      await expect(adapter.bulkDeleteRules(['x'])).rejects.toThrow(/V2 bulk delete failed/);
    });

    it('batches source rule cleanup at the Alerting bulk limit', async () => {
      const mock = makeRulesClientMock();
      mock.bulkDeleteRules.mockImplementation(async ({ ids }: { ids: string[] }) => ({
        affected_count: ids.length,
        errors: [],
      }));
      const ids = Array.from({ length: MAX_BULK_ITEMS + 1 }, (_, index) => `rule-${index}`);

      await expect(makeAdapter(mock).bulkDeleteRules(ids)).resolves.toBeUndefined();
      expect(mock.bulkDeleteRules.mock.calls).toEqual([
        [{ ids: ids.slice(0, MAX_BULK_ITEMS) }],
        [{ ids: ids.slice(MAX_BULK_ITEMS) }],
      ]);
    });

    it('continues after a rejected batch and throws an error identifying every failed rule', async () => {
      const mock = makeRulesClientMock();
      mock.bulkDeleteRules
        .mockRejectedValueOnce(new Error('Request failed'))
        .mockResolvedValueOnce({ affected_count: 1, errors: [] });
      const ids = Array.from({ length: MAX_BULK_ITEMS + 1 }, (_, index) => `rule-${index}`);
      const detail = ids
        .slice(0, MAX_BULK_ITEMS)
        .map((id) => `${id}: Request failed`)
        .join('; ');

      await expect(makeAdapter(mock).bulkDeleteRules(ids)).rejects.toThrow(
        `V2 bulk delete failed for ${MAX_BULK_ITEMS} rule(s): ${detail}`
      );
      expect(mock.bulkDeleteRules).toHaveBeenCalledTimes(2);
    });
  });

  describe('findSourceIdsWithOwnedRules', () => {
    it('derives distinct source ids from both ownership tags, ignoring unrelated tags', async () => {
      const mock = makeRulesClientMock();
      mock.getTags.mockImplementation(async ({ search }: { search: string }) =>
        search === NIGHTSHIFT_RULE_SOURCE_TAG_PREFIX
          ? [
              'nightshift:source:logs.nginx',
              'production',
              'nightshift:source:logs.apache',
              'nightshift:source:logs.nginx',
            ]
          : ['sigevents:stream:logs.legacy', 'sigevents:stream:logs.nginx', 'production']
      );
      const adapter = makeAdapter(mock);

      const sourceIds = await adapter.findSourceIdsWithOwnedRules();

      expect(new Set(sourceIds)).toEqual(new Set(['logs.nginx', 'logs.apache', 'logs.legacy']));
      expect(mock.getTags).toHaveBeenCalledWith({
        search: NIGHTSHIFT_RULE_SOURCE_TAG_PREFIX,
        kind: 'signal',
        size: 10000,
      });
      expect(mock.getTags).toHaveBeenCalledWith({
        search: LEGACY_RULE_STREAM_TAG_PREFIX,
        kind: 'signal',
        size: 10000,
      });
    });
  });

  describe('findSourceIdsWithRulesInState', () => {
    const rules = [
      { tags: ['nightshift:source:a', METRIC_SERIES_RULE_TAG], enabled: false },
      { tags: ['sigevents:stream:b'], enabled: false },
      { tags: ['nightshift:source:c'], enabled: true },
      { tags: ['sigevents:stream:d'], enabled: true },
      { tags: ['nightshift:source:not-asked'], enabled: false },
    ];
    // Applies the enabled and ownership-tag clauses of the filter, and the paging, the way the
    // rules index would.
    const findRulesOver =
      (ruleSet: Array<{ tags: string[]; enabled: boolean }>) =>
      async ({ filter, page, perPage }: { filter: string; page: number; perPage: number }) => {
        const enabledClause = /enabled: (true|false)/.exec(filter)?.[1];
        if (enabledClause === undefined) {
          throw new Error(`The filter has no enabled clause: ${filter}`);
        }
        const enabled = enabledClause === 'true';
        const tags = new Set(
          [...filter.matchAll(/metadata\.tags: "([^"]+)"/g)].map(([, tag]) => tag)
        );
        const matching = ruleSet.filter(
          (rule) => rule.enabled === enabled && rule.tags.some((tag) => tags.has(tag))
        );
        const items = matching
          .slice((page - 1) * perPage, page * perPage)
          .map((rule) => ({ enabled: rule.enabled, metadata: { tags: rule.tags } }));
        return { items, total: matching.length };
      };

    it.each([
      { enabled: false, expected: ['a', 'b'] },
      { enabled: true, expected: ['c', 'd'] },
    ])(
      'finds the asked sources owning a rule with enabled $enabled through either ownership tag',
      async ({ enabled, expected }) => {
        const mock = makeRulesClientMock();
        mock.findRules.mockImplementation(findRulesOver(rules));

        const sourceIds = await makeAdapter(mock).findSourceIdsWithRulesInState(
          ['a', 'b', 'c', 'd'],
          enabled
        );

        expect(new Set(sourceIds)).toEqual(new Set(expected));
      }
    );

    it('finds sources past the first chunk of 250 and rules past the first page of 500', async () => {
      // 251 sources split into a chunk of 250 and a chunk of 1. With 3 rules each, the first chunk
      // matches 750 rules, which takes 2 pages: 3 requests in all.
      const sourceIds = Array.from({ length: 251 }, (_, index) => `source-${index}`);
      const mock = makeRulesClientMock();
      mock.findRules.mockImplementation(
        findRulesOver(
          sourceIds.flatMap((sourceId) =>
            Array.from({ length: 3 }, () => ({
              tags: [`nightshift:source:${sourceId}`],
              enabled: false,
            }))
          )
        )
      );

      const found = await makeAdapter(mock).findSourceIdsWithRulesInState(sourceIds, false);

      expect(new Set(found)).toEqual(new Set(sourceIds));
      expect(mock.findRules).toHaveBeenCalledTimes(3);
    });

    it('skips the lookup when no source is asked about', async () => {
      const mock = makeRulesClientMock();
      expect(await makeAdapter(mock).findSourceIdsWithRulesInState([], true)).toEqual([]);
      expect(mock.findRules).not.toHaveBeenCalled();
    });
  });

  describe('findRuleIdsByTagPrefix', () => {
    it('collects the rule ids behind every tag that starts with the prefix', async () => {
      const mock = makeRulesClientMock();
      mock.getTags.mockResolvedValueOnce([
        'sigevents:stream:logs.nginx',
        'sigevents:stream:logs.apache',
        'nightshift:source:logs.nginx',
      ]);
      mock.findRules
        .mockResolvedValueOnce({
          items: [{ id: 'r1' }, { id: 'r2' }],
          total: 2,
          page: 1,
          perPage: 500,
        })
        .mockResolvedValueOnce({
          items: [{ id: 'r2' }, { id: 'r3' }],
          total: 2,
          page: 1,
          perPage: 500,
        });
      const adapter = makeAdapter(mock);

      const ruleIds = await adapter.findRuleIdsByTagPrefix(LEGACY_RULE_STREAM_TAG_PREFIX);

      expect(new Set(ruleIds)).toEqual(new Set(['r1', 'r2', 'r3']));
      expect(mock.getTags).toHaveBeenCalledWith({
        search: LEGACY_RULE_STREAM_TAG_PREFIX,
        kind: 'signal',
        size: 10000,
      });
      // Only the two legacy tags are queried; the current-prefix tag is skipped.
      expect(mock.findRules).toHaveBeenCalledTimes(2);
      expect(mock.findRules).toHaveBeenCalledWith(
        expect.objectContaining({ filter: 'metadata.tags: "sigevents:stream:logs.nginx"' })
      );
      expect(mock.findRules).toHaveBeenCalledWith(
        expect.objectContaining({ filter: 'metadata.tags: "sigevents:stream:logs.apache"' })
      );
    });

    it('returns an empty list when no tag matches the prefix', async () => {
      const mock = makeRulesClientMock();
      mock.getTags.mockResolvedValueOnce(['production']);
      const adapter = makeAdapter(mock);

      await expect(adapter.findRuleIdsByTagPrefix(LEGACY_RULE_STREAM_TAG_PREFIX)).resolves.toEqual(
        []
      );
      expect(mock.findRules).not.toHaveBeenCalled();
    });
  });
});
