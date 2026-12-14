/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StepHandlerContext } from '@kbn/workflows-extensions/server';
import { reportMaintainerRunInputSchema } from '../../../common/workflow/steps/report_maintainer_run';
import { ENTITY_MAINTAINER_RUN_SUMMARY_EVENT } from '../../telemetry/events';
import { getReportMaintainerRunStepDefinition } from './report_maintainer_run';

const NOW = new Date('2026-01-02T03:04:05.000Z');

const baseInput = {
  maintainer_id: 'communicates_with',
  source_id: 'jamf_pro',
  outcome: 'producing',
  iterations: 2,
  truncated: false,
  scanned: 10,
  qualified: 8,
  applied: 6,
  dropped_not_in_store: 1,
  failed: 1,
  metadata_docs_applied: 12,
  metadata_docs_failed: 3,
};

const createMockContext = (input: Record<string, unknown>) =>
  ({
    input,
    config: {},
    rawInput: input,
    contextManager: {
      getContext: jest.fn().mockReturnValue({
        workflow: { spaceId: 'my-space' },
        execution: { id: 'execution-1', startedAt: new Date(NOW.getTime() - 1500) },
      }),
    },
    logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() },
    abortSignal: new AbortController().signal,
    stepId: 'report',
    stepType: 'entityStore.reportMaintainerRun',
  }) as unknown as StepHandlerContext<unknown, unknown>;

describe('reportMaintainerRunStepDefinition', () => {
  const reportEvent = jest.fn();
  const stepDefinition = getReportMaintainerRunStepDefinition({ reportEvent });

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers().setSystemTime(NOW);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('reports the run as an entity maintainer run summary', async () => {
    const result = await stepDefinition.handler(createMockContext(baseInput));

    expect(reportEvent).toHaveBeenCalledTimes(1);
    expect(reportEvent).toHaveBeenCalledWith(ENTITY_MAINTAINER_RUN_SUMMARY_EVENT, {
      id: 'communicates_with',
      namespace: 'my-space',
      runId: 'execution-1',
      durationMs: 1500,
      iterations: 2,
      truncated: false,
      aborted: false,
      funnel: {
        scanned: 10,
        qualified: 8,
        proposed: 8,
        applied: 6,
        droppedNotInStore: 1,
        failed: 1,
        metadataDocsApplied: 12,
        metadataDocsFailed: 3,
      },
      sources: [{ id: 'jamf_pro', scanned: 10, qualified: 8, outcome: 'producing', applied: 6 }],
    });
    expect(result.output).toEqual({ reported: true });
  });

  it('reports the related entities a run left out because they are not in the store', async () => {
    await stepDefinition.handler(createMockContext({ ...baseInput, target_ids_not_in_store: 4 }));

    const [, payload] = reportEvent.mock.calls[0];
    expect(payload.funnel.targetIdsNotInStore).toBe(4);
  });

  it('reports no such count for a run that does not check the related entities', async () => {
    await stepDefinition.handler(createMockContext(baseInput));

    const [, payload] = reportEvent.mock.calls[0];
    expect(payload.funnel).not.toHaveProperty('targetIdsNotInStore');
  });

  it('reports the error and the stage it happened in', async () => {
    await stepDefinition.handler(
      createMockContext({
        ...baseInput,
        outcome: 'error',
        failed_stage: 'fetch-targets',
        error_type: 'ApiError',
        error_message: 'x'.repeat(600),
      })
    );

    const [, payload] = reportEvent.mock.calls[0];
    expect(payload.errorClass).toBe('ApiError');
    expect(payload.errorMessage).toBe('x'.repeat(500));
    expect(payload.sources).toEqual([
      {
        id: 'jamf_pro',
        scanned: 10,
        qualified: 8,
        outcome: 'error',
        applied: 6,
        failedStage: 'fetch-targets',
      },
    ]);
  });

  it('leaves out error fields that rendered to an empty value', async () => {
    await stepDefinition.handler(
      createMockContext({ ...baseInput, failed_stage: '', error_type: '', error_message: '' })
    );

    const [, payload] = reportEvent.mock.calls[0];
    expect(payload).not.toHaveProperty('errorClass');
    expect(payload).not.toHaveProperty('errorMessage');
    expect(payload.sources[0]).not.toHaveProperty('failedStage');
  });

  it('leaves out the failed stage of a run that did not fail', async () => {
    await stepDefinition.handler(createMockContext({ ...baseInput, failed_stage: 'entity-write' }));

    const [, payload] = reportEvent.mock.calls[0];
    expect(payload.sources[0]).not.toHaveProperty('failedStage');
  });

  describe('input schema', () => {
    it('accepts a run summary', () => {
      expect(reportMaintainerRunInputSchema.safeParse(baseInput).success).toBe(true);
    });

    it('rejects an unknown outcome', () => {
      const result = reportMaintainerRunInputSchema.safeParse({ ...baseInput, outcome: 'great' });
      expect(result.success).toBe(false);
    });

    it('rejects a negative count', () => {
      const result = reportMaintainerRunInputSchema.safeParse({ ...baseInput, applied: -1 });
      expect(result.success).toBe(false);
    });
  });
});
