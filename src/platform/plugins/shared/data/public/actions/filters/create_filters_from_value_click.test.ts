/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { dataViewPluginMocks } from '@kbn/data-views-plugin/public/mocks';
import { dataPluginMock } from '../../mocks';
import { setIndexPatterns, setSearchService } from '../../services';
import { EsqlSource } from '@kbn/data-source';

import {
  createFiltersFromValueClickAction,
  appendFilterToESQLQueryFromValueClickAction,
  createFilterESQL,
} from './create_filters_from_value_click';
import type { FieldFormatsGetConfigFn } from '@kbn/field-formats-plugin/common';
import { BytesFormat } from '@kbn/field-formats-plugin/common';
import { MISSING_TOKEN } from '@kbn/field-formats-common';
import type { RangeFilter } from '@kbn/es-query';
import type { Datatable } from '@kbn/expressions-plugin/common';

const mockField = {
  name: 'bytes',
  filterable: true,
};
describe('createFiltersFromClickEvent', () => {
  const dataStart = dataPluginMock.createStartContract();
  const dataViews = dataViewPluginMocks.createStartContract();
  dataViews.get = jest.fn().mockResolvedValue({
    id: 'logstash-*',
    fields: {
      getByName: () => mockField,
      filter: () => [mockField],
    },
    getFormatterForField: () => new BytesFormat({}, (() => {}) as FieldFormatsGetConfigFn),
  });
  setSearchService(dataStart.search);
  setIndexPatterns(dataViews);
  describe('createFiltersFromValueClick', () => {
    let dataPoints: Parameters<typeof createFiltersFromValueClickAction>[0]['data'];

    beforeEach(() => {
      dataPoints = [
        {
          table: {
            columns: [
              {
                name: 'test',
                id: '1-1',
                meta: {
                  type: 'date',
                  source: 'esaggs',
                  sourceParams: {
                    indexPatternId: 'logstash-*',
                    type: 'histogram',
                    params: {
                      field: 'bytes',
                      interval: 30,
                      otherBucket: true,
                    },
                  },
                },
              },
            ],
            rows: [
              {
                '1-1': '2048',
              },
            ],
          },
          column: 0,
          row: 0,
          value: 'test',
        },
      ];
    });
    test('ignores event when value for rows is not provided', async () => {
      dataPoints[0].table.rows[0]['1-1'] = null;
      const filters = await createFiltersFromValueClickAction({ data: dataPoints });

      expect(filters.length).toEqual(0);
    });

    test('handles an event when aggregations type is a terms', async () => {
      (dataPoints[0].table.columns[0].meta.sourceParams as any).type = 'terms';
      const filters = await createFiltersFromValueClickAction({ data: dataPoints });

      expect(filters.length).toEqual(1);
      expect(filters[0].query?.match_phrase?.bytes).toEqual('2048');
    });

    test('handles an event when aggregations type is not terms', async () => {
      const filters = await createFiltersFromValueClickAction({ data: dataPoints });

      expect(filters.length).toEqual(1);

      const [rangeFilter] = filters as RangeFilter[];
      expect(rangeFilter.query.range.bytes.gte).toEqual(2048);
      expect(rangeFilter.query.range.bytes.lt).toEqual(2078);
    });

    test('handles non-unique filters', async () => {
      const [point] = dataPoints;
      const filters = await createFiltersFromValueClickAction({ data: [point, point] });

      expect(filters.length).toEqual(1);
    });
  });

  describe('createFilterESQL', () => {
    let table: Datatable;

    beforeEach(() => {
      table = {
        type: 'datatable',
        columns: [
          {
            name: 'test',
            id: '1-1',
            meta: {
              type: 'number',
              sourceParams: {
                indexPattern: 'logs*',
                sourceField: 'bytes',
                operationType: 'sum',
              },
            },
          },
        ],
        rows: [
          {
            '1-1': '2048',
          },
        ],
      };
    });

    test('ignores event when sourceField is missing', async () => {
      table.columns[0].meta.sourceParams = {};
      const filter = await createFilterESQL(table, 0, 0);

      expect(filter).toEqual([]);
    });

    test('ignores event when value for rows is not provided', async () => {
      table.rows[0]['1-1'] = null;
      const filter = await createFilterESQL(table, 0, 0);

      expect(filter).toEqual([]);
    });

    test('ignores event when sourceField.indexPattern is missing', async () => {
      (table.columns[0].meta.sourceParams as any).indexPattern = null;
      const filter = await createFilterESQL(table, 0, 0);

      expect(filter).toEqual([]);
    });

    test('handles an event when operation type is a date histogram', async () => {
      (table.columns[0].meta.sourceParams as any).operationType = 'date_histogram';
      (table.columns[0].meta.sourceParams as any).sourceField = '@timestamp';
      (table.columns[0].meta.sourceParams as any).interval = 1000;
      (table.columns[0].meta as any).type = 'date';
      table.rows[0]['1-1'] = 1696118400000;

      const filter = await createFilterESQL(table, 0, 0);

      expect(filter).toEqual([
        {
          meta: { field: '@timestamp', formattedValue: 1696118400000, index: 'logs*', params: {} },
          query: {
            range: {
              '@timestamp': {
                format: 'strict_date_optional_time',
                gte: 1696118400000,
                lt: 1696118401000,
              },
            },
          },
        },
      ]);
    });

    test('handles an event when operation type is histogram', async () => {
      (table.columns[0].meta.sourceParams as any).operationType = 'histogram';
      const filter = await createFilterESQL(table, 0, 0);

      expect(filter).toEqual([
        {
          meta: { field: 'bytes', formattedValue: '2048', index: 'logs*', params: {} },
          query: { range: { bytes: { gte: 2048, lt: 20480 } } },
        },
      ]);
    });

    test('handles an event when operation type is not date histogram', async () => {
      const filter = await createFilterESQL(table, 0, 0);

      expect(filter.length).toBe(1);
    });

    test('does not treat the literal MISSING_TOKEN string as a missing value for aggregated columns', async () => {
      table.rows[0]['1-1'] = MISSING_TOKEN;
      const filter = await createFilterESQL(table, 0, 0);

      // Only null/undefined short-circuit; a real "__missing__" value still creates a filter.
      expect(filter.length).toBe(1);
    });

    describe('raw columns (createFilterFromRawColumnsESQL)', () => {
      const mockFieldByName = jest.fn();
      // the source of the dataset, which is what the filters are built from. It is not a data view
      const mockToFilterableSource = jest.fn();
      const mockSource = { toFilterableSource: mockToFilterableSource } as unknown as EsqlSource;
      let createSourceSpy: jest.SpyInstance;
      let resolveDatasetSpy: jest.SpyInstance;

      afterEach(() => {
        createSourceSpy.mockRestore();
        resolveDatasetSpy.mockRestore();
      });

      beforeEach(() => {
        mockFieldByName.mockReset();
        mockToFilterableSource.mockReset();
        mockToFilterableSource.mockResolvedValue({
          kind: 'esql',
          id: 'mock-dataset-id',
          title: 'logs*',
          fields: [],
          getFieldByName: mockFieldByName,
          isTimeBased: () => false,
        });
        createSourceSpy = jest.spyOn(EsqlSource, 'create').mockResolvedValue(mockSource);
        resolveDatasetSpy = jest.spyOn(EsqlSource, 'resolveDataset').mockResolvedValue({
          datasetId: 'mock-dataset-id',
          title: 'logs*',
          timeFieldName: undefined,
          projectRouting: undefined,
        });

        table.columns[0] = {
          name: 'message',
          id: '1-1',
          meta: {
            type: 'string',
            sourceParams: {
              indexPattern: 'logs*',
              sourceField: 'message',
            },
          },
        };
        table.rows[0]['1-1'] = 'test message';
      });

      test('should return empty array when field is not found in dataview', async () => {
        mockFieldByName.mockReturnValue(null);
        const filter = await createFilterESQL(table, 0, 0);
        expect(filter).toEqual([]);
      });

      test('should return empty array when field is not filterable', async () => {
        mockFieldByName.mockReturnValue({
          name: 'message',
          filterable: false,
        });
        const filter = await createFilterESQL(table, 0, 0);
        expect(filter).toEqual([]);
      });

      test('should create phrase filter for string value using sourceField for index field name', async () => {
        const mockFilterableField = {
          name: 'message',
          filterable: true,
        };
        mockFieldByName.mockReturnValue(mockFilterableField);

        const filter = await createFilterESQL(table, 0, 0);

        expect(mockFieldByName).toHaveBeenCalledWith('message');
        expect(filter).toHaveLength(1);
        expect(filter[0]).toEqual(
          expect.objectContaining({
            query: expect.objectContaining({
              match_phrase: expect.objectContaining({
                message: 'test message',
              }),
            }),
          })
        );
      });

      test('should create a negated exists filter for a missing raw value', async () => {
        const mockFilterableField = {
          name: 'message',
          filterable: true,
        };
        mockFieldByName.mockReturnValue(mockFilterableField);
        table.rows[0]['1-1'] = null;

        const filter = await createFilterESQL(table, 0, 0);

        expect(mockFieldByName).toHaveBeenCalledWith('message');
        expect(filter).toEqual([
          {
            meta: {
              index: 'mock-dataset-id',
              negate: true,
            },
            query: {
              exists: {
                field: 'message',
              },
            },
          },
        ]);
      });

      test('should create a phrase filter for the literal MISSING_TOKEN string, not an exists filter', async () => {
        mockFieldByName.mockReturnValue({ name: 'message', filterable: true });
        // A document can legitimately contain the string "__missing__"; in the ES|QL path this
        // is a real value (only the DSL terms agg injects the sentinel), so it must be filtered
        // as a phrase and never be mistaken for a missing field.
        table.rows[0]['1-1'] = MISSING_TOKEN;

        const filter = await createFilterESQL(table, 0, 0);

        expect(filter).toHaveLength(1);
        expect(filter[0]).toEqual(
          expect.objectContaining({
            query: expect.objectContaining({
              match_phrase: expect.objectContaining({ message: MISSING_TOKEN }),
            }),
          })
        );
        expect(filter[0].meta.negate).toBeFalsy();
      });

      test('creates an ES|QL filter, not a DSL one, for a computed column named like an index field', async () => {
        table.columns[0].isComputedColumn = true;

        const filter = await createFilterESQL(table, 0, 0);

        expect(filter).toHaveLength(1);
        expect(filter[0].meta.kind).toBe('esql');
        expect(filter[0].query).toEqual({ match_phrase: { message: expect.anything() } });
      });

      test('uses the id of the dataset for the filter of a computed column, without asking for its schema', async () => {
        table.columns[0].isComputedColumn = true;

        const filter = await createFilterESQL(table, 0, 0);

        expect(filter[0].meta.index).toBe('mock-dataset-id');
        expect(resolveDatasetSpy).toHaveBeenCalledWith(
          expect.objectContaining({ query: 'FROM logs*' })
        );
        // the schema of the dataset is not needed, so it is not requested
        expect(createSourceSpy).not.toHaveBeenCalled();
        expect(mockToFilterableSource).not.toHaveBeenCalled();
      });

      describe('computed date column', () => {
        beforeEach(() => {
          table.columns[0].isComputedColumn = true;
          table.columns[0].meta!.type = 'date';
        });

        test('creates an ES|QL filter, with the date as text when the value is the epoch', async () => {
          table.rows[0][table.columns[0].id] = 1700000000000;

          const filter = await createFilterESQL(table, 0, 0);

          expect(filter).toHaveLength(1);
          expect(filter[0].meta.kind).toBe('esql');
          expect(filter[0].query).toEqual({
            match_phrase: { message: '2023-11-14T22:13:20.000Z' },
          });
        });

        test('keeps a date that is already text as it is', async () => {
          // not in the format of toISOString, so converting it would change it
          table.rows[0][table.columns[0].id] = '2023-11-14T22:13:20Z';

          const filter = await createFilterESQL(table, 0, 0);

          expect(filter[0].query).toEqual({ match_phrase: { message: '2023-11-14T22:13:20Z' } });
        });

        test('keeps a number that is not a valid epoch, instead of failing', async () => {
          table.rows[0][table.columns[0].id] = 1e20;

          const filter = await createFilterESQL(table, 0, 0);

          expect(filter[0].query).toEqual({ match_phrase: { message: 1e20 } });
        });

        test('writes every date of several values as text', async () => {
          table.rows[0][table.columns[0].id] = [1700000000000, 1700003600000];

          const filter = await createFilterESQL(table, 0, 0);

          expect(filter[0].meta.params).toEqual([
            '2023-11-14T22:13:20.000Z',
            '2023-11-14T23:13:20.000Z',
          ]);
        });
      });

      test('does not change the value of a computed column that is not a date', async () => {
        table.columns[0].isComputedColumn = true;
        table.rows[0][table.columns[0].id] = 1700000000000;

        const filter = await createFilterESQL(table, 0, 0);

        expect(filter[0].query).toEqual({ match_phrase: { message: 1700000000000 } });
      });

      test('targets the query column, not the custom Lens label, for a computed column', async () => {
        // Renaming the dimension via the Appearance section only changes column.name/label; it
        // must not make an EVAL-computed column look like a genuine RENAME of the real field.
        table.columns[0].isComputedColumn = true;
        table.columns[0].name = 'My Custom Label';

        const filter = await createFilterESQL(table, 0, 0);

        expect(filter).toHaveLength(1);
        expect(filter[0].meta.kind).toBe('esql');
        expect(filter[0].query).toEqual({ match_phrase: { message: expect.anything() } });
      });

      test('still creates a filter for a genuinely RENAMEd column, even with a custom Lens label', async () => {
        table.columns[0].isComputedColumn = true;
        table.columns[0].name = 'My Custom Label';
        (table.columns[0].meta!.sourceParams as Record<string, unknown>)!.isSourceFieldFilterable =
          true;
        mockFieldByName.mockReturnValue({
          name: 'message',
          filterable: true,
        });

        const filter = await createFilterESQL(table, 0, 0);

        expect(filter).toHaveLength(1);
      });

      test('should create phrases filter for array value using sourceField for index field name', async () => {
        const mockFilterableField = {
          name: 'tags',
          filterable: true,
        };
        mockFieldByName.mockReturnValue(mockFilterableField);
        table.columns[0].name = 'tags';
        (table.columns[0].meta!.sourceParams as Record<string, unknown>)!.sourceField = 'tags';
        table.columns[0].meta.type = 'string';
        table.rows[0]['1-1'] = ['tag1', 'tag2', 'tag3'];

        const filter = await createFilterESQL(table, 0, 0);

        expect(mockFieldByName).toHaveBeenCalledWith('tags');
        expect(filter).toHaveLength(1);
        expect(filter[0]).toEqual(
          expect.objectContaining({
            query: expect.objectContaining({
              bool: expect.objectContaining({
                should: expect.arrayContaining([
                  expect.objectContaining({
                    match_phrase: expect.objectContaining({
                      tags: 'tag1',
                    }),
                  }),
                  expect.objectContaining({
                    match_phrase: expect.objectContaining({
                      tags: 'tag2',
                    }),
                  }),
                  expect.objectContaining({
                    match_phrase: expect.objectContaining({
                      tags: 'tag3',
                    }),
                  }),
                ]),
              }),
            }),
          })
        );
      });

      describe('ES|QL views and datasets', () => {
        const useColumnOf = (indexPattern: string, sourceField: string, value: string) => {
          table.columns[0] = {
            name: sourceField,
            id: '1-1',
            meta: { type: 'string', sourceParams: { indexPattern, sourceField } },
          };
          table.rows[0]['1-1'] = value;
        };

        test('takes the source of the dataset from the ES|QL source, not from field caps', async () => {
          useColumnOf('meow', 'geo.dest', 'US');
          mockFieldByName.mockReturnValue({ name: 'geo.dest', filterable: true });

          await createFilterESQL(table, 0, 0);

          expect(createSourceSpy).toHaveBeenCalledWith(
            expect.objectContaining({ query: 'FROM meow' })
          );
          expect(mockToFilterableSource).toHaveBeenCalledTimes(1);
        });

        test('creates a phrase filter for any output column of a view', async () => {
          useColumnOf('meow', 'count', '10');
          mockFieldByName.mockReturnValue({ name: 'count', filterable: true });

          const filter = await createFilterESQL(table, 0, 0);

          expect(filter).toEqual([
            expect.objectContaining({ query: { match_phrase: { count: '10' } } }),
          ]);
        });

        test('creates an ES|QL filter for a column the query computes on top of a view', async () => {
          useColumnOf('meow', 'foo', 'USx');
          table.columns[0].isComputedColumn = true;
          mockFieldByName.mockReturnValue(undefined);

          const filter = await createFilterESQL(table, 0, 0);

          expect(filter).toHaveLength(1);
          expect(filter[0].meta.kind).toBe('esql');
          expect(filter[0].meta.index).toBe('mock-dataset-id');
          expect(filter[0].query).toEqual({ match_phrase: { foo: 'USx' } });
          // the view is the FROM target of the dataset
          expect(resolveDatasetSpy).toHaveBeenCalledWith(
            expect.objectContaining({ query: 'FROM meow' })
          );
          expect(createSourceSpy).not.toHaveBeenCalled();
        });

        test('does not create a filter for a field the dataset does not have', async () => {
          useColumnOf('meow', 'unknown', 'x');
          mockFieldByName.mockReturnValue(undefined);

          const filter = await createFilterESQL(table, 0, 0);

          expect(filter).toEqual([]);
        });
      });
    });
  });

  describe('appendFilterToESQLQueryFromValueClickAction', () => {
    let dataPoints: Parameters<typeof appendFilterToESQLQueryFromValueClickAction>[0]['data'];
    beforeEach(() => {
      dataPoints = [
        {
          table: {
            columns: [
              {
                name: 'columnA',
                id: 'columnA',
                meta: {
                  type: 'date',
                },
              },
            ],
            rows: [
              {
                columnA: '2048',
              },
            ],
          },
          column: 0,
          row: 0,
          value: 'test',
        },
      ];
    });
    test('should return null for date fields', async () => {
      const queryString = await appendFilterToESQLQueryFromValueClickAction({
        data: dataPoints,
        query: { esql: 'from meow' },
      });

      expect(queryString).toBeUndefined();
    });

    test('should support multiple filters', async () => {
      dataPoints[0].table.columns[0] = {
        name: 'columnA',
        id: 'columnA',
        meta: {
          type: 'string',
        },
      };
      dataPoints.push({
        table: {
          columns: [
            {
              name: 'columnB',
              id: 'columnB',
              meta: {
                type: 'string',
              },
            },
          ],
          rows: [
            {
              columnB: '2048',
            },
          ],
        },
        column: 0,
        row: 0,
        value: 'test',
      });
      const queryString = await appendFilterToESQLQueryFromValueClickAction({
        data: dataPoints,
        query: { esql: 'from meow' },
      });
      expect(queryString).toEqual(`from meow
| WHERE \`columnA\` == "2048"
AND \`columnB\` == "2048"`);
    });

    test('should return null if no aggregate query is present', async () => {
      dataPoints[0].table.columns[0] = {
        name: 'test',
        id: '1-1',
        meta: {
          type: 'string',
        },
      };
      const queryString = await appendFilterToESQLQueryFromValueClickAction({
        data: dataPoints,
      });

      expect(queryString).toBeUndefined();
    });

    test('should return the update query string', async () => {
      dataPoints[0].table.columns[0] = {
        name: 'columnA',
        id: 'columnA',
        meta: {
          type: 'string',
        },
      };
      const queryString = await appendFilterToESQLQueryFromValueClickAction({
        data: dataPoints,
        query: { esql: 'from meow' },
      });

      expect(queryString).toEqual(`from meow
| WHERE \`columnA\` == "2048"`);
    });

    test('should return the update query string for negated action', async () => {
      dataPoints[0].table.columns[0] = {
        name: 'columnA',
        id: 'columnA',
        meta: {
          type: 'string',
        },
      };
      const queryString = await appendFilterToESQLQueryFromValueClickAction({
        data: dataPoints,
        query: { esql: 'from meow' },
        negate: true,
      });

      expect(queryString).toEqual(`from meow
| WHERE \`columnA\` != "2048"`);
    });

    describe('null value handling', () => {
      beforeEach(() => {
        dataPoints = [
          {
            table: {
              columns: [
                {
                  name: 'columnA',
                  id: 'columnA',
                  meta: {
                    type: 'string',
                  },
                },
              ],
              rows: [
                {
                  columnA: null,
                },
              ],
            },
            column: 0,
            row: 0,
            value: 'test',
          },
        ];
      });

      test('should filter for null values', () => {
        const queryString = appendFilterToESQLQueryFromValueClickAction({
          data: dataPoints,
          query: { esql: 'from meow' },
        });

        expect(queryString).toEqual(`from meow
| WHERE \`columnA\` is null`);
      });

      test('should filter out null values', () => {
        const queryString = appendFilterToESQLQueryFromValueClickAction({
          data: dataPoints,
          query: { esql: 'from meow' },
          negate: true,
        });

        expect(queryString).toEqual(`from meow
| WHERE \`columnA\` is not null`);
      });
    });
  });
});
