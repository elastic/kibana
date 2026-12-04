/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock, savedObjectsClientMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import {
  makeCase,
  makeObservablePreviewResponse,
  stubExistingCaseMirrors,
} from '../__test_helpers__';
import { CasesAnalyticsV2Writer } from '../writer';
import { reconcileObservablePreviews } from './observable_previews';

const setup = () => {
  const es = elasticsearchServiceMock.createElasticsearchClient();
  const client = savedObjectsClientMock.create();
  stubExistingCaseMirrors(es, client);
  const writer = new CasesAnalyticsV2Writer({
    esClient: es,
    savedObjectsClient: client,
    logger: loggerMock.create(),
    maxRetries: 0,
  });
  const shards = { total: 1, successful: 1, failed: 0, skipped: 0 };
  const hit = {
    _index: '.cases',
    _id: 'case-1',
    sort: ['case-1'],
    _source: { space_id: 'default' },
  };
  es.search.mockResponse({ took: 1, timed_out: false, _shards: shards, hits: { hits: [hit] } });
  es.bulk.mockResponse({ errors: false, items: [], took: 1 });
  return { es, client, writer, shards };
};

describe('standalone preview repair', () => {
  it('repairs drift without a parent edit, preserves its stored total and skips unchanged previews', async () => {
    const { es, client, writer } = setup();
    const parent = makeCase('case-1');
    parent.attributes.total_observables = 13;
    client.bulkGet.mockResolvedValue({ saved_objects: [parent] });
    client.search.mockResolvedValue(makeObservablePreviewResponse([{ 'case-1': ['old'] }]));
    const signal = new AbortController().signal;
    await reconcileObservablePreviews(es, writer, 'earlier-case', signal);
    const old = es.bulk.mock.calls[0][0]?.operations?.[1];
    expect(old).toMatchObject({
      case: { observables: { domain: ['old'] }, total_observables: 13 },
    });
    es.mget.mockResponse({
      docs: [
        {
          _index: '.cases',
          _id: parent.id,
          _seq_no: 12,
          _primary_term: 1,
          found: true,
          _source: old,
        },
      ],
    });
    await reconcileObservablePreviews(es, writer, undefined, signal);
    expect(es.bulk).toHaveBeenCalledTimes(1);
    client.search.mockResolvedValue(makeObservablePreviewResponse());
    await reconcileObservablePreviews(es, writer, undefined, signal);
    expect(es.bulk.mock.calls[1][0]?.operations?.[1]).toMatchObject({
      observable_preview_hash: 'none',
      case: { total_observables: 13, observables: undefined },
    });
    expect(es.search.mock.calls[0][0]).toMatchObject({
      search_after: ['earlier-case'],
      query: { bool: { must_not: { term: { observable_preview_hash: 'none' } } } },
    });
  });

  it('does not advance or write on a partial search', async () => {
    const { es, writer, shards } = setup();
    es.search.mockResponse({ took: 1, timed_out: true, _shards: shards, hits: { hits: [] } });
    await expect(
      reconcileObservablePreviews(es, writer, undefined, new AbortController().signal)
    ).rejects.toThrow('Incomplete');
    expect(es.bulk).not.toHaveBeenCalled();
  });
});
