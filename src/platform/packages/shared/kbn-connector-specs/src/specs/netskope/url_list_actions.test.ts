/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { httpError, mockClient, parse, run, TENANT } from './test_helpers';

const LISTS = `${TENANT}/api/v2/policy/urllist`;
const list = {
  id: 7,
  name: 'Blocked',
  data: { urls: ['a.example.com'], type: 'exact' },
  pending: 1,
};

describe('URL list actions', () => {
  describe('listUrlLists', () => {
    it('reads the pending lists with only the name attribute', async () => {
      mockClient.get.mockResolvedValueOnce({ data: [list] });
      const result = await run('listUrlLists', { pending: '1', field: 'name' });
      expect(mockClient.get).toHaveBeenCalledWith(LISTS, {
        params: { pending: '1', field: 'name' },
      });
      expect(result).toEqual([list]);
    });

    it('reads one list by id', async () => {
      mockClient.get.mockResolvedValueOnce({ data: list });
      expect(await run('listUrlLists', { listId: 7 })).toEqual(list);
      expect(mockClient.get).toHaveBeenCalledWith(`${LISTS}/7`, { params: {} });
    });

    it('refuses pending together with listId', () => {
      expect(parse('listUrlLists', { listId: 7, pending: '0' }).error?.issues[0].message).toBe(
        'pending cannot be combined with listId'
      );
    });

    it('throws the platform error of an unknown list', async () => {
      mockClient.get.mockRejectedValueOnce(httpError(404));
      await expect(run('listUrlLists', { listId: 99 })).rejects.toThrow('status code 404');
    });
  });

  describe('appendToUrlList', () => {
    it('appends with the given name and type in one request', async () => {
      mockClient.patch.mockResolvedValueOnce({ data: list });
      const result = await run('appendToUrlList', {
        listId: 7,
        urls: ['b.example.com', '*.c.example.com'],
        name: 'Blocked',
        type: 'exact',
      });
      expect(mockClient.get).not.toHaveBeenCalled();
      expect(mockClient.patch).toHaveBeenCalledTimes(1);
      expect(mockClient.patch).toHaveBeenCalledWith(`${LISTS}/7/append`, {
        name: 'Blocked',
        data: { urls: ['b.example.com', '*.c.example.com'], type: 'exact' },
      });
      expect(result).toEqual(list);
    });

    it.each([
      ['name', { type: 'exact' }],
      ['type', { name: 'Blocked' }],
    ])('requires %s', (field, rest) => {
      for (const action of ['appendToUrlList', 'updateUrlList']) {
        const parsed = parse(action, { listId: 7, urls: ['b.example.com'], ...rest });
        expect(parsed.error?.issues.map((issue) => issue.path)).toEqual([[field]]);
      }
    });

    it('refuses a blank name and an unknown type', () => {
      const valid = { listId: 7, urls: ['b.example.com'], name: 'Blocked', type: 'exact' };
      expect(parse('appendToUrlList', { ...valid, name: '  ' }).success).toBe(false);
      expect(parse('appendToUrlList', { ...valid, type: 'wildcard' }).success).toBe(false);
    });

    it('refuses an empty URL array and a blank URL', () => {
      const valid = { listId: 7, name: 'Blocked', type: 'exact' };
      expect(parse('appendToUrlList', { ...valid, urls: [] }).success).toBe(false);
      expect(parse('appendToUrlList', { ...valid, urls: ['  '] }).success).toBe(false);
    });

    it('throws when the list does not exist', async () => {
      mockClient.patch.mockRejectedValueOnce(httpError(404));
      await expect(
        run('appendToUrlList', { listId: 9, urls: ['x.example.com'], name: 'Gone', type: 'exact' })
      ).rejects.toThrow('Netskope appendToUrlList failed (status 404)');
    });

    it('sends a repeated append again; URLs already in the list are not an error', async () => {
      mockClient.patch.mockResolvedValue({ data: list });
      const input = { listId: 7, urls: ['a.example.com'], name: 'Blocked', type: 'exact' };
      await run('appendToUrlList', input);
      await run('appendToUrlList', input);
      expect(mockClient.patch).toHaveBeenCalledTimes(2);
      expect(mockClient.patch.mock.calls[1]).toEqual(mockClient.patch.mock.calls[0]);
    });
  });

  describe('updateUrlList', () => {
    it('replaces the entries with one URL in one request', async () => {
      mockClient.patch.mockResolvedValueOnce({
        data: { ...list, data: { urls: ['b.example.com'] } },
      });
      await run('updateUrlList', {
        listId: 7,
        urls: ['b.example.com'],
        name: 'Blocked',
        type: 'regex',
      });
      expect(mockClient.get).not.toHaveBeenCalled();
      expect(mockClient.patch).toHaveBeenCalledTimes(1);
      expect(mockClient.patch).toHaveBeenCalledWith(`${LISTS}/7/replace`, {
        name: 'Blocked',
        data: { urls: ['b.example.com'], type: 'regex' },
      });
    });

    it('refuses an empty URL array, which Netskope refuses', () => {
      expect(
        parse('updateUrlList', {
          listId: 7,
          urls: [],
          name: 'Blocked',
          type: 'exact',
        }).error?.issues.map((issue) => issue.message)
      ).toEqual(['Too small: expected array to have >=1 items']);
    });

    it('sends a repeated replace with the same entries again and succeeds', async () => {
      mockClient.patch.mockResolvedValue({ data: list });
      const input = { listId: 7, urls: ['a.example.com'], name: 'Blocked', type: 'exact' };
      expect(await run('updateUrlList', input)).toEqual(list);
      expect(await run('updateUrlList', input)).toEqual(list);
      expect(mockClient.patch).toHaveBeenCalledTimes(2);
    });

    it('throws the error of a refused replace', async () => {
      mockClient.patch.mockRejectedValueOnce(httpError(403));
      await expect(
        run('updateUrlList', { listId: 7, urls: ['a.example.com'], name: 'Blocked', type: 'exact' })
      ).rejects.toThrow('Netskope updateUrlList failed (status 403)');
    });
  });

  describe('deployUrlLists', () => {
    it('posts deploy without a body and returns the lists', async () => {
      mockClient.post.mockResolvedValueOnce({ data: [{ ...list, pending: 0 }] });
      const result = await run('deployUrlLists', {});
      expect(mockClient.post).toHaveBeenCalledWith(`${LISTS}/deploy`);
      expect(result).toEqual([{ ...list, pending: 0 }]);
    });

    it('deploys again when nothing is pending, and returns the answer as success', async () => {
      mockClient.post.mockResolvedValue({ data: [{ ...list, pending: 0 }] });
      await run('deployUrlLists', {});
      expect(await run('deployUrlLists', {})).toEqual([{ ...list, pending: 0 }]);
      expect(mockClient.post).toHaveBeenCalledTimes(2);
    });

    it('refuses any input', () => {
      expect(parse('deployUrlLists', { urlListIds: [7] }).success).toBe(false);
    });
  });

  describe('deleteUrlList', () => {
    it('deletes the list', async () => {
      mockClient.delete.mockResolvedValueOnce({ data: {} });
      expect(await run('deleteUrlList', { listId: 7 })).toEqual({ listId: 7, deleted: true });
      expect(mockClient.delete).toHaveBeenCalledWith(`${LISTS}/7`);
    });

    it('fails for a list that does not exist, so a repeated delete fails', async () => {
      mockClient.delete.mockResolvedValueOnce({ data: {} }).mockRejectedValueOnce(httpError(404));
      await run('deleteUrlList', { listId: 9 });
      await expect(run('deleteUrlList', { listId: 9 })).rejects.toThrow('status code 404');
    });

    it('refuses a list id of 0', () => {
      expect(parse('deleteUrlList', { listId: 0 }).success).toBe(false);
    });
  });
});
