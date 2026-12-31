/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core-http-server';
import type { ToolHandlerContext } from '@kbn/agent-builder-server';
import { ToolResultType } from '@kbn/agent-builder-common/tools/tool_result';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { readEvidenceHistory, summarizeLogs } from '../../lib/grounding/summarize/summarize_logs';
import type { SummaryOutcome } from '../../lib/grounding/types';
import type { DetectionCaseBuilder } from '../../lib/judge_case/detection_case_builder';
import { createEsqlClient, tableOf } from '../../test_utils/esql_client';
import { attachmentsOf, readableBatchData } from '../../test_utils/triager_case';
import { createDetectionSummarizeLogsTool, summarizeLogsInputSchema } from './tool';

jest.mock('../../lib/grounding/summarize/summarize_logs');

const summarizeLogsMock = jest.mocked(summarizeLogs);
const request = {} as KibanaRequest;
const logger = loggingSystemMock.createLogger();
const { esClient: asCurrentUser } = createEsqlClient(() => tableOf([]));
const FROM = '2026-12-01T10:00:00.000Z';
const TO = '2026-12-01T10:30:00.000Z';
const WHERE = [{ field: 'service.name', value: 'checkout' }];

const setup = () => {
  const viewOf = jest.fn().mockResolvedValue({ view_name: 'view-1', cps_enabled: false });
  const tool = createDetectionSummarizeLogsTool({
    getBuilder: () => ({ viewOf }) as unknown as DetectionCaseBuilder,
  });
  const call = async (
    input: { scope: unknown; field?: string; history_days?: number },
    batch: unknown = readableBatchData()
  ) => {
    const output = await tool.handler(
      input as never,
      {
        attachments: attachmentsOf(batch),
        request,
        spaceId: 'space-1',
        esClient: { asCurrentUser },
        logger,
      } as unknown as ToolHandlerContext
    );
    return 'results' in output ? output.results[0] : undefined;
  };
  return { call, viewOf };
};

describe('detection_summarize_logs', () => {
  beforeEach(() => {
    summarizeLogsMock.mockReset();
    summarizeLogsMock.mockResolvedValue({ status: 'empty' });
  });

  it('summarizes the evidence item the scope names, as the caller, with the field asked', async () => {
    const { call } = setup();

    const result = await call({ scope: { type: 'evidence', evidence_id: 'E1' }, field: 'message' });

    expect(result?.data).toEqual({ status: 'empty' });
    expect(summarizeLogsMock).toHaveBeenCalledWith({
      scope: expect.objectContaining({
        origin: { type: 'evidence', detection_id: 'detection-1', evidence_id: 'E1' },
      }),
      field: 'message',
      esClient: asCurrentUser,
      logger,
    });
  });

  it('summarizes a source a case names through the source view, as the caller', async () => {
    const { call, viewOf } = setup();

    await call({
      scope: { type: 'source', source_id: 'source-1', from: FROM, to: TO, where: WHERE },
    });

    expect(viewOf).toHaveBeenCalledWith({ request, spaceId: 'space-1', sourceId: 'source-1' });
    expect(summarizeLogsMock).toHaveBeenCalledWith(
      expect.objectContaining({
        scope: expect.objectContaining({ origin: { type: 'source', source_id: 'source-1' } }),
        esClient: asCurrentUser,
        logger,
      })
    );
  });

  it('points a nested history request to the top level', () => {
    const scope = { type: 'evidence', evidence_id: 'E1' };
    const result = summarizeLogsInputSchema.safeParse({ scope: { ...scope, history_days: 3 } });
    expect(result.error?.issues).toContainEqual(
      expect.objectContaining({ message: expect.stringContaining('history_days at the top level') })
    );
    expect(summarizeLogsInputSchema.safeParse({ scope, history_days: 3 }).success).toBe(true);
  });

  it.each([0, 8, 1.5])('rejects a history window of %s days', (historyDays) => {
    expect(
      summarizeLogsInputSchema.safeParse({
        scope: { type: 'evidence', evidence_id: 'E1' },
        history_days: historyDays,
      }).success
    ).toBe(false);
  });

  it('reads only history when given a duration', async () => {
    const history = { not_measured: true, reason: 'timed_out' } as const;
    jest.mocked(readEvidenceHistory).mockResolvedValue({ status: 'found', history });
    const { call } = setup();

    const result = await call({ scope: { type: 'evidence', evidence_id: 'E1' }, history_days: 1 });

    expect(result?.data).toEqual({ status: 'found', history });
    expect(readEvidenceHistory).toHaveBeenCalledWith(
      expect.objectContaining({ days: 1, esClient: asCurrentUser })
    );
    expect(summarizeLogsMock).not.toHaveBeenCalled();
  });

  it.each<[string, SummaryOutcome]>([
    [
      'series',
      {
        status: 'error',
        reason: 'shards failed',
        series: { digest: { buckets: 1, total: 3, peak: { period: FROM, matches: 3 } } },
      },
    ],
    [
      'history, with no series',
      {
        status: 'error',
        reason: 'shards failed',
        history: {
          digest: {
            hours: 2,
            hours_with_matches: 1,
            level: { lowest: 0, highest: 4, median: 2 },
            data_start: FROM,
          },
        },
      },
    ],
  ])(
    'returns a failed read that still holds the %s as data, not a bare message',
    async (_, failed) => {
      summarizeLogsMock.mockResolvedValue(failed);
      const { call } = setup();

      const result = await call({ scope: { type: 'evidence', evidence_id: 'E1' } });

      expect(result).toMatchObject({ type: ToolResultType.other, data: failed });
    }
  );

  it('returns a failed read as an error result', async () => {
    summarizeLogsMock.mockResolvedValue({ status: 'error', reason: 'shards failed' });
    const { call } = setup();

    const result = await call({ scope: { type: 'evidence', evidence_id: 'E1' } });

    expect(result).toMatchObject({
      type: ToolResultType.error,
      data: { message: 'shards failed' },
    });
  });

  it('returns the refusal of a scope it cannot resolve, and reads nothing', async () => {
    const { call } = setup();

    const result = await call({ scope: { type: 'evidence', evidence_id: 'E1' } }, null);

    expect(result?.data).toMatchObject({ status: 'no_case' });
    expect(summarizeLogsMock).not.toHaveBeenCalled();
  });

  it.each([
    ['a scope that is neither an item nor a source', { type: 'index', index: 'logs-*' }],
    [
      'four where pairs',
      {
        type: 'source',
        source_id: 'source-1',
        from: FROM,
        to: TO,
        where: [...WHERE, ...WHERE, ...WHERE, ...WHERE],
      },
    ],
    [
      'a window that is not a date',
      { type: 'source', source_id: 'source-1', from: 'yesterday', to: TO },
    ],
  ])('rejects %s at the schema', (_name, scope) => {
    expect(summarizeLogsInputSchema.safeParse({ scope }).success).toBe(false);
  });
});
