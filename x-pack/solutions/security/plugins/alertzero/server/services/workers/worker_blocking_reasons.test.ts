/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import type { SearchInferenceEndpointsPluginStart } from '@kbn/search-inference-endpoints/server';
import {
  ALERTZERO_INFERENCE_PARENT_FEATURE_ID,
  SYSTEM_SECURITY_WORKER_DETECTION_RULE_COVERAGE_ID,
  SYSTEM_SECURITY_WORKER_FLOOR_ALERT_TRIAGE_ID,
  SYSTEM_SECURITY_WORKER_FORENSICS_ENDPOINT_ANALYSIS_ID,
} from '@kbn/alertzero-common';
import type {
  WorkerDependencyEvaluators,
  WorkerDependencyStatus,
} from '../../managed_workflows/worker_dependencies';
import { createGetWorkerBlockingReasons } from './worker_blocking_reasons';

const request = {} as KibanaRequest;
const SPACE = 'default';
const TRIAGE = SYSTEM_SECURITY_WORKER_FLOOR_ALERT_TRIAGE_ID;
const COVERAGE = SYSTEM_SECURITY_WORKER_DETECTION_RULE_COVERAGE_ID;
const FORENSICS = SYSTEM_SECURITY_WORKER_FORENSICS_ENDPOINT_ANALYSIS_ID;

const searchInferenceEndpointsReturning = (getForFeature: jest.Mock) =>
  ({ endpoints: { getForFeature } }) as unknown as SearchInferenceEndpointsPluginStart;

const evaluatorsReturning = (
  statuses: Partial<Record<keyof WorkerDependencyEvaluators, WorkerDependencyStatus>> = {}
): { [K in keyof WorkerDependencyEvaluators]: jest.Mock } => ({
  context_engine: jest.fn().mockResolvedValue(statuses.context_engine ?? 'satisfied'),
  elastic_defend: jest.fn().mockResolvedValue(statuses.elastic_defend ?? 'satisfied'),
});

describe('createGetWorkerBlockingReasons', () => {
  it('has no reasons when the parent feature resolves at least one endpoint, in default mode', async () => {
    const getForFeature = jest.fn().mockResolvedValue({
      endpoints: [{ connectorId: 'my-openai' }],
      warnings: [],
      soEntryFound: false,
    });
    const getBlockingReasons = createGetWorkerBlockingReasons(
      searchInferenceEndpointsReturning(getForFeature),
      evaluatorsReturning(),
      loggingSystemMock.createLogger()
    );

    await expect(getBlockingReasons(request, SPACE)(TRIAGE)).resolves.toEqual([]);
    expect(getForFeature).toHaveBeenCalledWith(ALERTZERO_INFERENCE_PARENT_FEATURE_ID, request);
  });

  it('reports no_model when the parent feature resolves nothing', async () => {
    const getForFeature = jest
      .fn()
      .mockResolvedValue({ endpoints: [], warnings: [], soEntryFound: false });
    const getBlockingReasons = createGetWorkerBlockingReasons(
      searchInferenceEndpointsReturning(getForFeature),
      evaluatorsReturning(),
      loggingSystemMock.createLogger()
    );

    await expect(getBlockingReasons(request, SPACE)(TRIAGE)).resolves.toEqual(['no_model']);
  });

  it('has no reasons when the search inference endpoints plugin is unavailable', async () => {
    const getBlockingReasons = createGetWorkerBlockingReasons(
      undefined,
      evaluatorsReturning(),
      loggingSystemMock.createLogger()
    );

    await expect(getBlockingReasons(request, SPACE)(TRIAGE)).resolves.toEqual([]);
  });

  it('has no reasons, and warns, when reading the uiSettings fails', async () => {
    const logger = loggingSystemMock.createLogger();
    const getForFeature = jest.fn().mockRejectedValue(new Error('ui settings down'));
    const getBlockingReasons = createGetWorkerBlockingReasons(
      searchInferenceEndpointsReturning(getForFeature),
      evaluatorsReturning(),
      logger
    );

    await expect(getBlockingReasons(request, SPACE)(TRIAGE)).resolves.toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('ui settings down'));
  });

  describe('required dependencies', () => {
    it('adds a reason per missing dependency on the Workers that require it, after no_model', async () => {
      const getBlockingReasons = createGetWorkerBlockingReasons(
        searchInferenceEndpointsReturning(
          jest.fn().mockResolvedValue({ endpoints: [], warnings: [], soEntryFound: false })
        ),
        evaluatorsReturning({ context_engine: 'missing', elastic_defend: 'missing' }),
        loggingSystemMock.createLogger()
      );
      const read = getBlockingReasons(request, SPACE);

      await expect(read(TRIAGE)).resolves.toEqual(['no_model']);
      await expect(read(COVERAGE)).resolves.toEqual(['no_model', 'context_engine_disabled']);
      await expect(read(FORENSICS)).resolves.toEqual([
        'no_model',
        'context_engine_disabled',
        'elastic_defend_missing',
      ]);
    });

    it('reads the model once per read, however many Workers ask', async () => {
      const getForFeature = jest.fn().mockResolvedValue({
        endpoints: [{ connectorId: 'c' }],
        warnings: [],
        soEntryFound: false,
      });
      const getBlockingReasons = createGetWorkerBlockingReasons(
        searchInferenceEndpointsReturning(getForFeature),
        evaluatorsReturning(),
        loggingSystemMock.createLogger()
      );
      const read = getBlockingReasons(request, SPACE);

      await Promise.all([read(TRIAGE), read(COVERAGE), read(FORENSICS)]);

      expect(getForFeature).toHaveBeenCalledTimes(1);
    });
  });
});
