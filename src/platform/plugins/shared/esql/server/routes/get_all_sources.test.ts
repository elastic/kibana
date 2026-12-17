/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { coreMock, httpServerMock, httpServiceMock } from '@kbn/core/server/mocks';
import { Subject } from 'rxjs';
import { EsqlService } from '@kbn/esql-server-utils';
import { registerGetSourcesRoute } from './get_all_sources';

jest.mock('@kbn/esql-server-utils');

describe('sources HTTP cache', () => {
  const sources = [{ name: 'logs', hidden: false }];
  const getAllIndices = jest.mocked(EsqlService.prototype.getAllIndices);

  const setup = (headers: Record<string, string> = { 'user-hash': 'user-a' }) => {
    const router = httpServiceMock.createRouter();
    registerGetSourcesRoute(router, coreMock.createPluginInitializerContext());
    const handler = router.get.mock.calls[0][1];
    const aborted$ = new Subject<void>();
    const request = httpServerMock.createKibanaRequest({
      params: { scope: 'all' },
      query: { projectRouting: '_alias:production' },
      headers,
    });
    Object.defineProperty(request, 'events', { value: { ...request.events, aborted$ } });
    const response = httpServerMock.createResponseFactory();
    const context = { core: Promise.resolve(coreMock.createRequestHandlerContext()) };
    return { aborted$, response, run: () => handler(context, request, response) };
  };

  beforeEach(() => {
    jest.clearAllMocks();
    getAllIndices.mockResolvedValue(sources);
  });

  it('returns a private, bounded cache entry partitioned by user', async () => {
    const { run, response } = setup();
    await run();
    expect(getAllIndices).toHaveBeenCalledWith('all', '_alias:production', expect.any(AbortSignal));
    expect(response.ok).toHaveBeenCalledWith({
      body: JSON.stringify(sources),
      headers: {
        'content-type': 'application/json',
        etag: expect.stringMatching(/^[a-f0-9]{64}$/),
        vary: 'accept-encoding, user-hash',
        'cache-control': 'private, max-age=15, stale-while-revalidate=45',
      },
    });
  });

  it.each(['', '-gzip', '-br'])('revalidates unchanged results (%s) with 304', async (suffix) => {
    const first = setup();
    await first.run();
    const headers = first.response.ok.mock.calls[0][0]?.headers;
    const second = setup({
      'user-hash': 'user-a',
      'if-none-match': `"other", W/"${headers?.etag}${suffix}"`,
    });
    await second.run();
    expect(second.response.notModified).toHaveBeenCalledWith({ headers });
    expect(second.response.ok).not.toHaveBeenCalled();
    expect(getAllIndices).toHaveBeenCalledTimes(2);
  });

  it('returns new data when the result changes', async () => {
    const first = setup();
    await first.run();
    const etag = first.response.ok.mock.calls[0][0]?.headers?.etag;
    getAllIndices.mockResolvedValue([...sources, { name: 'new-lookup', hidden: false }]);
    const second = setup({ 'user-hash': 'user-a', 'if-none-match': String(etag) });
    await second.run();
    expect(second.response.notModified).not.toHaveBeenCalled();
    expect(second.response.ok.mock.calls[0][0]?.headers?.etag).not.toBe(etag);
  });

  it('does not enable caching without a user hash', async () => {
    const { run, response } = setup({});
    await run();
    expect(response.ok).toHaveBeenCalledWith({ body: sources });
  });

  it('does not cache failures', async () => {
    const error = new Error('Elasticsearch unavailable');
    getAllIndices.mockRejectedValueOnce(error);
    const { run, response } = setup();
    await expect(run()).rejects.toThrow(error);
    expect(response.ok).not.toHaveBeenCalled();
    expect(response.notModified).not.toHaveBeenCalled();
  });

  it('does not cache a result if the request was aborted', async () => {
    const { run, response, aborted$ } = setup();
    getAllIndices.mockImplementationOnce(async () => {
      aborted$.next();
      return sources;
    });
    await run();
    expect(response.custom).toHaveBeenCalledWith({
      statusCode: 499,
      body: { message: 'Client closed request' },
    });
    expect(response.ok).not.toHaveBeenCalled();
    expect(response.notModified).not.toHaveBeenCalled();
  });
});
