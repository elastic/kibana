/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { withAbortSignal } from './with_abort_signal';

describe('withAbortSignal', () => {
  const setup = () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    const { signal } = new AbortController();
    return { esClient, signal, wrapped: withAbortSignal(esClient, signal) };
  };

  it('passes the signal to search requests, keeping the other request options', async () => {
    const { esClient, signal, wrapped } = setup();

    await wrapped.search({ index: 'idx' }, { requestTimeout: 1000 });

    expect(esClient.search).toHaveBeenCalledWith(
      { index: 'idx' },
      { requestTimeout: 1000, signal }
    );
  });

  it('passes the signal to msearch requests without options', async () => {
    const { esClient, signal, wrapped } = setup();

    await wrapped.msearch({ searches: [] });

    expect(esClient.msearch).toHaveBeenCalledWith({ searches: [] }, { signal });
  });

  it('leaves the other methods untouched', async () => {
    const { esClient, wrapped } = setup();

    await wrapped.count({ index: 'idx' });

    expect(esClient.count).toHaveBeenCalledWith({ index: 'idx' });
  });
});
