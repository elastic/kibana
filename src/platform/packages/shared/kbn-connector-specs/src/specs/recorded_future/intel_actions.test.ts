/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  API,
  describeLeanCases,
  httpError,
  mockClient,
  ok,
  parse,
  run,
  sentGetUrl,
} from './test_helpers';

describe('enrichIndicator', () => {
  const enrichment = {
    data: {
      entity: { id: 'ip:8.8.8.8', name: '8.8.8.8', type: 'IpAddress' },
      risk: { score: 5, evidenceDetails: [{ rule: 'Historical Botnet Traffic' }] },
      intelCard: 'https://app.recordedfuture.com/live/sc/entity/ip%3A8.8.8.8',
    },
  };

  it('requests the type route with the default fields and returns the enrichment', async () => {
    mockClient.get.mockResolvedValue(ok(enrichment));

    const result = await run('enrichIndicator', { type: 'ip', id: '8.8.8.8' });

    expect(sentGetUrl()).toBe(`${API}/v2/ip/8.8.8.8?fields=entity,risk,intelCard`);
    expect(result).toEqual(enrichment);
  });

  it('URL-encodes the indicator into one path segment and sends the chosen fields and metadata', async () => {
    mockClient.get.mockResolvedValue(ok(enrichment));

    await run('enrichIndicator', {
      type: 'url',
      id: 'https://example.com/a?b=1#c',
      fields: ['risk', 'sightings'],
      metadata: true,
    });

    expect(sentGetUrl()).toBe(
      `${API}/v2/url/https%3A%2F%2Fexample.com%2Fa%3Fb%3D1%23c?fields=risk,sightings&metadata=true`
    );
  });

  it('throws the vendor error for a missing module', async () => {
    mockClient.get.mockRejectedValue(httpError(403, { message: 'Missing API privileges' }));

    await expect(run('enrichIndicator', { type: 'hash', id: 'abc' })).rejects.toMatchObject({
      response: { status: 403 },
    });
  });
});

describe('searchDetectionRules', () => {
  it('nests the filters under filter and keeps paging at the top level', async () => {
    const page = { result: [{ id: 'doc:a1', rules: [{ content: 'title: x' }] }], count: 1 };
    mockClient.post.mockResolvedValue(ok(page));

    const result = await run('searchDetectionRules', {
      types: ['sigma', 'yara'],
      title: 'Cobalt Strike',
      created: { after: '2026-01-01T00:00:00Z' },
      limit: 5,
      offset: 'next-1',
    });

    expect(mockClient.post).toHaveBeenCalledWith(`${API}/detection-rule/search`, {
      filter: {
        types: ['sigma', 'yara'],
        title: 'Cobalt Strike',
        created: { after: '2026-01-01T00:00:00Z' },
      },
      limit: 5,
      offset: 'next-1',
    });
    expect(result).toEqual(page);
  });

  it('rejects a date that is not ISO 8601 before any request', async () => {
    await expect(
      run('searchDetectionRules', { updated: { before: 'yesterday' } })
    ).rejects.toThrow();
    expect(mockClient.post).not.toHaveBeenCalled();
  });
});

describe('fetchAnalystNotes', () => {
  it('sends the search body as given and returns the page with next_offset', async () => {
    const page = { data: [{ id: 'doc:1', attributes: { title: 'Note' } }], next_offset: 'n2' };
    mockClient.post.mockResolvedValue(ok(page));

    const result = await run('fetchAnalystNotes', {
      entity: 'idn:example.com',
      published: '-3d',
      serialization: 'min',
      limit: 20,
      from: 'n1',
    });

    expect(mockClient.post).toHaveBeenCalledWith(`${API}/analyst-note/search`, {
      entity: 'idn:example.com',
      published: '-3d',
      serialization: 'min',
      limit: 20,
      from: 'n1',
    });
    expect(result).toEqual(page);
  });

  it('accepts a limit of 25 and rejects 26 so a page stays under the response size limit', () => {
    expect(parse('fetchAnalystNotes', { limit: 25 }).success).toBe(true);
    const result = parse('fetchAnalystNotes', { limit: 26 });
    expect(result.success).toBe(false);
    expect(result.error?.issues).toEqual([
      expect.objectContaining({ code: 'too_big', maximum: 25, path: ['limit'] }),
    ]);
  });
});

describeLeanCases('enrichIndicator', [
  { input: { type: 'ip', id: 'x' }, valid: true },
  { input: { id: 'x' }, valid: false },
  { input: { type: '__not_in_enum__', id: 'x' }, valid: false },
  { input: { type: 'ip', id: '' }, valid: false },
]);

describeLeanCases('searchDetectionRules', [
  { input: {}, valid: true },
  { input: { types: ['__not_in_enum__'] }, valid: false },
  { input: { limit: 0 }, valid: false },
  { input: { limit: 'not-a-number' }, valid: false },
]);

describeLeanCases('fetchAnalystNotes', [
  { input: {}, valid: true },
  { input: { serialization: '__not_in_enum__' }, valid: false },
  { input: { limit: 0 }, valid: false },
  { input: { limit: 'not-a-number' }, valid: false },
]);
