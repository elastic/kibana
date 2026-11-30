/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServiceMock } from '@kbn/core-http-browser-mocks';
import {
  fetchObjectInsights,
  fetchProviderObjects,
  fetchProviders,
  getErrorMessage,
} from './insights_client';

describe('insights client', () => {
  const http = httpServiceMock.createStartContract();

  beforeEach(() => {
    http.get.mockReset();
    http.get.mockResolvedValue({});
  });

  it('fetches the provider list', async () => {
    const { signal } = new AbortController();
    const response = { providers: [] };
    http.get.mockResolvedValueOnce(response);

    await expect(fetchProviders(http, { signal })).resolves.toBe(response);
    expect(http.get).toHaveBeenCalledWith('/internal/change_history_insights/providers', {
      signal,
    });
  });

  it('searches provider objects with an encoded provider id', async () => {
    await fetchProviderObjects(http, {
      providerId: 'a/b c',
      search: 'cpu',
      size: 5,
    });

    expect(http.get).toHaveBeenCalledWith(
      '/internal/change_history_insights/providers/a%2Fb%20c/objects',
      { query: { search: 'cpu', size: 5 }, signal: undefined }
    );
  });

  it('fetches object insights with encoded ids, limit, and signal', async () => {
    const { signal } = new AbortController();

    await fetchObjectInsights(http, {
      providerId: 'alerting-v2-rule',
      objectId: 'rule/1?x',
      limit: 5,
      signal,
    });

    expect(http.get).toHaveBeenCalledWith(
      '/internal/change_history_insights/providers/alerting-v2-rule/objects/rule%2F1%3Fx',
      { query: { limit: 5 }, signal }
    );
  });

  describe('getErrorMessage', () => {
    const httpError = (body: object | undefined): Error =>
      Object.assign(new Error('Forbidden'), { request: {}, body });

    it('prefers the server message from the response body', () => {
      expect(getErrorMessage(httpError({ message: 'Missing privileges for rule' }))).toBe(
        'Missing privileges for rule'
      );
    });

    it('falls back to the error message', () => {
      expect(getErrorMessage(httpError(undefined))).toBe('Forbidden');
      expect(getErrorMessage(new Error('Network down'))).toBe('Network down');
    });
  });
});
