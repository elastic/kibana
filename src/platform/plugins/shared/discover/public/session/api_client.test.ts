/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createHttpFetchError } from '@kbn/core-http-browser-mocks';
import { httpServiceMock } from '@kbn/core/public/mocks';
import {
  DISCOVER_SESSION_API_BASE_PATH,
  DISCOVER_SESSION_API_VERSION,
  DISCOVER_SESSION_INTERNAL_API_BASE_PATH,
  DISCOVER_SESSION_INTERNAL_API_VERSION,
} from '../../common/constants';
import { createDiscoverSessionClient } from './api_client';

describe('Discover session API client', () => {
  const data = { title: 'Session', tabs: [] };
  const response = {
    id: 'session-id',
    data: { ...data, description: '' },
    meta: { managed: false },
  };

  it('creates a session with the expected body and API version', async () => {
    const http = httpServiceMock.createStartContract();
    const client = createDiscoverSessionClient(http);
    http.post.mockResolvedValue(response);

    await expect(client.create(data)).resolves.toBe(response);
    expect(http.post).toHaveBeenCalledWith(DISCOVER_SESSION_INTERNAL_API_BASE_PATH, {
      version: DISCOVER_SESSION_INTERNAL_API_VERSION,
      body: JSON.stringify(data),
    });
  });

  it('gets a session with the expected path and API version', async () => {
    const http = httpServiceMock.createStartContract();
    const client = createDiscoverSessionClient(http);
    http.get.mockResolvedValue({
      body: response,
      response: new Response(undefined, {
        headers: { 'kbn-resolve-outcome': 'exactMatch' },
      }),
    });

    await expect(client.get('session-id')).resolves.toEqual({
      ...response,
      resolve: {
        outcome: 'exactMatch',
        aliasTargetId: undefined,
        aliasPurpose: undefined,
      },
    });
    expect(http.get).toHaveBeenCalledWith(`${DISCOVER_SESSION_INTERNAL_API_BASE_PATH}/session-id`, {
      version: DISCOVER_SESSION_INTERNAL_API_VERSION,
      asResponse: true,
    });
  });

  it('upserts a session with the expected path, body, and API version', async () => {
    const http = httpServiceMock.createStartContract();
    const client = createDiscoverSessionClient(http);
    http.put.mockResolvedValue(response);

    await expect(client.upsert('session-id', data)).resolves.toBe(response);
    expect(http.put).toHaveBeenCalledWith(`${DISCOVER_SESSION_INTERNAL_API_BASE_PATH}/session-id`, {
      version: DISCOVER_SESSION_INTERNAL_API_VERSION,
      body: JSON.stringify(data),
    });
  });

  it('deletes a session with the expected path and API version', async () => {
    const http = httpServiceMock.createStartContract();
    const client = createDiscoverSessionClient(http);
    http.delete.mockResolvedValue(undefined);

    await expect(client.delete('session-id')).resolves.toBeUndefined();
    expect(http.delete).toHaveBeenCalledWith(
      `${DISCOVER_SESSION_INTERNAL_API_BASE_PATH}/session-id`,
      { version: DISCOVER_SESSION_INTERNAL_API_VERSION }
    );
  });

  it('searches sessions through the public route', async () => {
    const http = httpServiceMock.createStartContract();
    const client = createDiscoverSessionClient(http);
    const searchResponse = { data: [], meta: { page: 1, per_page: 50, total: 0 } };
    http.get.mockResolvedValue(searchResponse);

    await expect(client.search({ query: 'logs*', tags: ['tag-1'], perPage: 50 })).resolves.toBe(
      searchResponse
    );
    expect(http.get).toHaveBeenCalledWith(DISCOVER_SESSION_API_BASE_PATH, {
      version: DISCOVER_SESSION_API_VERSION,
      query: { query: 'logs*', tags: ['tag-1'], per_page: 50 },
    });

    await client.search({});
    expect(http.get).toHaveBeenLastCalledWith(DISCOVER_SESSION_API_BASE_PATH, {
      version: DISCOVER_SESSION_API_VERSION,
      query: {},
    });
  });

  it('uses the server error message when delete fails', async () => {
    const http = httpServiceMock.createStartContract();
    const client = createDiscoverSessionClient(http);
    http.delete.mockRejectedValue(
      createHttpFetchError(
        'Not Found',
        'Error',
        new Request('http://localhost'),
        new Response(undefined, { status: 404, statusText: 'Not Found' }),
        { message: 'A Discover session with ID [session-id] was not found.', statusCode: 404 }
      )
    );

    await expect(client.delete('session-id')).rejects.toMatchObject({
      message: 'A Discover session with ID [session-id] was not found.',
    });
  });

  it('converts a GET 404 into the error expected by Discover', async () => {
    const http = httpServiceMock.createStartContract();
    const client = createDiscoverSessionClient(http);
    http.get.mockRejectedValue(
      createHttpFetchError(
        'Not found',
        'NotFound',
        new Request('http://localhost'),
        new Response(undefined, { status: 404 })
      )
    );

    await expect(client.get('missing-session')).rejects.toMatchObject({
      savedObjectType: 'search',
      savedObjectId: 'missing-session',
    });
  });

  it('keeps a PUT 404 as a save error without creating a replacement', async () => {
    const http = httpServiceMock.createStartContract();
    const client = createDiscoverSessionClient(http);
    http.put.mockRejectedValue(
      createHttpFetchError(
        'Not found',
        'NotFound',
        new Request('http://localhost'),
        new Response(undefined, { status: 404 })
      )
    );

    await expect(client.upsert('deleted-session', data)).rejects.toMatchObject({
      message: 'Not found',
      response: { status: 404 },
    });
    expect(http.post).not.toHaveBeenCalled();
  });

  it('preserves GET errors that are not 404 responses', async () => {
    const http = httpServiceMock.createStartContract();
    const client = createDiscoverSessionClient(http);
    const error = new Error('Network error');
    http.get.mockRejectedValue(error);

    await expect(client.get('session-id')).rejects.toBe(error);
  });

  it('returns conflict resolution metadata from the GET response headers', async () => {
    const http = httpServiceMock.createStartContract();
    const client = createDiscoverSessionClient(http);
    http.get.mockResolvedValue({
      body: response,
      response: new Response(undefined, {
        headers: {
          'kbn-resolve-outcome': 'conflict',
          'kbn-resolve-alias-target-id': 'other-session',
          'kbn-resolve-purpose': 'savedObjectConversion',
        },
      }),
    });

    await expect(client.get('conflicting-session')).resolves.toEqual({
      ...response,
      resolve: {
        outcome: 'conflict',
        aliasTargetId: 'other-session',
        aliasPurpose: 'savedObjectConversion',
      },
    });
  });

  it('uses the server error message when get fails', async () => {
    const http = httpServiceMock.createStartContract();
    const client = createDiscoverSessionClient(http);
    http.get.mockRejectedValue(createBadRequestError());

    await expect(client.get('session-id')).rejects.toMatchObject({
      message: 'chart_interval must be a supported value',
    });
  });

  it('preserves the HTTP error without promoting its response body when create fails', async () => {
    const http = httpServiceMock.createStartContract();
    const client = createDiscoverSessionClient(http);
    const error = createBadRequestError();
    http.post.mockRejectedValue(error);

    const result = client.create(data);

    await expect(result).rejects.toThrow('Bad Request');
    await expect(result).rejects.toBe(error);
  });

  it('preserves the HTTP error without promoting its response body when PUT fails', async () => {
    const http = httpServiceMock.createStartContract();
    const client = createDiscoverSessionClient(http);
    const error = createBadRequestError();
    http.put.mockRejectedValue(error);

    const result = client.upsert('session-id', data);

    await expect(result).rejects.toThrow('Bad Request');
    await expect(result).rejects.toBe(error);
  });

  it('falls back to the HTTP error message when GET has no message body', async () => {
    const http = httpServiceMock.createStartContract();
    const client = createDiscoverSessionClient(http);
    const error = createHttpFetchError(
      'Internal Server Error',
      'Error',
      new Request('http://localhost'),
      new Response(undefined, { status: 500 })
    );
    http.get.mockRejectedValue(error);

    await expect(client.get('session-id')).rejects.toMatchObject({
      message: 'Internal Server Error',
      cause: error,
    });
  });
});

const createBadRequestError = () =>
  createHttpFetchError(
    'Bad Request',
    'Error',
    new Request('http://localhost'),
    new Response(undefined, { status: 400, statusText: 'Bad Request' }),
    { message: 'chart_interval must be a supported value', statusCode: 400 }
  );
