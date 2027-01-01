/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { NotPortable } from './not_portable';
import type { RecordedCall } from './recording_client';
import { RESPONSE_PATH, recordingClient, responseValue } from './recording_client';

describe('recordingClient', () => {
  const setup = (quiet = false) => {
    const calls: RecordedCall[] = [];
    const reads = new Set<string>();
    return { calls, reads, client: recordingClient(calls, reads, quiet) };
  };

  it('records the method, URL, params, headers and body of each request', async () => {
    const { calls, client } = setup();
    await client.post('/things', { a: 1 }, { baseURL: 'https://x.test/api/', params: { q: 1 } });
    await client.get('https://y.test/z', { headers: { h: 'v' } });
    expect(calls).toEqual([
      {
        method: 'POST',
        url: 'https://x.test/api/things',
        params: { q: 1 },
        headers: undefined,
        data: { a: 1 },
      },
      {
        method: 'GET',
        url: 'https://y.test/z',
        params: undefined,
        headers: { h: 'v' },
        data: undefined,
      },
    ]);
  });

  it('records the body of a DELETE', async () => {
    const { calls, client } = setup();
    await client.delete('https://x.test/file', { data: { branch: 'main' } });
    expect(calls).toMatchObject([{ method: 'DELETE', data: { branch: 'main' } }]);
  });

  it('answers with a response that records what the handler reads', async () => {
    const { client, reads } = setup();
    const { data } = await client.get('https://x.test');
    const first = (data as { items: { map: (fn: () => void) => unknown[] } }).items.map(() => {});
    expect(first).toEqual([]);
    expect(reads).toEqual(new Set(['data.items']));
    expect((data as { a: { b: object } }).a.b).toBeDefined();
    expect(reads).toContain('data.a.b');
  });

  it('stops a handler that keeps making requests', async () => {
    const { client } = setup();
    for (let index = 0; index < 5; index++) {
      await client.get('https://x.test');
    }
    expect(() => client.get('https://x.test')).toThrow(NotPortable);
  });

  it('builds the URI of a request config', () => {
    const { client } = setup();
    expect(
      client.getUri({ baseURL: 'https://x.test', url: '/a', params: { q: 'b', n: undefined } })
    ).toBe('https://x.test/a?q=b');
  });
});

describe('responseValue', () => {
  it('hides a vendor error from the quiet response, and tells its path', () => {
    const reads = new Set<string>();
    const loud = responseValue(reads, 'data', false) as { error: object };
    const quiet = responseValue(reads, 'data', true) as { error?: object };
    expect(loud.error).toBeDefined();
    expect(quiet.error).toBeUndefined();
    expect((loud.error as unknown as Record<symbol, string>)[RESPONSE_PATH]).toBe('data.error');
  });

  it('is empty to iterate, and reads as text or as zero', () => {
    const value = responseValue(new Set(), 'data', false) as unknown as Iterable<unknown>;
    expect([...value]).toEqual([]);
    expect(`${value as unknown as string}`).toBe('kbnresponse');
    expect(Number(value)).toBe(0);
  });
});
