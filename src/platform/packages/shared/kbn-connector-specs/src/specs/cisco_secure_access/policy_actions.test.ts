/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { API, LISTS_API, httpError, mockClient, page, parse, run } from './test_helpers';

const ENTRIES = `${LISTS_API}/42/destinations`;
const entry = (id: string, destination: string) => ({ id, destination, type: 'domain' });

describe('destination list actions', () => {
  it('listDestinationLists reads one page with page and limit', async () => {
    mockClient.get.mockResolvedValueOnce(page([{ id: 1, name: 'Block' }], 1));
    const result = await run('listDestinationLists', { page: 2, limit: 50 });
    expect(mockClient.get).toHaveBeenCalledWith(LISTS_API, { params: { page: 2, limit: 50 } });
    expect(result).toMatchObject({ data: [{ id: 1, name: 'Block' }], meta: { total: 1 } });
  });

  it('listDestinationLists reads one list by id', async () => {
    mockClient.get.mockResolvedValueOnce({ data: { status: { code: 200 }, data: { id: 42 } } });
    const result = await run('listDestinationLists', { destinationListId: 42 });
    expect(mockClient.get.mock.calls[0][0]).toBe(`${LISTS_API}/42`);
    expect(result).toEqual({ status: { code: 200 }, data: [{ id: 42 }] });
  });

  it('listDestinations reads one page of entries', async () => {
    mockClient.get.mockResolvedValueOnce(page([entry('9', 'a.example.com')], 1));
    const result = await run('listDestinations', { destinationListId: 42 });
    expect(mockClient.get).toHaveBeenCalledWith(ENTRIES, { params: { page: 1, limit: 100 } });
    expect(result).toMatchObject({ data: [entry('9', 'a.example.com')] });
  });

  it('listDestinations throws the vendor 404 for an unknown list', async () => {
    mockClient.get.mockRejectedValueOnce(httpError(404));
    await expect(run('listDestinations', { destinationListId: 42 })).rejects.toThrow(
      'status code 404'
    );
  });

  it('addDestination posts every value in one call and returns the Secure Access answer', async () => {
    const answer = { status: { code: 200 }, data: { id: 42, meta: { destinationCount: 2 } } };
    mockClient.post.mockResolvedValueOnce({ data: answer });
    const result = await run('addDestination', {
      destinationListId: 42,
      destinations: ['known.example.com', 'new.example.com'],
      comment: 'case 12',
    });
    expect(mockClient.get).not.toHaveBeenCalled();
    expect(mockClient.post).toHaveBeenCalledWith(ENTRIES, [
      { destination: 'known.example.com', comment: 'case 12' },
      { destination: 'new.example.com', comment: 'case 12' },
    ]);
    expect(result).toEqual(answer);
  });

  it('addDestination sends no comment key when none is given', async () => {
    mockClient.post.mockResolvedValueOnce({ data: { data: { id: 42 } } });
    await run('addDestination', { destinationListId: 42, destinations: ['1.2.3.4'] });
    expect(mockClient.post.mock.calls[0][1]).toEqual([{ destination: '1.2.3.4' }]);
  });

  it('addDestination throws the vendor 400 unchanged', async () => {
    mockClient.post.mockRejectedValueOnce(httpError(400, { message: 'invalid destination' }));
    await expect(
      run('addDestination', { destinationListId: 42, destinations: ['x'] })
    ).rejects.toMatchObject({
      response: { status: 400, data: { message: 'invalid destination' } },
    });
  });

  it('addDestination refuses an unknown input field', () => {
    const result = parse('addDestination', {
      destinationListId: 42,
      destinations: ['a'],
      type: 'x',
    });
    expect(result.error?.issues[0].code).toBe('unrecognized_keys');
  });

  it('addDestination takes at most 500 destinations and a comment of at most 1024 characters', () => {
    const input = (count: number, comment = 'c') =>
      parse('addDestination', {
        destinationListId: 42,
        destinations: Array.from({ length: count }, (_, i) => `d${i}.example.com`),
        comment,
      });
    expect(input(500, 'c'.repeat(1024)).success).toBe(true);
    expect(input(501).error?.issues).toEqual([
      expect.objectContaining({ code: 'too_big', maximum: 500, path: ['destinations'] }),
    ]);
    expect(input(1, 'c'.repeat(1025)).error?.issues).toEqual([
      expect.objectContaining({ code: 'too_big', maximum: 1024, path: ['comment'] }),
    ]);
  });

  it('removeDestination deletes the entry ids in one call and returns the Secure Access answer', async () => {
    const answer = { status: { code: 200 }, data: { id: 42 } };
    mockClient.delete.mockResolvedValueOnce({ data: answer });
    const result = await run('removeDestination', {
      destinationListId: 42,
      destinationIds: [7, 8],
    });
    expect(mockClient.get).not.toHaveBeenCalled();
    expect(mockClient.delete).toHaveBeenCalledWith(`${ENTRIES}/remove`, { data: [7, 8] });
    expect(result).toEqual(answer);
  });

  it('removeDestination takes 1 to 500 integer entry ids only', () => {
    const ids = (destinationIds: unknown) =>
      parse('removeDestination', { destinationListId: 42, destinationIds }).success;
    expect(ids(Array.from({ length: 500 }, (_, i) => i + 1))).toBe(true);
    expect(ids(Array.from({ length: 501 }, (_, i) => i + 1))).toBe(false);
    expect(ids([])).toBe(false);
    expect(ids(['7'])).toBe(false);
    expect(ids([1.5])).toBe(false);
    expect(parse('removeDestination', { destinationListId: 42, destinations: ['a'] }).success).toBe(
      false
    );
  });

  it('createDestinationList posts the list with the fixed fields and returns the Secure Access answer', async () => {
    const answer = { status: { code: 200 }, data: { id: 99 } };
    mockClient.post.mockResolvedValueOnce({ data: answer });
    const result = await run('createDestinationList', { name: 'soar-test-1', access: 'block' });
    expect(mockClient.get).not.toHaveBeenCalled();
    expect(mockClient.post).toHaveBeenCalledWith(LISTS_API, {
      name: 'soar-test-1',
      access: 'block',
      isGlobal: false,
      bundleTypeId: 2,
    });
    expect(result).toEqual(answer);
  });

  it('createDestinationList refuses the thirdparty_block access type', () => {
    expect(parse('createDestinationList', { name: 'a', access: 'thirdparty_block' }).success).toBe(
      false
    );
  });

  it('deleteDestinationList deletes the list and returns its id', async () => {
    mockClient.delete.mockResolvedValueOnce({ data: { status: { code: 200, text: 'OK' } } });
    const result = await run('deleteDestinationList', { destinationListId: 42 });
    expect(mockClient.delete.mock.calls[0][0]).toBe(`${LISTS_API}/42`);
    expect(result).toEqual({
      destinationListId: 42,
      deleted: true,
      status: { code: 200, text: 'OK' },
    });
  });

  it('deleteDestinationList throws the vendor 404 for a list that is gone', async () => {
    mockClient.delete.mockRejectedValueOnce(httpError(404));
    await expect(run('deleteDestinationList', { destinationListId: 42 })).rejects.toThrow(
      'status code 404'
    );
  });

  it('listAccessPolicies sends limit, offset and ruleName', async () => {
    mockClient.get.mockResolvedValueOnce({ data: { count: 1, results: [{ ruleId: 3 }] } });
    const result = await run('listAccessPolicies', { ruleName: 'Block' });
    expect(mockClient.get).toHaveBeenCalledWith(`${API}/policies/v2/rules`, {
      params: { limit: 10, offset: 0, ruleName: 'Block' },
    });
    expect(result).toEqual({ count: 1, results: [{ ruleId: 3 }] });
  });
});
