/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DiagnosticResult } from '@elastic/elasticsearch';
import { QueryResponseSizeExceededError } from '../errors/query_response_size_exceeded_error';
import { errors } from '@elastic/elasticsearch';
import { TaskErrorSource } from '@kbn/task-manager-plugin/server';
import { getErrorSource } from '@kbn/task-manager-plugin/server/task_running';
import { createRuleExecutionInput, createRuleResponse, createEsqlResponse } from './test_utils';
import { createLoggerService } from '../services/logger_service/logger_service.mock';
import { createQueryService } from '../services/query_service/query_service.mock';
import { buildGroupHash } from './build_alert_events';
import type { AlertEventDocument } from '../../resources/datastreams/alert_events';
import type { ActiveAlertGroupHash } from './queries';
import { executeRecoveryQuery } from './execute_recovery_query';
import { RULE_EXECUTION_REASONS, resolveReasonForError } from './execution_outcome';

describe('executeRecoveryQuery', () => {
  let loggerService: ReturnType<typeof createLoggerService>['loggerService'];
  let mockLogger: ReturnType<typeof createLoggerService>['mockLogger'];

  beforeEach(() => {
    ({ loggerService, mockLogger } = createLoggerService());
  });

  function setup() {
    const scoped = createQueryService();
    return { queryService: scoped.queryService, scopedEsClient: scoped.mockEsClient };
  }

  const toActive = (hashes: string[]): ActiveAlertGroupHash[] =>
    hashes.map((group_hash) => ({ group_hash }));

  it('runs the recovery query and creates events for matching active groups', async () => {
    const { queryService, scopedEsClient } = setup();

    scopedEsClient.esql.query.mockResolvedValue(
      createEsqlResponse([{ name: 'host.name', type: 'keyword' }], [['recovery-host-1']])
    );

    const rule = createRuleResponse({
      kind: 'alert',
      recovery: { strategy: 'query', query: 'FROM logs-* | WHERE recovered = true' },
      grouping: { fields: ['host.name'] },
      query: { base: 'FROM logs-* | LIMIT 10' },
    });

    const recoveredHash = buildGroupHash({
      rowDoc: { 'host.name': 'recovery-host-1' },
      groupKeyFields: ['host.name'],
    });
    const input = createRuleExecutionInput();

    const events = await executeRecoveryQuery({
      queryService,
      logger: loggerService,
      rule,
      effectiveQuery: 'FROM logs-* | WHERE recovered = true',
      input,
      activeGroupHashes: toActive([recoveredHash]),
      breachedGroupHashes: new Set(),
    });

    expect(scopedEsClient.esql.query).toHaveBeenCalledWith(
      expect.objectContaining({ query: 'FROM logs-* | WHERE recovered = true' }),
      expect.objectContaining({ signal: input.executionContext.signal })
    );
    expect(events).toHaveLength(1);
    expect(events[0].status).toBe('recovered');
    expect(events[0].group_hash).toBe(recoveredHash);
    expect(mockLogger.debug).toHaveBeenCalledWith(
      'Executing recovery query',
      expect.objectContaining({
        labels: expect.objectContaining({ rule_id: input.ruleId }),
      })
    );
    const debugMessage = (mockLogger.debug as jest.Mock).mock.calls[0][0] as string;
    expect(debugMessage).not.toContain('FROM logs');
    expect(debugMessage).not.toContain('recovered = true');
  });

  it('copies metadata.routing_tags onto recovered events as routing.tags', async () => {
    const { queryService, scopedEsClient } = setup();

    scopedEsClient.esql.query.mockResolvedValue(
      createEsqlResponse([{ name: 'host.name', type: 'keyword' }], [['recovery-host-1']])
    );

    const rule = createRuleResponse({
      kind: 'alert',
      recovery: { strategy: 'query', query: 'FROM logs-* | WHERE recovered = true' },
      grouping: { fields: ['host.name'] },
      query: { base: 'FROM logs-* | LIMIT 10' },
      metadata: { routing_tags: ['sre', 'payments'] },
    });

    const recoveredHash = buildGroupHash({
      rowDoc: { 'host.name': 'recovery-host-1' },
      groupKeyFields: ['host.name'],
    });

    const events = await executeRecoveryQuery({
      queryService,
      logger: loggerService,
      rule,
      effectiveQuery: 'FROM logs-* | WHERE recovered = true',
      input: createRuleExecutionInput(),
      activeGroupHashes: toActive([recoveredHash]),
      breachedGroupHashes: new Set(),
    });

    expect(events[0].routing).toEqual({ tags: ['sre', 'payments'] });
  });

  it.each(['date', 'date_nanos'])(
    'recovers a group keyed by a %s column with the group hash of the breach path',
    async (columnType) => {
      const { queryService, scopedEsClient } = setup();
      const groupingFields = ['bucket', 'host.name'];

      scopedEsClient.esql.query.mockResolvedValue(
        createEsqlResponse(
          [
            { name: 'bucket', type: columnType },
            { name: 'host.name', type: 'keyword' },
          ],
          [['2025-12-01T00:00:00.000Z', 'recovery-host-1']]
        )
      );

      // The breach path streams its rows, so hash the same group as it would.
      const breachRows: Array<Record<string, unknown>> = [];
      for await (const batch of queryService.executeQueryStream({ query: 'FROM logs-*' })) {
        breachRows.push(...batch);
      }
      const breachHash = buildGroupHash({ rowDoc: breachRows[0], groupKeyFields: groupingFields });

      const events = await executeRecoveryQuery({
        queryService,
        logger: loggerService,
        rule: createRuleResponse({
          kind: 'alert',
          recovery: { strategy: 'query', query: 'FROM logs-* | WHERE recovered = true' },
          grouping: { fields: groupingFields },
          query: { base: 'FROM logs-* | LIMIT 10' },
        }),
        effectiveQuery: 'FROM logs-* | WHERE recovered = true',
        input: createRuleExecutionInput(),
        activeGroupHashes: toActive([breachHash]),
        breachedGroupHashes: new Set(),
      });

      expect(events).toHaveLength(1);
      expect(events[0].group_hash).toBe(breachHash);
      expect(events[0].data).toEqual({ bucket: 1764547200000, 'host.name': 'recovery-host-1' });
    }
  );

  it('returns no events when the recovery query returns empty results', async () => {
    const { queryService, scopedEsClient } = setup();

    scopedEsClient.esql.query.mockResolvedValue(createEsqlResponse([], []));

    const events = await executeRecoveryQuery({
      queryService,
      logger: loggerService,
      rule: createRuleResponse({
        kind: 'alert',
        recovery: { strategy: 'query', query: 'FROM logs-* | WHERE recovered = true' },
      }),
      effectiveQuery: 'FROM logs-* | WHERE recovered = true',
      input: createRuleExecutionInput(),
      activeGroupHashes: toActive(['hash-1', 'hash-2']),
      breachedGroupHashes: new Set(),
    });

    expect(events).toEqual([]);
  });

  it('excludes breached groups from recovery even when the recovery query matches them (breach wins)', async () => {
    const { queryService, scopedEsClient } = setup();

    const groupingFields = ['host.name'];
    const hashX = buildGroupHash({
      rowDoc: { 'host.name': 'host-x' },
      groupKeyFields: groupingFields,
    });
    const hashY = buildGroupHash({
      rowDoc: { 'host.name': 'host-y' },
      groupKeyFields: groupingFields,
    });

    scopedEsClient.esql.query.mockResolvedValue(
      createEsqlResponse([{ name: 'host.name', type: 'keyword' }], [['host-x'], ['host-y']])
    );

    const events = await executeRecoveryQuery({
      queryService,
      logger: loggerService,
      rule: createRuleResponse({
        kind: 'alert',
        recovery: { strategy: 'query', query: 'FROM logs-* | STATS count(*) BY host.name' },
        grouping: { fields: groupingFields },
      }),
      effectiveQuery: 'FROM logs-* | STATS count(*) BY host.name',
      input: createRuleExecutionInput(),
      activeGroupHashes: toActive([hashX, hashY]),
      breachedGroupHashes: new Set([hashX]),
    });

    const byGroup = Object.fromEntries(
      events.map((e: AlertEventDocument) => [e.group_hash, e.status])
    );
    expect(byGroup[hashX]).toBeUndefined();
    expect(byGroup[hashY]).toBe('recovered');
    expect(events.filter((e) => e.status === 'recovered')).toHaveLength(1);
  });

  it('marks ResponseError(400) recovery query errors as TaskErrorSource.USER', async () => {
    const { queryService, scopedEsClient } = setup();

    scopedEsClient.esql.query.mockRejectedValue(
      // @ts-expect-error: Not all params are needed for the test.
      new errors.ResponseError({ statusCode: 400 })
    );

    const error = await executeRecoveryQuery({
      queryService,
      logger: loggerService,
      rule: createRuleResponse({
        kind: 'alert',
        recovery: { strategy: 'query', query: 'FROM logs-* | WHERE recovered = true' },
      }),
      effectiveQuery: 'FROM logs-* | WHERE invalid syntax',
      input: createRuleExecutionInput(),
      activeGroupHashes: toActive(['hash-1']),
      breachedGroupHashes: new Set(),
    }).catch((e: Error) => e);

    expect(error).toBeInstanceOf(Error);
    expect(getErrorSource(error as Error)).toBe(TaskErrorSource.USER);
  });

  it('marks content-length-exceeded recovery query errors as TaskErrorSource.USER', async () => {
    const { queryService, scopedEsClient } = setup();

    scopedEsClient.esql.query.mockRejectedValue(
      new errors.RequestAbortedError('Response size exceeded the limit (content length: 52428800)')
    );

    const error = await executeRecoveryQuery({
      queryService,
      logger: loggerService,
      rule: createRuleResponse({
        kind: 'alert',
        recovery: { strategy: 'query', query: 'FROM logs-* | WHERE recovered = true' },
      }),
      effectiveQuery: 'FROM logs-*',
      input: createRuleExecutionInput(),
      activeGroupHashes: toActive(['hash-1']),
      breachedGroupHashes: new Set(),
    }).catch((e: Error) => e);

    expect(error).toBeInstanceOf(QueryResponseSizeExceededError);
    expect(getErrorSource(error as Error)).toBe(TaskErrorSource.USER);
    expect((error as QueryResponseSizeExceededError).queryType).toBe('recovery');
  });

  it('tags content-length-exceeded errors as recovery_query_failed', async () => {
    const { queryService, scopedEsClient } = setup();

    scopedEsClient.esql.query.mockRejectedValue(
      new errors.RequestAbortedError('Response size exceeded the limit (content length: 52428800)')
    );

    const error = await executeRecoveryQuery({
      queryService,
      logger: loggerService,
      rule: createRuleResponse({
        kind: 'alert',
        recovery: { strategy: 'query', query: 'FROM logs-* | WHERE recovered = true' },
      }),
      effectiveQuery: 'FROM logs-*',
      input: createRuleExecutionInput(),
      activeGroupHashes: toActive(['hash-1']),
      breachedGroupHashes: new Set(),
    }).catch((e: Error) => e);

    expect(error).toBeInstanceOf(QueryResponseSizeExceededError);
    expect(resolveReasonForError(error)).toBe(RULE_EXECUTION_REASONS.RECOVERY_QUERY_FAILED);
  });

  it('does not mark ResponseError(503) recovery query errors as TaskErrorSource.USER', async () => {
    const { queryService, scopedEsClient } = setup();

    scopedEsClient.esql.query.mockRejectedValue(
      new errors.ResponseError({ statusCode: 503 } as DiagnosticResult)
    );

    const error = await executeRecoveryQuery({
      queryService,
      logger: loggerService,
      rule: createRuleResponse({
        kind: 'alert',
        recovery: { strategy: 'query', query: 'FROM logs-* | WHERE recovered = true' },
      }),
      effectiveQuery: 'FROM logs-*',
      input: createRuleExecutionInput(),
      activeGroupHashes: toActive(['hash-1']),
      breachedGroupHashes: new Set(),
    }).catch((e: Error) => e);

    expect(error).toBeInstanceOf(Error);
    expect(getErrorSource(error as Error)).toBeUndefined();
  });

  it('does not mark plain recovery query errors as TaskErrorSource.USER', async () => {
    const { queryService, scopedEsClient } = setup();

    scopedEsClient.esql.query.mockRejectedValue(new Error('connection reset'));

    const error = await executeRecoveryQuery({
      queryService,
      logger: loggerService,
      rule: createRuleResponse({
        kind: 'alert',
        recovery: { strategy: 'query', query: 'FROM logs-* | WHERE recovered = true' },
      }),
      effectiveQuery: 'FROM logs-*',
      input: createRuleExecutionInput(),
      activeGroupHashes: toActive(['hash-1']),
      breachedGroupHashes: new Set(),
    }).catch((e: Error) => e);

    expect(error).toBeInstanceOf(Error);
    expect(getErrorSource(error as Error)).toBeUndefined();
  });

  it('tags failures as recovery_query_failed without losing the task error source', async () => {
    const { queryService, scopedEsClient } = setup();

    scopedEsClient.esql.query.mockRejectedValue(
      new errors.ResponseError({ statusCode: 400 } as DiagnosticResult)
    );

    const error = await executeRecoveryQuery({
      queryService,
      logger: loggerService,
      rule: createRuleResponse({
        kind: 'alert',
        recovery: { strategy: 'query', query: 'FROM logs-* | WHERE recovered = true' },
      }),
      effectiveQuery: 'FROM logs-* | WHERE invalid syntax',
      input: createRuleExecutionInput(),
      activeGroupHashes: toActive(['hash-1']),
      breachedGroupHashes: new Set(),
    }).catch((e: Error) => e);

    expect(resolveReasonForError(error)).toBe(RULE_EXECUTION_REASONS.RECOVERY_QUERY_FAILED);
    expect(getErrorSource(error as Error)).toBe(TaskErrorSource.USER);
  });

  it('forwards the executionContext abort signal to the recovery ES|QL call', async () => {
    const { queryService, scopedEsClient } = setup();

    scopedEsClient.esql.query.mockResolvedValue(createEsqlResponse([], []));

    const abortController = new AbortController();
    const input = createRuleExecutionInput({ abortSignal: abortController.signal });

    await executeRecoveryQuery({
      queryService,
      logger: loggerService,
      rule: createRuleResponse({
        kind: 'alert',
        recovery: { strategy: 'query', query: 'FROM logs-* | WHERE recovered = true' },
      }),
      effectiveQuery: 'FROM logs-*',
      input,
      activeGroupHashes: toActive(['hash-1']),
      breachedGroupHashes: new Set(),
    });

    expect(scopedEsClient.esql.query).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({ signal: abortController.signal })
    );
  });
});
