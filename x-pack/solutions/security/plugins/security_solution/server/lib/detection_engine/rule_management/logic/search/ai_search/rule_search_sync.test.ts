/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { rulesClientMock } from '@kbn/alerting-plugin/server/mocks';
import { getRuleMock } from '../../../../routes/__mocks__/request_responses';
import { getQueryRuleParams } from '../../../../rule_schema/mocks';
import { syncRuleSearch } from './rule_search_sync';

const SPACE_ID = 'default';

describe('syncRuleSearch', () => {
  const setup = () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    const rulesClient = rulesClientMock.create();
    const rule = { ...getRuleMock(getQueryRuleParams()), id: 'rule-1' };
    rulesClient.find.mockResolvedValue({ page: 1, perPage: 200, total: 1, data: [rule] });
    esClient.indices.exists.mockResolvedValue(true);
    esClient.get.mockResolvedValue({
      _index: '',
      _id: '',
      found: true,
      _seq_no: 1,
      _primary_term: 1,
    });
    esClient.mget.mockResolvedValue({
      docs: [{ _index: '', _id: 'rule:default:rule-1', found: false }],
    });
    esClient.bulk.mockResolvedValue({
      errors: false,
      took: 1,
      items: [{ index: { _index: '', _id: '', status: 201 } }],
    });
    esClient.deleteByQuery.mockResolvedValue({ deleted: 0 });
    return { esClient, rulesClient, logger: loggingSystemMock.createLogger() };
  };

  const rateLimitError = (retryAfterSeconds: number) =>
    Object.assign(new Error('Too many requests'), {
      meta: { statusCode: 429, headers: { 'retry-after': String(retryAfterSeconds) } },
    });

  it('deletes the documents of removed rules and marks the sync complete', async () => {
    const { esClient, rulesClient, logger } = setup();

    const result = await syncRuleSearch({
      spaceId: SPACE_ID,
      esClient,
      rulesClient,
      logger,
      rebuild: false,
    });

    expect(result).toEqual(expect.objectContaining({ completed: true, documentsWritten: 1 }));
    expect(esClient.deleteByQuery).toHaveBeenCalledTimes(1);
    expect(esClient.index).toHaveBeenCalledWith(
      expect.objectContaining({
        document: expect.objectContaining({ first_sync_complete: true }),
        if_seq_no: 1,
        if_primary_term: 1,
      })
    );
  });

  it('stops without the delete and the marker write when the run is cancelled during the last page', async () => {
    const { esClient, rulesClient, logger } = setup();
    const abortController = new AbortController();
    esClient.bulk.mockImplementation(async () => {
      abortController.abort();
      return { errors: false, took: 1, items: [{ index: { _index: '', _id: '', status: 201 } }] };
    });

    const result = await syncRuleSearch({
      spaceId: SPACE_ID,
      esClient,
      rulesClient,
      logger,
      rebuild: false,
      abortSignal: abortController.signal,
    });

    expect(result.completed).toBe(false);
    expect(esClient.deleteByQuery).not.toHaveBeenCalled();
    expect(esClient.index).not.toHaveBeenCalled();
  });

  it('does not delete the documents of a Rebuild that is cancelled before the delete', async () => {
    const { esClient, rulesClient, logger } = setup();
    const abortController = new AbortController();
    esClient.indices.exists.mockImplementation(async () => {
      abortController.abort();
      return true;
    });

    const result = await syncRuleSearch({
      spaceId: SPACE_ID,
      esClient,
      rulesClient,
      logger,
      rebuild: true,
      abortSignal: abortController.signal,
    });

    expect(result.completed).toBe(false);
    expect(esClient.deleteByQuery).not.toHaveBeenCalled();
    expect(esClient.index).not.toHaveBeenCalled();
  });

  it('waits at least as long as Retry-After asks', async () => {
    const { esClient, rulesClient, logger } = setup();
    esClient.bulk.mockRejectedValueOnce(rateLimitError(120));
    const sleep = jest.fn().mockResolvedValue(undefined);

    const result = await syncRuleSearch({
      spaceId: SPACE_ID,
      esClient,
      rulesClient,
      logger,
      rebuild: false,
      sleep,
    });

    expect(sleep).toHaveBeenCalledWith(expect.any(Number), undefined);
    expect(sleep.mock.calls[0][0]).toBeGreaterThanOrEqual(120_000);
    expect(result.completed).toBe(true);
  });

  it('stops between pages when Retry-After ends after the run times out', async () => {
    const { esClient, rulesClient, logger } = setup();
    esClient.bulk.mockRejectedValueOnce(rateLimitError(120));
    const sleep = jest.fn().mockResolvedValue(undefined);

    const result = await syncRuleSearch({
      spaceId: SPACE_ID,
      esClient,
      rulesClient,
      logger,
      rebuild: false,
      sleep,
      deadline: new Date(Date.now() + 60_000),
    });

    expect(sleep).not.toHaveBeenCalled();
    expect(result.completed).toBe(false);
    expect(esClient.deleteByQuery).not.toHaveBeenCalled();
    expect(esClient.index).not.toHaveBeenCalled();
  });

  it('does not mark the sync complete when a Rebuild changed the marker during the run', async () => {
    const { esClient, rulesClient, logger } = setup();
    esClient.index.mockRejectedValue(
      Object.assign(new Error('version conflict'), { meta: { statusCode: 409 } })
    );

    const result = await syncRuleSearch({
      spaceId: SPACE_ID,
      esClient,
      rulesClient,
      logger,
      rebuild: false,
    });

    expect(result.completed).toBe(true);
    expect(logger.info).toHaveBeenCalledWith(expect.stringContaining('a Rebuild was requested'));
  });
});
