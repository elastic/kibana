/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { API, describeLeanCases, httpError, mockClient, ok, parse, run } from './test_helpers';

const entityAt = (index: number) => ({
  entity: { id: `ip:192.0.2.${index}`, type: 'IpAddress', name: `192.0.2.${index}` },
  status: 'ready',
  added: '2026-01-01T00:00:00Z',
});

describe('searchLists', () => {
  it('posts the name, type and limit and returns the lists', async () => {
    const lists = [{ id: 'report:P6LnLw', name: 'SOC block list', type: 'ip' }];
    mockClient.post.mockResolvedValue(ok(lists));

    const result = await run('searchLists', { name: 'block', type: 'ip', limit: 100 });

    expect(mockClient.post).toHaveBeenCalledWith(`${API}/list/search`, {
      name: 'block',
      type: 'ip',
      limit: 100,
    });
    expect(result).toEqual(lists);
  });

  it('rejects a limit above 100', () => {
    expect(parse('searchLists', { limit: 101 }).success).toBe(false);
  });
});

describe('getListEntities', () => {
  it('returns every entity of the list with the total, without a cap', async () => {
    const all = Array.from({ length: 1500 }, (_, index) => entityAt(index % 250));
    mockClient.get.mockResolvedValue(ok(all));

    const result = await run('getListEntities', { listId: 'report:P6LnLw' });

    expect(mockClient.get).toHaveBeenCalledWith(`${API}/list/report%3AP6LnLw/entities`);
    expect(mockClient.get).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ total: 1500, entities: all });
  });

  it('fails with a clear error when the answer is not a list', async () => {
    mockClient.get.mockResolvedValue(ok({ message: 'unexpected' }));

    await expect(run('getListEntities', { listId: 'report:P6LnLw' })).rejects.toThrow(
      'Recorded Future answered the list entities request without a list'
    );
  });

  it('throws the vendor error for an unknown list', async () => {
    mockClient.get.mockRejectedValue(httpError(404, { message: 'List not found' }));

    await expect(run('getListEntities', { listId: 'report:none' })).rejects.toMatchObject({
      response: { status: 404 },
    });
  });
});

describe('list id in the URL path', () => {
  it.each(['.', '..', ' .. '])('rejects the dot segment %j with its own message', (listId) => {
    const result = parse('getListEntities', { listId });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0].message).toBe('Must not be . or ..');
  });

  it('rejects a blank list id as too short', () => {
    const result = parse('getListEntities', { listId: '   ' });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0].code).toBe('too_small');
  });

  it('trims a padded list id before it goes into the path', async () => {
    mockClient.get.mockResolvedValue(ok([]));

    await run('getListEntities', { listId: '  report:P6LnLw  ' });

    expect(mockClient.get).toHaveBeenCalledWith(`${API}/list/report%3AP6LnLw/entities`);
  });
});

describe('addEntityToList', () => {
  it('adds an entity by id with its context', async () => {
    mockClient.post.mockResolvedValue(ok({ result: 'added' }));
    const context = { annotation: 'Blocked by SOC, case 1234' };

    const result = await run('addEntityToList', {
      listId: 'report:P6LnLw',
      entityId: 'ip:192.0.2.10',
      context,
    });

    expect(mockClient.post).toHaveBeenCalledWith(`${API}/list/report%3AP6LnLw/entity/add`, {
      entity: { id: 'ip:192.0.2.10' },
      context,
    });
    expect(result).toEqual({ result: 'added' });
  });

  it('adds an entity by type and name without a context', async () => {
    mockClient.post.mockResolvedValue(ok({ result: 'unchanged' }));

    const result = await run('addEntityToList', {
      listId: 'report:P6LnLw',
      entityType: 'InternetDomainName',
      entityName: 'example.com',
    });

    expect(mockClient.post).toHaveBeenCalledWith(`${API}/list/report%3AP6LnLw/entity/add`, {
      entity: { type: 'InternetDomainName', name: 'example.com' },
    });
    expect(result).toEqual({ result: 'unchanged' });
  });

  it.each([
    [{}, false],
    [{ entityId: 'ip:1.2.3.4', entityType: 'IpAddress', entityName: '1.2.3.4' }, false],
    [{ entityType: 'IpAddress' }, false],
    [{ entityName: '1.2.3.4' }, false],
    [{ entityType: 'Hash', entityName: 'abc' }, true],
  ])('accepts exactly one entity form: %j', (entity, valid) => {
    expect(parse('addEntityToList', { listId: 'report:P6LnLw', ...entity }).success).toBe(valid);
  });

  it('rejects a context that serializes beyond 10000 characters', () => {
    const input = { listId: 'report:P6LnLw', entityId: 'ip:192.0.2.10' };
    // {"a":"..."} adds 8 characters around the value
    const atLimit = { a: 'x'.repeat(9992) };
    const overLimit = { a: 'x'.repeat(9993) };
    expect(JSON.stringify(atLimit)).toHaveLength(10000);
    expect(parse('addEntityToList', { ...input, context: atLimit }).success).toBe(true);
    const rejected = parse('addEntityToList', { ...input, context: overLimit });
    expect(rejected.success).toBe(false);
    expect(rejected.error?.issues.map(({ message }) => message)).toEqual([
      'addEntityToList context is too large: at most 10,000 characters as JSON',
    ]);
  });

  it('throws the vendor error when rate limited, after one request', async () => {
    mockClient.post.mockRejectedValue(httpError(429, { message: 'Too many requests' }));

    await expect(
      run('addEntityToList', { listId: 'report:P6LnLw', entityId: 'ip:192.0.2.10' })
    ).rejects.toMatchObject({ response: { status: 429 } });
    expect(mockClient.post).toHaveBeenCalledTimes(1);
  });
});

describe('removeEntityFromList', () => {
  it('removes an entity by id and returns the vendor result', async () => {
    mockClient.post.mockResolvedValue(ok({ result: 'removed' }));

    const result = await run('removeEntityFromList', {
      listId: 'report:P6LnLw',
      entityId: 'ip:192.0.2.10',
    });

    expect(mockClient.post).toHaveBeenCalledWith(`${API}/list/report%3AP6LnLw/entity/remove`, {
      entity: { id: 'ip:192.0.2.10' },
    });
    expect(result).toEqual({ result: 'removed' });
  });
});

describe('list changes that are already in place', () => {
  it('returns unchanged when the entity is already on the list, on every repeat call', async () => {
    mockClient.post.mockResolvedValue(ok({ result: 'unchanged' }));
    const input = { listId: 'report:P6LnLw', entityId: 'ip:192.0.2.10' };

    const first = await run('addEntityToList', input);
    const second = await run('addEntityToList', input);

    expect(first).toEqual({ result: 'unchanged' });
    expect(second).toEqual({ result: 'unchanged' });
    expect(mockClient.post).toHaveBeenCalledTimes(2);
    expect(mockClient.post).toHaveBeenNthCalledWith(
      2,
      'https://api.recordedfuture.com/list/report%3AP6LnLw/entity/add',
      { entity: { id: 'ip:192.0.2.10' } }
    );
  });

  it('returns unchanged when the entity to remove is not on the list, on every repeat call', async () => {
    mockClient.post.mockResolvedValue(ok({ result: 'unchanged' }));
    const input = { listId: 'report:P6LnLw', entityType: 'IpAddress', entityName: '192.0.2.10' };

    await run('removeEntityFromList', input);
    const second = await run('removeEntityFromList', input);

    expect(second).toEqual({ result: 'unchanged' });
    expect(mockClient.post).toHaveBeenNthCalledWith(
      2,
      'https://api.recordedfuture.com/list/report%3AP6LnLw/entity/remove',
      { entity: { type: 'IpAddress', name: '192.0.2.10' } }
    );
  });

  it('throws a 404 for an unknown list instead of reporting the removal as done', async () => {
    mockClient.post.mockRejectedValue(httpError(404, { message: 'List not found' }));

    await expect(
      run('removeEntityFromList', { listId: 'report:missing', entityId: 'ip:192.0.2.10' })
    ).rejects.toMatchObject({ response: { status: 404 } });
    expect(mockClient.post).toHaveBeenCalledTimes(1);
  });
});

describeLeanCases('searchLists', [
  { input: {}, valid: true },
  { input: { type: '__not_in_enum__' }, valid: false },
  { input: { limit: 0 }, valid: false },
  { input: { limit: 'not-a-number' }, valid: false },
]);

describeLeanCases('getListEntities', [
  { input: { listId: 'x' }, valid: true },
  { input: {}, valid: false },
  { input: { listId: '' }, valid: false },
]);

// The generated accept cases gave no entity; the actions need exactly one entity form.
describeLeanCases('addEntityToList', [
  { input: { listId: 'x', entityId: 'ip:192.0.2.10' }, valid: true },
  { input: {}, valid: false },
  { input: { listId: '', entityId: 'ip:192.0.2.10' }, valid: false },
  {
    input: { listId: 'x', entityType: '__not_in_enum__', entityName: 'x' },
    valid: false,
  },
]);

describeLeanCases('removeEntityFromList', [
  {
    input: { listId: 'x', entityId: 'ip:192.0.2.10' },
    valid: true,
  },
  { input: {}, valid: false },
  {
    input: { listId: '', entityId: 'ip:192.0.2.10' },
    valid: false,
  },
  {
    input: { listId: 'x', entityType: '__not_in_enum__', entityName: 'x' },
    valid: false,
  },
]);
