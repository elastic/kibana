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
import { sampleLogs } from '../../lib/grounding/sample/sample_logs';
import type { DetectionCaseBuilder } from '../../lib/judge_case/detection_case_builder';
import { attachmentsOf, readableBatchData } from '../../test_utils/triager_case';
import { createDetectionSampleLogsTool, sampleLogsInputSchema } from './tool';

jest.mock('../../lib/grounding/sample/sample_logs');

const sampleLogsMock = jest.mocked(sampleLogs);
const request = {} as KibanaRequest;
const logger = loggingSystemMock.createLogger();
const asCurrentUser = { name: 'caller client' };

const setup = () => {
  const tool = createDetectionSampleLogsTool({
    getBuilder: () => ({ viewOf: jest.fn() }) as unknown as DetectionCaseBuilder,
  });
  const call = async (
    input: { scope: unknown; fields: string[]; order: 'newest' | 'oldest' },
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
  return { call };
};

describe('detection_sample_logs', () => {
  beforeEach(() => {
    sampleLogsMock.mockReset();
    sampleLogsMock.mockResolvedValue({ status: 'empty' });
  });

  it('samples the evidence item the scope names, the columns and order asked, as the caller', async () => {
    const { call } = setup();

    const result = await call({
      scope: { type: 'evidence', evidence_id: 'E1' },
      fields: ['message', 'host.name'],
      order: 'oldest',
    });

    expect(result?.data).toEqual({ status: 'empty' });
    expect(sampleLogsMock).toHaveBeenCalledWith({
      scope: expect.objectContaining({
        origin: { type: 'evidence', detection_id: 'detection-1', evidence_id: 'E1' },
      }),
      fields: ['message', 'host.name'],
      order: 'oldest',
      esClient: asCurrentUser,
      logger,
    });
  });

  it('returns a failed read as an error result', async () => {
    sampleLogsMock.mockResolvedValue({ status: 'error', reason: 'shards failed' });
    const { call } = setup();

    const result = await call({
      scope: { type: 'evidence', evidence_id: 'E1' },
      fields: ['message'],
      order: 'newest',
    });

    expect(result).toMatchObject({
      type: ToolResultType.error,
      data: { message: 'shards failed' },
    });
  });

  it('returns the refusal of a scope it cannot resolve, and reads nothing', async () => {
    const { call } = setup();

    const result = await call(
      { scope: { type: 'evidence', evidence_id: 'E1' }, fields: ['message'], order: 'newest' },
      null
    );

    expect(result?.data).toMatchObject({ status: 'no_case' });
    expect(sampleLogsMock).not.toHaveBeenCalled();
  });

  it('directs misplaced evidence filters to a bounded source scope', () => {
    const evidence = { type: 'evidence', evidence_id: 'E1' };
    const where = [{ field: 'service.name', value: 'checkout' }];
    for (const input of [{ scope: evidence, where }, { scope: { ...evidence, where } }]) {
      expect(sampleLogsInputSchema.safeParse(input).error?.issues).toContainEqual(
        expect.objectContaining({ message: expect.stringContaining('scope.type="source"') })
      );
    }

    const source = {
      type: 'source',
      source_id: 'source-1',
      from: '2026-12-01T10:00:00Z',
      to: '2026-12-01T10:01:00Z',
    };
    expect(sampleLogsInputSchema.safeParse({ scope: source }).success).toBe(false);
    expect(sampleLogsInputSchema.safeParse({ scope: { ...source, where: [] } }).success).toBe(
      false
    );
    expect(sampleLogsInputSchema.parse({ scope: { ...source, where } }).scope).toEqual({
      ...source,
      where,
    });
  });

  it.each([
    ['no column', []],
    ['more than ten columns', Array.from({ length: 11 }, (_, index) => `field_${index}`)],
  ])('rejects %s at the schema', (_name, fields) => {
    const scope = { type: 'evidence', evidence_id: 'E1' };

    expect(sampleLogsInputSchema.safeParse({ scope, fields }).success).toBe(false);
    expect(sampleLogsInputSchema.safeParse({ scope, fields: ['message'] }).success).toBe(true);
  });
});
