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
const fullPage = (offset: number) =>
  Array.from({ length: 100 }, (_, i) => entry(String(offset + i), `d${offset + i}.example.com`));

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

  it('listDestinationLists finds a list by exact name, case-insensitive, across pages', async () => {
    mockClient.get
      .mockResolvedValueOnce(
        page([...fullPage(0).map((e) => ({ ...e, name: e.destination }))], 101)
      )
      .mockResolvedValueOnce(page([{ id: 7, name: 'SOAR Block' }], 101));
    const result = await run('listDestinationLists', { name: 'soar block' });
    expect(mockClient.get.mock.calls.map(([, c]) => c.params.page)).toEqual([1, 2]);
    expect(result).toEqual({
      data: [{ id: 7, name: 'SOAR Block' }],
      count: 1,
      pagesScanned: 2,
      complete: true,
    });
  });

  it('listDestinationLists by name reads every page and returns every match', async () => {
    const otherLists = fullPage(1)
      .slice(0, 99)
      .map((e) => ({ id: Number(e.id), name: e.destination }));
    mockClient.get
      .mockResolvedValueOnce(page([{ id: 1, name: 'Dup' }, ...otherLists], 101))
      .mockResolvedValueOnce(page([{ id: 200, name: 'DUP' }], 101));
    const result = await run('listDestinationLists', { name: 'dup' });
    expect(result).toEqual({
      data: [
        { id: 1, name: 'Dup' },
        { id: 200, name: 'DUP' },
      ],
      count: 2,
      pagesScanned: 2,
      complete: true,
    });
  });

  it('listDestinationLists returns an empty result when no list has the name', async () => {
    mockClient.get.mockResolvedValueOnce(page([{ id: 1, name: 'Other' }], 1));
    const result = await run('listDestinationLists', { name: 'missing' });
    expect(result).toMatchObject({ data: [], complete: true });
  });

  it('listDestinationLists refuses name and destinationListId together', () => {
    const result = parse('listDestinationLists', { name: 'a', destinationListId: 1 });
    expect(result.error?.issues[0].message).toBe(
      'listDestinationLists takes name or destinationListId, not both'
    );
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

  it('addDestination sends only the values not already on the list', async () => {
    mockClient.get.mockResolvedValueOnce(page([entry('1', 'Known.example.com')], 1));
    mockClient.post.mockResolvedValueOnce({
      data: { status: { code: 200 }, data: { id: 42, meta: { destinationCount: 2 } } },
    });
    const result = await run('addDestination', {
      destinationListId: 42,
      destinations: ['known.example.com', 'new.example.com'],
      comment: 'case 12',
    });
    expect(mockClient.post).toHaveBeenCalledWith(ENTRIES, [
      { destination: 'new.example.com', comment: 'case 12' },
    ]);
    expect(result).toMatchObject({
      requested: ['known.example.com', 'new.example.com'],
      alreadyPresent: ['known.example.com'],
      added: ['new.example.com'],
      data: { id: 42, meta: { destinationCount: 2 } },
    });
  });

  it('addDestination sends no comment key when none is given', async () => {
    mockClient.get.mockResolvedValueOnce(page([], 0));
    mockClient.post.mockResolvedValueOnce({ data: { data: { id: 42 } } });
    await run('addDestination', { destinationListId: 42, destinations: ['1.2.3.4'] });
    expect(mockClient.post.mock.calls[0][1]).toEqual([{ destination: '1.2.3.4' }]);
  });

  it('addDestination succeeds without a call when every value is already on the list', async () => {
    mockClient.get.mockResolvedValueOnce(page([entry('1', 'a.example.com')], 1));
    const result = await run('addDestination', {
      destinationListId: 42,
      destinations: ['a.example.com'],
    });
    expect(mockClient.post).not.toHaveBeenCalled();
    expect(result).toMatchObject({ added: [], alreadyPresent: ['a.example.com'] });
  });

  it('addDestination fails with the lookup error and adds nothing when the list read fails', async () => {
    mockClient.get.mockRejectedValueOnce(httpError(403));
    await expect(
      run('addDestination', { destinationListId: 42, destinations: ['a.example.com'] })
    ).rejects.toThrow('status code 403');
    expect(mockClient.post).not.toHaveBeenCalled();
  });

  it('addDestination throws the vendor 400 unchanged', async () => {
    mockClient.get.mockResolvedValueOnce(page([], 0));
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

  it('removeDestination resolves values to entry ids and reports the values not found', async () => {
    mockClient.get.mockResolvedValueOnce(
      page([entry('11', 'a.example.com'), entry('12', 'b.example.com')], 2)
    );
    mockClient.delete.mockResolvedValueOnce({ data: { status: { code: 200 }, data: { id: 42 } } });
    const result = await run('removeDestination', {
      destinationListId: 42,
      destinations: ['A.example.com', 'gone.example.com'],
    });
    expect(mockClient.delete).toHaveBeenCalledWith(`${ENTRIES}/remove`, { data: [11] });
    expect(result).toMatchObject({
      removedIds: ['11'],
      notFound: ['gone.example.com'],
      pagesScanned: 1,
    });
  });

  it('removeDestination fails and deletes nothing when no value is on the list', async () => {
    mockClient.get.mockResolvedValueOnce(page([entry('11', 'a.example.com')], 1));
    await expect(
      run('removeDestination', { destinationListId: 42, destinations: ['x.example.com'] })
    ).rejects.toThrow('removeDestination found none of the destinations in list 42');
    expect(mockClient.delete).not.toHaveBeenCalled();
  });

  it('removeDestination fails with the lookup error and deletes nothing when the list read fails', async () => {
    mockClient.get.mockRejectedValueOnce(httpError(404));
    await expect(
      run('removeDestination', { destinationListId: 42, destinations: ['a.example.com'] })
    ).rejects.toThrow('status code 404');
    expect(mockClient.delete).not.toHaveBeenCalled();
  });

  it('removeDestination stops after 100 pages and asks for entry ids', async () => {
    for (let i = 0; i < 100; i++) {
      mockClient.get.mockResolvedValueOnce(page(fullPage(i * 100), 20000));
    }
    await expect(
      run('removeDestination', { destinationListId: 42, destinations: ['x.example.com'] })
    ).rejects.toThrow(
      'removeDestination found none of the destinations in list 42; read 10000 of 20000 entries, pass destinationIds from listDestinations'
    );
    expect(mockClient.get).toHaveBeenCalledTimes(100);
  });

  it('removeDestination sends entry ids as integers without a lookup', async () => {
    mockClient.delete.mockResolvedValueOnce({ data: { data: { id: 42 } } });
    const result = await run('removeDestination', {
      destinationListId: 42,
      destinationIds: ['7', '8'],
    });
    expect(mockClient.get).not.toHaveBeenCalled();
    expect(mockClient.delete).toHaveBeenCalledWith(`${ENTRIES}/remove`, { data: [7, 8] });
    expect(result).toMatchObject({ removedIds: ['7', '8'], notFound: [], pagesScanned: 0 });
  });

  it('removeDestination refuses an entry id beyond the safe integer range', async () => {
    await expect(
      run('removeDestination', { destinationListId: 42, destinationIds: ['99999999999999999999'] })
    ).rejects.toThrow('removeDestination: every destinationIds value must be a safe integer');
    expect(mockClient.delete).not.toHaveBeenCalled();
  });

  it('removeDestination needs exactly one of destinations or destinationIds', () => {
    const message = 'removeDestination takes exactly one of destinations or destinationIds';
    expect(parse('removeDestination', { destinationListId: 42 }).error?.issues[0].message).toBe(
      message
    );
    expect(
      parse('removeDestination', {
        destinationListId: 42,
        destinations: ['a'],
        destinationIds: ['1'],
      }).error?.issues[0].message
    ).toBe(message);
  });

  it('createDestinationList creates a list with the fixed fields', async () => {
    mockClient.get.mockResolvedValueOnce(page([{ id: 1, name: 'Other' }], 1));
    mockClient.post.mockResolvedValueOnce({ data: { status: { code: 200 }, data: { id: 99 } } });
    const result = await run('createDestinationList', { name: 'soar-test-1', access: 'block' });
    expect(mockClient.post).toHaveBeenCalledWith(LISTS_API, {
      name: 'soar-test-1',
      access: 'block',
      isGlobal: false,
      bundleTypeId: 2,
    });
    expect(result).toEqual({ alreadyExists: false, status: { code: 200 }, data: { id: 99 } });
  });

  it('createDestinationList returns the existing list with the same name', async () => {
    mockClient.get.mockResolvedValueOnce(
      page([{ id: 5, name: 'SOAR-test-1', access: 'block' }], 1)
    );
    const result = await run('createDestinationList', { name: 'soar-test-1', access: 'block' });
    expect(mockClient.post).not.toHaveBeenCalled();
    // Same keys as the create branch, so a caller reads one shape.
    expect(result).toEqual({
      alreadyExists: true,
      status: null,
      data: { id: 5, name: 'SOAR-test-1', access: 'block' },
    });
  });

  it('createDestinationList fails and creates nothing when the list with that name has another access type', async () => {
    mockClient.get.mockResolvedValueOnce(
      page([{ id: 5, name: 'SOAR-test-1', access: 'allow' }], 1)
    );
    await expect(
      run('createDestinationList', { name: 'soar-test-1', access: 'block' })
    ).rejects.toThrow(
      'createDestinationList: a destination list named "SOAR-test-1" already exists with access "allow", not "block"; use another name'
    );
    expect(mockClient.post).not.toHaveBeenCalled();
  });

  it('createDestinationList fails with the lookup error and creates nothing when the name lookup fails', async () => {
    mockClient.get.mockRejectedValueOnce(httpError(500));
    await expect(
      run('createDestinationList', { name: 'soar-test-1', access: 'block' })
    ).rejects.toThrow('status code 500');
    expect(mockClient.post).not.toHaveBeenCalled();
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
