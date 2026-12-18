/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors, type estypes } from '@elastic/elasticsearch';
import { elasticsearchClientMock } from '@kbn/core-elasticsearch-client-server-mocks';
import {
  getPartialUpdateResult,
  getUpdatedAlertIds,
  recoverPartialUpdate,
} from './partial_alerts_update';

const getResult = (
  overrides: Partial<estypes.UpdateByQueryResponse> = {}
): estypes.UpdateByQueryResponse => ({
  total: 3,
  updated: 2,
  noops: 0,
  version_conflicts: 0,
  failures: [
    {
      index: '.internal.alerts-security.alerts-default-000002',
      id: 'alert-3',
      status: 403,
      cause: { type: 'cluster_block_exception', reason: 'index blocked' },
    },
  ],
  ...overrides,
});

const getResponseError = (body: unknown, statusCode = 403) =>
  new errors.ResponseError(elasticsearchClientMock.createApiResponse({ statusCode, body }));

describe('getPartialUpdateResult', () => {
  it('returns the result when a part of the alerts changed', () => {
    const result = getResult();

    expect(getPartialUpdateResult(getResponseError(result))).toEqual(result);
  });

  it('returns undefined when no alert changed', () => {
    // A success response is correct only when a part of the alerts did change.
    expect(getPartialUpdateResult(getResponseError(getResult({ updated: 0 })))).toBeUndefined();
  });

  it('returns undefined for an error that has no update result', () => {
    const notFound = getResponseError({ error: { type: 'index_not_found_exception' } }, 404);

    expect(getPartialUpdateResult(notFound)).toBeUndefined();
    expect(getPartialUpdateResult(new Error('socket hang up'))).toBeUndefined();
  });
});

describe('recoverPartialUpdate', () => {
  it('throws again an error that is not a partial update', () => {
    const error = new Error('socket hang up');

    expect(() => recoverPartialUpdate(error)).toThrow(error);
  });
});

describe('getUpdatedAlertIds', () => {
  const candidateIds = ['alert-1', 'alert-2', 'alert-3'];

  it('returns all the alerts when the update has no failures', () => {
    expect(getUpdatedAlertIds(getResult({ updated: 3, failures: [] }), candidateIds)).toEqual(
      candidateIds
    );
  });

  it('leaves out the failed alerts when Elasticsearch processed all the alerts', () => {
    expect(getUpdatedAlertIds(getResult(), candidateIds)).toEqual(['alert-1', 'alert-2']);
  });

  it('returns no alert when Elasticsearch stopped before all the alerts', () => {
    // The alerts after the failed group are not updated and are not in `failures`, so the
    // function cannot know which of the other alerts changed.
    expect(getUpdatedAlertIds(getResult({ total: 2000 }), candidateIds)).toEqual([]);
  });

  it('counts skipped alerts as processed', () => {
    const result = getResult({ total: 5, noops: 1, version_conflicts: 1 });

    expect(getUpdatedAlertIds(result, candidateIds)).toEqual(['alert-1', 'alert-2']);
  });
});
