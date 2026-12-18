/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import { coreMock, httpServerMock, httpServiceMock } from '@kbn/core/server/mocks';
import type { RequestHandler } from '@kbn/core/server';
import { kibanaResponseFactory } from '@kbn/core/server';

import { handleEsError } from '../../../shared_imports';
import { registerListDatabaseRoute } from './list';

const createEsResponseError = (statusCode: number) =>
  new errors.ResponseError({
    statusCode,
    body: { error: { type: 'resource_not_found_exception', reason: 'not found' } },
    headers: {},
    meta: {
      context: null,
      name: 'elasticsearch-js',
      request: {
        params: { method: 'GET', path: '/_ingest/ip_location/database' },
        options: {},
        id: 1,
      },
      connection: null,
      attempts: 0,
      aborted: false,
    },
    warnings: [],
  });

describe('[Ingest Pipelines API] List GeoIP databases', () => {
  let routeHandler: RequestHandler;
  let context: ReturnType<typeof coreMock.createCustomRequestHandlerContext>;

  const callRoute = () =>
    routeHandler(context, httpServerMock.createKibanaRequest(), kibanaResponseFactory);

  const getEsClient = async () => (await context.core).elasticsearch.client.asCurrentUser;

  beforeEach(() => {
    const router = httpServiceMock.createRouter();
    registerListDatabaseRoute({
      router,
      config: { isSecurityEnabled: () => true, enableManageProcessors: true },
      lib: { handleEsError },
    });
    routeHandler = router.get.mock.calls[0][1];

    context = coreMock.createCustomRequestHandlerContext({});
  });

  it('returns the databases sorted by name', async () => {
    (await getEsClient()).ingest.getGeoipDatabase.mockResponseOnce({
      databases: [
        {
          id: 'ipinfo-asn',
          version: 1,
          modified_date_millis: 1,
          database: { name: 'asn', ipinfo: {} },
        },
        {
          id: 'maxmind-anonymous-ip',
          version: 1,
          modified_date_millis: 1,
          database: { name: 'GeoIP2-Anonymous-IP', maxmind: { account_id: '123456' } },
        },
      ],
    });

    const response = await callRoute();

    expect(response.status).toBe(200);
    expect(response.payload).toEqual([
      { id: 'maxmind-anonymous-ip', name: 'GeoIP2-Anonymous-IP', type: 'maxmind' },
      { id: 'ipinfo-asn', name: 'asn', type: 'ipinfo' },
    ]);
  });

  it('returns an empty list when Elasticsearch responds 404 because there are no databases', async () => {
    (await getEsClient()).ingest.getGeoipDatabase.mockRejectedValueOnce(createEsResponseError(404));

    const response = await callRoute();

    expect(response.status).toBe(200);
    expect(response.payload).toEqual([]);
  });

  it('forwards other Elasticsearch errors', async () => {
    (await getEsClient()).ingest.getGeoipDatabase.mockRejectedValueOnce(createEsResponseError(403));

    const response = await callRoute();

    expect(response.status).toBe(403);
  });
});
