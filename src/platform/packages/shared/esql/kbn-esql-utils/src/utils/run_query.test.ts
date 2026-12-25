/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import { GRID_RESOLUTION } from '@kbn/geo-precision';
import { of } from 'rxjs';
import type { ISearchGeneric, IKibanaSearchResponse } from '@kbn/search-types';
import type { ESQLSearchResponse } from '@kbn/es-types';
import { ESQLVariableType, type ESQLControlVariable } from '@kbn/esql-types';
import {
  getStartEndParams,
  getNamedParams,
  getESQLQueryColumnsRaw,
  getESQLQueryColumns,
  formatESQLColumns,
} from './run_query';

describe('run query helpers', () => {
  describe('formatESQLColumns', () => {
    it('carries the column _meta over as esMeta', () => {
      const columns = formatESQLColumns([
        { name: 'COUNT()', type: 'long' },
        {
          name: '_approximation_certified(COUNT())',
          type: 'keyword',
          _meta: { approximation: { type: 'count', column: 'COUNT()' } },
        },
      ]);
      expect(columns[0].meta.esMeta).toBeUndefined();
      expect(columns[1].meta.esMeta).toEqual({
        approximation: { type: 'count', column: 'COUNT()' },
      });
    });
  });

  describe('getStartEndParams', () => {
    it('should return an empty array if there are no time params', () => {
      const time = { from: 'now-15m', to: 'now' };
      const query = 'FROM foo';
      const params = getStartEndParams(query, time);
      expect(params).toEqual([]);
    });

    it('should return an array with the start param if exists at the query', () => {
      const time = { from: 'Jul 5, 2024 @ 08:03:56.849', to: 'Jul 5, 2024 @ 10:03:56.849' };
      const query = 'FROM foo | where time > ?_tstart';
      const params = getStartEndParams(query, time);
      expect(params).toHaveLength(1);
      expect(params[0]).toHaveProperty('_tstart');
    });

    it('should return an array with the end param if exists at the query', () => {
      const time = { from: 'Jul 5, 2024 @ 08:03:56.849', to: 'Jul 5, 2024 @ 10:03:56.849' };
      const query = 'FROM foo | where time < ?_tend';
      const params = getStartEndParams(query, time);
      expect(params).toHaveLength(1);
      expect(params[0]).toHaveProperty('_tend');
    });

    it('should return an array with the end and start params if exist at the query', () => {
      const time = { from: 'Jul 5, 2024 @ 08:03:56.849', to: 'Jul 5, 2024 @ 10:03:56.849' };
      const query = 'FROM foo | where time < ?_tend amd time > ?_tstart';
      const params = getStartEndParams(query, time);
      expect(params).toHaveLength(2);
      expect(params[0]).toHaveProperty('_tstart');
      expect(params[1]).toHaveProperty('_tend');
    });
  });

  describe('getNamedParams', () => {
    it('should return an empty array if there are no params', () => {
      const time = { from: 'now-15m', to: 'now' };
      const query = 'FROM foo';
      const variables: ESQLControlVariable[] = [];
      const params = getNamedParams(query, time, variables);
      expect(params).toEqual([]);
    });

    it('should return the time params if given', () => {
      const time = { from: 'Jul 5, 2024 @ 08:03:56.849', to: 'Jul 5, 2024 @ 10:03:56.849' };
      const query = 'FROM foo | where time < ?_tend amd time > ?_tstart';
      const variables: ESQLControlVariable[] = [];
      const params = getNamedParams(query, time, variables);
      expect(params).toHaveLength(2);
      expect(params[0]).toHaveProperty('_tstart');
      expect(params[1]).toHaveProperty('_tend');
    });

    it('should return the geo precision params only when given and used', () => {
      const geotileQuery = 'FROM foo | STATS BY ST_GEOTILE(location, ?_geotile_precision)';
      const geohexQuery = 'FROM foo | STATS BY ST_GEOHEX(location, ?_geohex_precision)';
      const geohashQuery = 'FROM foo | STATS BY ST_GEOHASH(location, ?_geohash_precision)';
      const geoPrecision = { zoom: 4.5 };
      expect(getNamedParams(geotileQuery, undefined, [], geoPrecision)).toEqual([
        { _geotile_precision: 8 },
      ]);
      expect(getNamedParams(geohexQuery, undefined, [], geoPrecision)).toEqual([
        { _geohex_precision: 4 },
      ]);
      expect(getNamedParams(geohashQuery, undefined, [], geoPrecision)).toEqual([
        { _geohash_precision: 3 },
      ]);
      expect(
        getNamedParams(geotileQuery, undefined, [], {
          ...geoPrecision,
          resolution: GRID_RESOLUTION.COARSE,
        })
      ).toEqual([{ _geotile_precision: 7 }]);
      expect(getNamedParams(geotileQuery)).toEqual([]);
      expect(getNamedParams('FROM foo', undefined, [], geoPrecision)).toEqual([]);
    });

    it('should return only the variables used in the query', () => {
      const time = { from: 'Jul 5, 2024 @ 08:03:56.849', to: 'Jul 5, 2024 @ 10:03:56.849' };
      const query = 'FROM foo | KEEP ??field | WHERE agent.name == ?agent_name';
      const variables = [
        {
          key: 'field',
          value: 'clientip',
          type: ESQLVariableType.FIELDS,
        },
        {
          key: 'interval',
          value: '5 minutes',
          type: ESQLVariableType.TIME_LITERAL,
        },
        {
          key: 'agent_name',
          value: 'go',
          type: ESQLVariableType.VALUES,
        },
        {
          key: 'function',
          value: 'count',
          type: ESQLVariableType.FUNCTIONS,
        },
      ];
      const params = getNamedParams(query, time, variables);
      expect(params).toStrictEqual([
        {
          field: 'clientip',
        },
        {
          agent_name: 'go',
        },
      ]);
    });

    it('should return only the variables used in the query, plus time params', () => {
      const time = { from: 'Jul 5, 2024 @ 08:03:56.849', to: 'Jul 5, 2024 @ 10:03:56.849' };
      const query =
        'FROM foo | KEEP ??field | WHERE agent.name == ?agent_name AND time < ?_tend AND time > ?_tstart';
      const variables = [
        {
          key: 'field',
          value: 'clientip',
          type: ESQLVariableType.FIELDS,
        },
        {
          key: 'interval',
          value: '5 minutes',
          type: ESQLVariableType.TIME_LITERAL,
        },
        {
          key: 'agent_name',
          value: 'go',
          type: ESQLVariableType.VALUES,
        },
        {
          key: 'function',
          value: 'count',
          type: ESQLVariableType.FUNCTIONS,
        },
      ];
      const params = getNamedParams(query, time, variables);
      expect(params).toHaveLength(4);
      expect(params[0]).toHaveProperty('_tstart');
      expect(params[1]).toHaveProperty('_tend');
      expect(params[2]).toStrictEqual({
        field: 'clientip',
      });
      expect(params[3]).toStrictEqual({
        agent_name: 'go',
      });
    });

    it('should include variables from PromQL expression bodies', () => {
      const time = { from: 'Jul 5, 2024 @ 08:03:56.849', to: 'Jul 5, 2024 @ 10:03:56.849' };
      const query =
        'PROMQL histogram_quantile(0.99, sum(rate(http_request_duration_seconds_bucket{app=?variable, kubernetes_namespace="default"}[30s])) by (app,kubernetes_namespace,le))';
      const variables = [
        {
          key: 'variable',
          value: 'my-app',
          type: ESQLVariableType.VALUES,
        },
      ];
      const params = getNamedParams(query, time, variables);
      expect(params).toStrictEqual([{ variable: 'my-app' }]);
    });

    it('should include ??identifier variables from PromQL grouping clauses', () => {
      const time = { from: 'Jul 5, 2024 @ 08:03:56.849', to: 'Jul 5, 2024 @ 10:03:56.849' };
      const query =
        'PROMQL histogram_quantile(0.99, sum(rate(http_request_duration_seconds_bucket{app=?variable, kubernetes_namespace=?namespace}[30s])) by (??label,le))';
      const variables = [
        {
          key: 'variable',
          value: 'my-app',
          type: ESQLVariableType.VALUES,
        },
        {
          key: 'namespace',
          value: 'default',
          type: ESQLVariableType.VALUES,
        },
        {
          key: 'label',
          value: 'kubernetes_namespace',
          type: ESQLVariableType.FIELDS,
        },
      ];
      const params = getNamedParams(query, time, variables);
      expect(params).toStrictEqual([
        { variable: 'my-app' },
        { namespace: 'default' },
        { label: 'kubernetes_namespace' },
      ]);
    });
  });

  it('should work correctly with datemath ranges', () => {
    const time = { from: 'now/d', to: 'now/d' };
    const query = 'FROM foo | where time < ?_tend amd time > ?_tstart';
    const params = getStartEndParams(query, time);
    expect(params).toHaveLength(2);
    expect(params[0]).toHaveProperty('_tstart');
    expect(params[1]).toHaveProperty('_tend');
    expect(params[0]._tstart).not.toEqual(params[1]._tend);
  });

  describe('columns of a query', () => {
    let search: jest.MockedFunction<ISearchGeneric>;

    /** The response of `<query> | DESCRIBE`: one row per column of the query. */
    const describeResponse = (values: unknown[][] = []) =>
      of({
        isRunning: false,
        rawResponse: {
          columns: ['name', 'type', 'role', 'origin', 'original_types'].map((name) => ({
            name,
            type: 'keyword',
          })),
          values,
        },
      } as unknown as IKibanaSearchResponse<ESQLSearchResponse>);

    beforeEach(() => {
      search = jest.fn();
      search.mockReturnValue(describeResponse());
    });

    it('getESQLQueryColumnsRaw describes the query on a line of its own', async () => {
      await getESQLQueryColumnsRaw({ esqlQuery: 'FROM foo // the source', search });

      expect(search).toHaveBeenCalledWith(
        { params: { query: 'FROM foo // the source\n| DESCRIBE' } },
        expect.objectContaining({ strategy: 'esql_async' })
      );
    });

    it('getESQLQueryColumnsRaw binds the geo precision params so the column lookup is valid', async () => {
      await getESQLQueryColumnsRaw({
        esqlQuery:
          'FROM foo | STATS BY ST_GEOTILE(location, ?_geotile_precision), ST_GEOHEX(location, ?_geohex_precision), ST_GEOHASH(location, ?_geohash_precision)',
        search,
      });

      expect(search).toHaveBeenCalledWith(
        expect.objectContaining({
          params: expect.objectContaining({
            params: [
              { _geotile_precision: 3 },
              { _geohex_precision: 2 },
              { _geohash_precision: 1 },
            ],
          }),
        }),
        expect.anything()
      );
    });

    it('getESQLQueryColumnsRaw returns the described columns, without their metadata by default', async () => {
      search.mockReturnValue(
        describeResponse([
          ['foo', 'keyword', 'text', 'mapped', null],
          ['bar', 'unsupported', 'mixed', 'unsupported', ['long', 'keyword']],
        ])
      );

      expect(await getESQLQueryColumnsRaw({ esqlQuery: 'FROM foo', search })).toEqual([
        { name: 'foo', type: 'keyword' },
        { name: 'bar', type: 'unsupported', original_types: ['long', 'keyword'] },
      ]);
    });

    it('getESQLQueryColumnsRaw returns the metadata of each column when includeColumnMetadata is true', async () => {
      search.mockReturnValue(describeResponse([['foo', 'keyword', 'text', 'mapped', null]]));

      const columns = await getESQLQueryColumnsRaw({
        esqlQuery: 'FROM foo',
        search,
        includeColumnMetadata: true,
      });

      expect(columns[0]._meta).toEqual({ role: 'text', origin: 'mapped' });
    });

    it('getESQLQueryColumns maps the metadata to meta.esMeta', async () => {
      search.mockReturnValue(describeResponse([['foo', 'keyword', 'text', 'mapped', null]]));

      const columns = await getESQLQueryColumns({
        esqlQuery: 'FROM foo',
        search,
        includeColumnMetadata: true,
      });

      expect(columns[0].meta.esMeta).toEqual({ role: 'text', origin: 'mapped' });
    });
  });

  describe('getESQLQueryColumnsRaw project routing', () => {
    const mockSearch: jest.MockedFunction<ISearchGeneric> = jest.fn();

    beforeEach(() => {
      mockSearch.mockReset();
      mockSearch.mockReturnValue(
        of({
          isRunning: false,
          rawResponse: { columns: [], values: [] },
        } as unknown as IKibanaSearchResponse<ESQLSearchResponse>)
      );
    });

    it('forwards the project routing to the search options', async () => {
      await getESQLQueryColumnsRaw({
        esqlQuery: 'FROM foo',
        search: mockSearch,
        projectRouting: '_alias:*',
      });

      expect(mockSearch).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ projectRouting: '_alias:*' })
      );
    });

    it('does not set a project routing by default', async () => {
      await getESQLQueryColumnsRaw({ esqlQuery: 'FROM foo', search: mockSearch });

      expect(mockSearch).toHaveBeenCalledWith(
        expect.anything(),
        expect.not.objectContaining({ projectRouting: expect.anything() })
      );
    });
  });

  describe('getESQLQueryColumns project routing', () => {
    const mockSearch: jest.MockedFunction<ISearchGeneric> = jest.fn();

    beforeEach(() => {
      mockSearch.mockReset();
      mockSearch.mockReturnValue(
        of({
          isRunning: false,
          rawResponse: { columns: [], values: [] },
        } as unknown as IKibanaSearchResponse<ESQLSearchResponse>)
      );
    });

    it('forwards the project routing to the search options', async () => {
      await getESQLQueryColumns({
        esqlQuery: 'FROM foo',
        search: mockSearch,
        projectRouting: '_alias:project-a',
      });

      expect(mockSearch).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ projectRouting: '_alias:project-a' })
      );
    });

    it('does not set a project routing by default', async () => {
      await getESQLQueryColumns({ esqlQuery: 'FROM foo', search: mockSearch });

      expect(mockSearch).toHaveBeenCalledWith(
        expect.anything(),
        expect.not.objectContaining({ projectRouting: expect.anything() })
      );
    });
  });
});
