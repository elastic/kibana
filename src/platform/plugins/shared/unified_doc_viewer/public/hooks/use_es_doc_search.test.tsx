/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { waitFor, renderHook, act } from '@testing-library/react';
import { type EsDocSearchProps, buildSearchBody, useEsDocSearch } from './use_es_doc_search';
import { Subject, throwError } from 'rxjs';
import type { DataView } from '@kbn/data-views-plugin/public';
import { ElasticRequestState } from '@kbn/unified-doc-viewer';
import type { DataTableRecord } from '@kbn/discover-utils';
import { buildDataTableRecord } from '@kbn/discover-utils';
import { setUnifiedDocViewerServices } from '../plugin';
import type { UnifiedDocViewerServices } from '../types';

const index = 'test-index';
const mockSearchResult = new Subject();
const defaultServices = {
  data: {
    search: {
      search: jest.fn(() => {
        return mockSearchResult;
      }),
    },
  },
} as unknown as UnifiedDocViewerServices;

describe('Test of <Doc /> helper / hook', () => {
  // tests may override the services, so reset them for each test
  beforeEach(() => setUnifiedDocViewerServices(defaultServices));

  test('buildSearchBody with _source', () => {
    const dataView = {
      getComputedFields: () => ({ scriptFields: [], docvalueFields: [] }),
    } as unknown as DataView;
    const actual = buildSearchBody('1', index, dataView);
    expect(actual).toMatchInlineSnapshot(`
      Object {
        "_source": true,
        "fields": Array [
          Object {
            "field": "*",
            "include_unmapped": true,
          },
        ],
        "query": Object {
          "bool": Object {
            "filter": Array [
              Object {
                "ids": Object {
                  "values": Array [
                    "1",
                  ],
                },
              },
              Object {
                "term": Object {
                  "_index": "test-index",
                },
              },
            ],
          },
        },
        "runtime_mappings": Object {},
        "script_fields": Array [],
        "stored_fields": Array [
          "*",
        ],
        "version": true,
      }
    `);
  });

  test('buildSearchBody with runtime fields', () => {
    const dataView = {
      getComputedFields: () => ({
        scriptFields: [],
        docvalueFields: [],
        runtimeFields: {
          myRuntimeField: {
            type: 'double',
            script: {
              source: 'emit(10.0)',
            },
          },
        },
      }),
    } as unknown as DataView;
    const actual = buildSearchBody('1', index, dataView);
    expect(actual).toMatchInlineSnapshot(`
      Object {
        "_source": true,
        "fields": Array [
          Object {
            "field": "*",
            "include_unmapped": true,
          },
        ],
        "query": Object {
          "bool": Object {
            "filter": Array [
              Object {
                "ids": Object {
                  "values": Array [
                    "1",
                  ],
                },
              },
              Object {
                "term": Object {
                  "_index": "test-index",
                },
              },
            ],
          },
        },
        "runtime_mappings": Object {
          "myRuntimeField": Object {
            "script": Object {
              "source": "emit(10.0)",
            },
            "type": "double",
          },
        },
        "script_fields": Array [],
        "stored_fields": Array [
          "*",
        ],
        "version": true,
      }
    `);
  });

  test('useEsDocSearch loading', async () => {
    const dataView = {
      getComputedFields: () => [],
      getIndexPattern: () => index,
    };
    const props = {
      id: '1',
      index: 'index1',
      dataView,
    } as unknown as EsDocSearchProps;

    const hook = renderHook((p: EsDocSearchProps) => useEsDocSearch(p), {
      initialProps: props,
    });

    expect(hook.result.current.slice(0, 2)).toEqual([ElasticRequestState.Loading, null]);
  });

  test('useEsDocSearch ignore partial results', async () => {
    const dataView = {
      getComputedFields: () => [],
      getIndexPattern: () => index,
    };

    const record = { _id: '1', _index: 't', test: 1 };

    const props = {
      id: '1',
      index: 'index1',
      dataView,
    } as unknown as EsDocSearchProps;

    const hook = renderHook((p: EsDocSearchProps) => useEsDocSearch(p), {
      initialProps: props,
    });

    await act(async () => {
      mockSearchResult.next({
        isPartial: true,
        isRunning: false,
        rawResponse: {
          hits: {
            hits: [],
          },
        },
      });
      mockSearchResult.next({
        isPartial: false,
        isRunning: false,
        rawResponse: {
          hits: {
            hits: [record],
          },
        },
      });
      mockSearchResult.complete();
    });

    await waitFor(() =>
      expect(hook.result.current.slice(0, 2)).toEqual([
        ElasticRequestState.Found,
        buildDataTableRecord(record),
      ])
    );
  });

  test('useEsDocSearch for text based languages', async () => {
    const dataView = {
      getComputedFields: () => [],
      getIndexPattern: () => index,
    };
    const props: EsDocSearchProps = {
      id: '1',
      index: 'index1',
      dataView: dataView as unknown as EsDocSearchProps['dataView'],
      esqlHit: {
        id: '1',
        raw: { field1: 1, field2: 2 },
        flattened: { field1: 1, field2: 2 },
      } as DataTableRecord,
    };

    const hook = renderHook((p: EsDocSearchProps) => useEsDocSearch(p), {
      initialProps: props,
    });

    expect(hook.result.current.slice(0, 2)).toEqual([
      ElasticRequestState.Found,
      {
        id: '1',
        raw: { field1: 1, field2: 2 },
        flattened: { field1: 1, field2: 2 },
      },
    ]);
  });

  test('useEsDocSearch refresh after error goes back to loading, then found', async () => {
    const record = { _id: '1', _index: 't', test: 1 };
    const secondSearch = new Subject();
    const search = jest
      .fn()
      .mockReturnValueOnce(throwError(() => new Error('boom')))
      .mockReturnValueOnce(secondSearch);
    setUnifiedDocViewerServices({
      data: { search: { search } },
    } as unknown as UnifiedDocViewerServices);

    const props = {
      id: '1',
      index: 'index1',
      dataView: { getComputedFields: () => [], getIndexPattern: () => index },
    } as unknown as EsDocSearchProps;
    const hook = renderHook((p: EsDocSearchProps) => useEsDocSearch(p), { initialProps: props });

    await waitFor(() => expect(hook.result.current[0]).toBe(ElasticRequestState.Error));

    act(() => {
      hook.result.current[2]();
    });
    expect(hook.result.current[0]).toBe(ElasticRequestState.Loading);

    await act(async () => {
      secondSearch.next({
        isPartial: false,
        isRunning: false,
        rawResponse: { hits: { hits: [record] } },
      });
      secondSearch.complete();
    });

    await waitFor(() =>
      expect(hook.result.current.slice(0, 2)).toEqual([
        ElasticRequestState.Found,
        buildDataTableRecord(record),
      ])
    );
    expect(search).toHaveBeenCalledTimes(2);
  });

  test('useEsDocSearch refresh without an index keeps the status', async () => {
    const search = jest.fn();
    setUnifiedDocViewerServices({
      data: { search: { search } },
    } as unknown as UnifiedDocViewerServices);

    const props = {
      id: '1',
      index: undefined,
      skip: true,
      dataView: { getComputedFields: () => [], getIndexPattern: () => index },
    } as unknown as EsDocSearchProps;
    const hook = renderHook((p: EsDocSearchProps) => useEsDocSearch(p), { initialProps: props });

    await act(async () => {
      hook.result.current[2]();
    });

    expect(hook.result.current[0]).toBe(ElasticRequestState.Found);
    expect(search).not.toHaveBeenCalled();
  });
});
