/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import type { TaskManagerStartContract } from '@kbn/task-manager-plugin/server';
import { CROSS_PROJECT_INDICES, LOCAL_INDICES, resolveIndices } from '../../../common/indices';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import { getRemoteSummariesSpan } from '../../services/sessions/remote_summaries_span';
import { getSummariesReach } from '../../services/sessions/summaries_reach';
import {
  getLocalSummariesReach,
  getSummariesReachFor,
  getViewAndScoreReaches,
} from './get_summaries_reach_for';

jest.mock('../../services/sessions/summaries_reach');
jest.mock('../../services/sessions/remote_summaries_span', () => ({
  ...jest.requireActual('../../services/sessions/remote_summaries_span'),
  getRemoteSummariesSpan: jest.fn(),
}));

const REACH = { until: 2_000, lagThresholdMs: 300_000, from: 1_000, summarizedFrom: null };
const taskManager = {} as TaskManagerStartContract;
const logger = loggingSystemMock.createLogger();

describe('getSummariesReachFor', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(getSummariesReach).mockResolvedValue(REACH);
  });

  it("is how far this cluster's summaries task reaches when only this cluster is searched", async () => {
    const getSessionsServices = jest.fn().mockResolvedValue({ taskManager });

    await expect(
      getSummariesReachFor({ indices: LOCAL_INDICES, getSessionsServices, logger })
    ).resolves.toBe(REACH);
    expect(getSummariesReach).toHaveBeenCalledWith(taskManager, logger);
  });

  it('is none when remote clusters are searched, without asking Task Manager', async () => {
    const getSessionsServices = jest.fn().mockResolvedValue({ taskManager });

    await expect(
      getSummariesReachFor({
        indices: resolveIndices(['eu-west']),
        getSessionsServices,
        logger,
      })
    ).resolves.toBeNull();
    expect(getSessionsServices).not.toHaveBeenCalled();
    expect(getSummariesReach).not.toHaveBeenCalled();
  });

  it('is none under cross-project search, which reads the summaries of the other projects too', async () => {
    const getSessionsServices = jest.fn().mockResolvedValue({ taskManager });

    await expect(
      getSummariesReachFor({ indices: CROSS_PROJECT_INDICES, getSessionsServices, logger })
    ).resolves.toBeNull();
    expect(getSessionsServices).not.toHaveBeenCalled();
    expect(getSummariesReach).not.toHaveBeenCalled();
  });
});

describe('getLocalSummariesReach', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(getSummariesReach).mockResolvedValue(REACH);
  });

  it("is how far this cluster's summaries task reaches, whatever clusters are searched", async () => {
    const getSessionsServices = jest.fn().mockResolvedValue({ taskManager });

    await expect(getLocalSummariesReach({ getSessionsServices, logger })).resolves.toBe(REACH);
    expect(getSummariesReach).toHaveBeenCalledWith(taskManager, logger);
  });
});

describe('getViewAndScoreReaches', () => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(getSummariesReach).mockResolvedValue(REACH);
  });

  it('gives both reaches when only this cluster is searched, without reading remote summaries', async () => {
    const getSessionsServices = jest.fn().mockResolvedValue({ taskManager });

    await expect(
      getViewAndScoreReaches({ indices: LOCAL_INDICES, esClient, getSessionsServices, logger })
    ).resolves.toEqual({ summaries: REACH, scoredSummaries: REACH });
    expect(getSummariesReach).toHaveBeenCalledTimes(1);
    expect(getRemoteSummariesSpan).not.toHaveBeenCalled();
  });

  it.each([
    ['remote clusters', resolveIndices(['eu-west'])],
    ['cross-project search', CROSS_PROJECT_INDICES],
  ])(
    'narrows the score to what the other summaries hold under %s, and gives none to the view',
    async (_, indices) => {
      const getSessionsServices = jest.fn().mockResolvedValue({ taskManager });
      jest.mocked(getRemoteSummariesSpan).mockResolvedValue({ from: 1_500, until: 1_800 });

      await expect(
        getViewAndScoreReaches({ indices, esClient, getSessionsServices, logger })
      ).resolves.toEqual({
        summaries: null,
        scoredSummaries: { ...REACH, from: 1_500, until: 1_800 },
      });
      expect(getRemoteSummariesSpan).toHaveBeenCalledWith(
        esClient,
        indices.browserSessions,
        logger
      );
    }
  );

  it('has no score reach when the other summaries cannot be read', async () => {
    const getSessionsServices = jest.fn().mockResolvedValue({ taskManager });
    jest.mocked(getRemoteSummariesSpan).mockResolvedValue(null);

    await expect(
      getViewAndScoreReaches({
        indices: resolveIndices(['eu-west']),
        esClient,
        getSessionsServices,
        logger,
      })
    ).resolves.toEqual({ summaries: null, scoredSummaries: null });
  });
});
