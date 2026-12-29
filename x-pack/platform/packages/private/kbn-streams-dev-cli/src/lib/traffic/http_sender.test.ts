/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { NO_RESPONSE_STATUS, isAccepted, postToIngest } from './http_sender';

jest.mock('timers/promises', () => ({ setTimeout: jest.fn(async () => undefined) }));

const REQUEST = {
  url: 'http://localhost:14318/sources/otlp/shop-telemetry/v1/logs',
  body: JSON.stringify({ resourceLogs: [] }),
  headers: { 'content-type': 'application/json' },
};
const AUTH = { apiKey: 'a2V5', projectId: 'dev' };

const respond = (status: number, body: unknown = {}): Response =>
  new Response(status === 204 ? null : JSON.stringify(body), { status });

describe('postToIngest', () => {
  const fetchMock = jest.spyOn(globalThis, 'fetch');

  afterEach(() => fetchMock.mockReset());

  it("posts the body as it is, with the request's headers, the API key and the project id", async () => {
    fetchMock.mockResolvedValueOnce(respond(200, { partialSuccess: {} }));

    const result = await postToIngest(REQUEST, AUTH);

    expect(result).toEqual({ status: 200, body: '{"partialSuccess":{}}' });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(REQUEST.url);
    expect(init).toMatchObject({
      method: 'POST',
      body: REQUEST.body,
      headers: {
        'content-type': 'application/json',
        authorization: 'ApiKey a2V5',
        'x-elastic-project-id': 'dev',
      },
    });
  });

  it('sends binary bodies untouched', async () => {
    fetchMock.mockResolvedValueOnce(respond(204));
    const body = Uint8Array.from([1, 2, 3]);

    const result = await postToIngest({ ...REQUEST, body }, AUTH);

    expect(result.status).toBe(204);
    expect(fetchMock.mock.calls[0][1]?.body).toBe(body);
  });

  it('retries the statuses that mean "try again"', async () => {
    fetchMock
      .mockResolvedValueOnce(respond(503, { message: 'source validation unavailable' }))
      .mockResolvedValueOnce(respond(429))
      .mockResolvedValueOnce(respond(200));

    expect((await postToIngest(REQUEST, AUTH)).status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it.each([400, 401, 403])('does not retry %s, and passes on the reason', async (status) => {
    fetchMock.mockResolvedValueOnce(respond(status, { message: 'no' }));

    expect(await postToIngest(REQUEST, AUTH)).toMatchObject({ status, error: 'no' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('gives up after five attempts when nothing answers', async () => {
    fetchMock.mockRejectedValue(
      new TypeError('fetch failed', {
        cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }),
      })
    );

    const result = await postToIngest(REQUEST, AUTH);

    expect(result).toMatchObject({ status: NO_RESPONSE_STATUS, error: 'ECONNREFUSED' });
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it('tries as often as the caller asks', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));

    await postToIngest(REQUEST, { ...AUTH, attempts: 1 });

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('isAccepted', () => {
  it('counts every 2xx: OTLP and bulk answer 200, remote write 204', () => {
    expect([200, 204, 400, 401, NO_RESPONSE_STATUS].map(isAccepted)).toEqual([
      true,
      true,
      false,
      false,
      false,
    ]);
  });
});
