/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { of } from 'rxjs';
import type { HttpStart } from '@kbn/core/public';
import type { ISearchGeneric } from '@kbn/search-types';

import type { DataSetWithName } from '../common';
import {
  DATA_SETS_LIST_ROUTE_PATH,
  getDataSetByIdApiPath,
  getDataSetStateApiPath,
} from '../common';
import { DatasetsClient } from './datasets_client';

const createHttpMock = (): Pick<HttpStart, 'get' | 'put' | 'post' | 'delete'> => ({
  get: jest.fn(),
  put: jest.fn(),
  post: jest.fn(),
  delete: jest.fn(),
});

describe('DatasetsClient', () => {
  describe('get', () => {
    it('returns the data_sets array from the response body', async () => {
      const http = createHttpMock();
      const client = new DatasetsClient(http as unknown as HttpStart, jest.fn());

      const sets: DataSetWithName[] = [
        { name: 'a', data_source: 'ds', resource: 'r', description: '' },
      ];
      (http.get as jest.Mock).mockResolvedValue({ data_sets: sets });

      await expect(client.get()).resolves.toEqual(sets);
      expect(http.get).toHaveBeenCalledWith(DATA_SETS_LIST_ROUTE_PATH);
    });
  });

  describe('add', () => {
    it('throws when name is empty/whitespace', async () => {
      const http = createHttpMock();
      const client = new DatasetsClient(http as unknown as HttpStart, jest.fn());

      const data: DataSetWithName = {
        name: '   ',
        data_source: 'ds',
        resource: 'r',
        description: '',
      };

      await expect(client.add(data)).rejects.toThrow('Name is required.');
      expect(http.put).not.toHaveBeenCalled();
    });

    it('throws when name is not a valid index-like id', async () => {
      const http = createHttpMock();
      const client = new DatasetsClient(http as unknown as HttpStart, jest.fn());

      const data: DataSetWithName = {
        name: 'SomeUpperCaseLetters',
        data_source: 'ds',
        resource: 'r',
        description: '',
      };

      await expect(client.add(data)).rejects.toThrow('Name must be lowercase.');
      expect(http.put).not.toHaveBeenCalled();
    });

    it('PUTs to the id route and omits empty settings fields', async () => {
      const http = createHttpMock();
      const client = new DatasetsClient(http as unknown as HttpStart, jest.fn());

      const data: DataSetWithName = {
        name: '  set1  ',
        data_source: 'ds',
        resource: 'r',
        description: '',
        settings: {
          error_mode: undefined,
          partition_detection: 'hive',
        },
      };

      (http.put as jest.Mock).mockResolvedValue(undefined);

      await expect(client.add(data)).resolves.toBeUndefined();

      const expectedBody = {
        data_source: 'ds',
        resource: 'r',
        description: '',
        settings: {
          partition_detection: 'hive',
        },
      };

      expect(http.put).toHaveBeenCalledWith(getDataSetByIdApiPath('set1'), {
        body: JSON.stringify(expectedBody),
      });
    });

    it('omits settings entirely when undefined', async () => {
      const http = createHttpMock();
      const client = new DatasetsClient(http as unknown as HttpStart, jest.fn());

      const data: DataSetWithName = {
        name: 'set2',
        data_source: 'ds',
        resource: 'r',
        description: '',
      };

      (http.put as jest.Mock).mockResolvedValue(undefined);

      await expect(client.add(data)).resolves.toBeUndefined();
      expect(http.put).toHaveBeenCalledWith(getDataSetByIdApiPath('set2'), {
        body: JSON.stringify({
          data_source: 'ds',
          resource: 'r',
          description: '',
        }),
      });
    });
  });

  describe('delete', () => {
    it('deletes a single name', async () => {
      const http = createHttpMock();
      const client = new DatasetsClient(http as unknown as HttpStart, jest.fn());

      (http.delete as jest.Mock).mockResolvedValue(undefined);

      await expect(client.delete('a')).resolves.toBeUndefined();
      expect(http.delete).toHaveBeenCalledWith(getDataSetByIdApiPath('a'));
    });

    it('deletes each name in the list', async () => {
      const http = createHttpMock();
      const client = new DatasetsClient(http as unknown as HttpStart, jest.fn());

      (http.delete as jest.Mock).mockResolvedValue(undefined);

      await expect(client.delete(['a', 'b'])).resolves.toBeUndefined();
      expect(http.delete).toHaveBeenNthCalledWith(1, getDataSetByIdApiPath('a'));
      expect(http.delete).toHaveBeenNthCalledWith(2, getDataSetByIdApiPath('b'));
    });
  });

  describe('getFields', () => {
    it('SHOULD run FROM {name} | LIMIT 0 through the data plugin search and return the columns', async () => {
      const search = jest.fn(() =>
        of({
          rawResponse: {
            columns: [
              { name: '@timestamp', type: 'date' },
              { name: 'message', type: 'text' },
            ],
            values: [],
          },
        })
      );
      const client = new DatasetsClient(
        createHttpMock() as unknown as HttpStart,
        search as unknown as ISearchGeneric
      );
      const { signal } = new AbortController();

      await expect(client.getFields('logs', signal)).resolves.toEqual([
        { name: '@timestamp', type: 'date' },
        { name: 'message', type: 'text' },
      ]);
      expect(search).toHaveBeenCalledWith(
        { params: { query: 'FROM logs | limit 0' } },
        expect.objectContaining({ abortSignal: signal })
      );
    });

    it('SHOULD reject when the query fails', async () => {
      const search = jest.fn(() => {
        throw new Error('Unknown index [logs]');
      });
      const client = new DatasetsClient(
        createHttpMock() as unknown as HttpStart,
        search as unknown as ISearchGeneric
      );

      await expect(client.getFields('logs')).rejects.toThrow('Unknown index [logs]');
    });
  });

  describe('setState', () => {
    it.each(['open', 'close'] as const)(
      'POSTs to the %s route for a single name',
      async (action) => {
        const http = createHttpMock();
        const client = new DatasetsClient(http as unknown as HttpStart, jest.fn());

        (http.post as jest.Mock).mockResolvedValue(undefined);

        await expect(client.setState('a', action)).resolves.toBeUndefined();
        expect(http.post).toHaveBeenCalledWith(getDataSetStateApiPath('a', action));
      }
    );

    it('POSTs once for each name in the list', async () => {
      const http = createHttpMock();
      const client = new DatasetsClient(http as unknown as HttpStart, jest.fn());

      (http.post as jest.Mock).mockResolvedValue(undefined);

      await expect(client.setState(['a', 'b'], 'close')).resolves.toBeUndefined();
      expect(http.post).toHaveBeenNthCalledWith(1, getDataSetStateApiPath('a', 'close'));
      expect(http.post).toHaveBeenNthCalledWith(2, getDataSetStateApiPath('b', 'close'));
    });
  });
});
