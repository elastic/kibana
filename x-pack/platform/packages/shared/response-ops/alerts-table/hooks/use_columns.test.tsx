/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { FunctionComponent } from 'react';
import type { EuiDataGridColumn } from '@elastic/eui';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import type { MappingRuntimeFields } from '@elastic/elasticsearch/lib/api/types';
import type { BrowserFields } from '@kbn/alerting-types';
import { testQueryClientConfig } from '@kbn/alerts-ui-shared/src/common/test_utils/test_query_client_config';
import { AlertsQueryContext } from '@kbn/alerts-ui-shared/src/common/contexts/alerts_query_context';
import { useColumns } from './use_columns';

const queryClient = new QueryClient(testQueryClientConfig);

const wrapper: FunctionComponent<React.PropsWithChildren<{}>> = ({ children }) => (
  <QueryClientProvider client={queryClient} context={AlertsQueryContext}>
    {children}
  </QueryClientProvider>
);

const alertsFields: BrowserFields = {
  kibana: {
    fields: {
      ['event.action']: {
        category: 'event',
        name: 'event.action',
        type: 'string',
      },
      ['@timestamp']: {
        category: 'base',
        name: '@timestamp',
        type: 'date',
      },
      ['kibana.alert.duration.us']: {
        category: 'kibana',
        name: 'kibana.alert.duration.us',
        type: 'number',
      },
      ['kibana.alert.reason']: {
        category: 'kibana',
        name: 'kibana.alert.reason',
        type: 'string',
      },
    },
  },
};

describe('useColumns', () => {
  const defaultColumns: EuiDataGridColumn[] = [
    {
      id: 'event.action',
      displayAsText: 'Alert status',
      initialWidth: 150,
      schema: 'string',
    },
    {
      id: '@timestamp',
      displayAsText: 'Last updated',
      initialWidth: 250,
      schema: 'datetime',
    },
    {
      id: 'kibana.alert.duration.us',
      displayAsText: 'Duration',
      initialWidth: 150,
      schema: 'numeric',
    },
    {
      id: 'kibana.alert.reason',
      displayAsText: 'Reason',
      initialWidth: 260,
      schema: 'string',
    },
  ];
  const defaultVisibleColumns = defaultColumns.map((col) => col.id);

  describe('columns', () => {
    it('should remove initialWidth from last column to make it fill the available space', async () => {
      const columns = [...defaultColumns];
      const visibleColumns = columns.map((col) => col.id);
      const setColumns = jest.fn();
      const setVisibleColumns = jest.fn();
      const { result } = renderHook(
        () =>
          useColumns({
            columns,
            updateColumns: setColumns,
            defaultColumns,
            visibleColumns,
            updateVisibleColumns: setVisibleColumns,
            defaultVisibleColumns,
            alertsFields,
          }),
        { wrapper }
      );

      const columnsWithFieldsData = result.current.columnsWithFieldsData;
      const lastVisibleColumnId = visibleColumns[visibleColumns.length - 1];
      const lastVisibleColumn = columnsWithFieldsData.find((col) => col.id === lastVisibleColumnId);
      expect(lastVisibleColumn).not.toHaveProperty('initialWidth');
    });

    it('should add isSortable flag to columns', async () => {
      const columns = [...defaultColumns, { id: 'test', displayAsText: 'test' }];
      const visibleColumns = columns.map((col) => col.id);
      const setColumns = jest.fn();
      const setVisibleColumns = jest.fn();
      const { result } = renderHook(
        () =>
          useColumns({
            columns,
            updateColumns: setColumns,
            defaultColumns,
            visibleColumns,
            updateVisibleColumns: setVisibleColumns,
            defaultVisibleColumns,
            alertsFields,
          }),
        { wrapper }
      );

      await waitFor(() =>
        expect(result.current.columnsWithFieldsData).toMatchObject([
          ...defaultColumns,
          { id: 'test', isSortable: false },
        ])
      );
    });

    describe('fields not mapped in the alerts indices', () => {
      // Both fields are aggregatable in the data view, but only host.name is mapped in the alerts indices
      const unmappedCategory = 'Effective_process';
      const unmappedField = 'Effective_process.executable';
      const dataViewFields: BrowserFields = {
        host: {
          fields: {
            'host.name': {
              category: 'host',
              name: 'host.name',
              type: 'string',
              aggregatable: true,
            },
          },
        },
        [unmappedCategory]: {
          fields: {
            [unmappedField]: {
              category: unmappedCategory,
              name: unmappedField,
              type: 'string',
              aggregatable: true,
            },
          },
        },
      };
      const userAddedColumns: EuiDataGridColumn[] = [{ id: 'host.name' }, { id: unmappedField }];
      const stableIndexFieldNames = new Set(['host.name']);
      const stableVisibleColumns = userAddedColumns.map((col) => col.id);

      const renderColumns = (
        alertsIndexFieldNames?: ReadonlySet<string>,
        runtimeMappings?: MappingRuntimeFields
      ) =>
        renderHook(
          () =>
            useColumns({
              columns: userAddedColumns,
              updateColumns: jest.fn(),
              defaultColumns: userAddedColumns,
              visibleColumns: userAddedColumns.map((col) => col.id),
              updateVisibleColumns: jest.fn(),
              defaultVisibleColumns: userAddedColumns.map((col) => col.id),
              alertsFields: dataViewFields,
              alertsIndexFieldNames,
              runtimeMappings,
            }),
          { wrapper }
        ).result.current.columnsWithFieldsData;

      it('should not make a column sortable when its field is not mapped in the alerts indices', () => {
        const columns = renderColumns(new Set(['host.name']));

        expect(columns.find(({ id }) => id === unmappedField)?.isSortable).toBe(false);
        expect(columns.find(({ id }) => id === 'host.name')?.isSortable).toBe(true);
      });

      it('should keep a runtime field sortable even though the alerts indices do not map it', () => {
        // Runtime fields are computed by the search request, so they can be sorted on
        const columns = renderColumns(new Set(['host.name']), {
          [unmappedField]: { type: 'keyword' },
        });

        expect(columns.find(({ id }) => id === unmappedField)?.isSortable).toBe(true);
      });

      it('should keep the subfields of a composite runtime field sortable', () => {
        // The column is `calculated.value`, while the runtime mapping is keyed by `calculated`
        const compositeField = 'calculated.value';
        const compositeColumns: EuiDataGridColumn[] = [{ id: compositeField }];
        const compositeFields: BrowserFields = {
          calculated: {
            fields: {
              [compositeField]: {
                category: 'calculated',
                name: compositeField,
                type: 'string',
                aggregatable: true,
              },
            },
          },
        };
        const { result } = renderHook(
          () =>
            useColumns({
              columns: compositeColumns,
              updateColumns: jest.fn(),
              defaultColumns: compositeColumns,
              visibleColumns: [compositeField],
              updateVisibleColumns: jest.fn(),
              defaultVisibleColumns: [compositeField],
              alertsFields: compositeFields,
              alertsIndexFieldNames: new Set(['host.name']),
              runtimeMappings: {
                calculated: { type: 'composite', fields: { value: { type: 'keyword' } } },
              },
            }),
          { wrapper }
        );

        expect(result.current.columnsWithFieldsData[0].isSortable).toBe(true);
      });

      it('should not recompute the columns when runtimeMappings is a new but equal object', () => {
        // An unstable columns reference re-triggers the table's updates and can loop it
        const { result, rerender } = renderHook(
          () =>
            useColumns({
              columns: userAddedColumns,
              updateColumns: jest.fn(),
              defaultColumns: userAddedColumns,
              visibleColumns: stableVisibleColumns,
              updateVisibleColumns: jest.fn(),
              defaultVisibleColumns: stableVisibleColumns,
              alertsFields: dataViewFields,
              alertsIndexFieldNames: stableIndexFieldNames,
              runtimeMappings: { [unmappedField]: { type: 'keyword' } },
            }),
          { wrapper }
        );
        const first = result.current.columnsWithFieldsData;

        rerender();

        expect(result.current.columnsWithFieldsData).toBe(first);
      });

      it('should keep columns sortable while the alerts index fields are unknown', () => {
        // Not loaded yet, failed to load, or empty: sorting must not be disabled for every column
        [undefined, new Set<string>()].forEach((alertsIndexFieldNames) => {
          const columns = renderColumns(alertsIndexFieldNames);

          expect(columns.map(({ isSortable }) => isSortable)).toEqual([true, true]);
        });
      });
    });
  });

  describe('nested fields', () => {
    // ES rejects sorting on a nested field unless the sort carries `nested.path`, which the
    // alerts table does not send, so these columns must not offer sorting.
    const nestedAlertsFields: BrowserFields = {
      threat: {
        fields: {
          'threat.enrichments.matched.type': {
            category: 'threat',
            name: 'threat.enrichments.matched.type',
            type: 'string',
            aggregatable: true,
            subType: { nested: { path: 'threat.enrichments' } },
          },
          'threat.indicator.type': {
            category: 'threat',
            name: 'threat.indicator.type',
            type: 'string',
            aggregatable: true,
          },
        },
      },
    };

    it('should not make columns sortable when their field is nested, but keep other aggregatable fields sortable', async () => {
      const columns: EuiDataGridColumn[] = [
        { id: 'threat.enrichments.matched.type' },
        { id: 'threat.indicator.type' },
      ];
      const visibleColumns = columns.map((col) => col.id);
      const { result } = renderHook(
        () =>
          useColumns({
            columns,
            updateColumns: jest.fn(),
            defaultColumns,
            visibleColumns,
            updateVisibleColumns: jest.fn(),
            defaultVisibleColumns,
            alertsFields: nestedAlertsFields,
          }),
        { wrapper }
      );

      await waitFor(() =>
        expect(result.current.columnsWithFieldsData).toMatchObject([
          { id: 'threat.enrichments.matched.type', isSortable: false },
          { id: 'threat.indicator.type', isSortable: true },
        ])
      );
    });
  });

  describe('onResetColumns', () => {
    it('should restore the columns to their default value', () => {
      let columns = [...defaultColumns];
      let visibleColumns = columns.map((col) => col.id);
      const setColumns = jest.fn((updater) => {
        columns = typeof updater === 'function' ? updater(columns) : updater;
      });
      const setVisibleColumns = jest.fn((updater) => {
        visibleColumns = typeof updater === 'function' ? updater(visibleColumns) : updater;
      });

      const { result } = renderHook(
        () =>
          useColumns({
            columns,
            updateColumns: setColumns,
            defaultColumns,
            visibleColumns,
            updateVisibleColumns: setVisibleColumns,
            defaultVisibleColumns,
          }),
        { wrapper }
      );
      expect(visibleColumns).toEqual([
        'event.action',
        '@timestamp',
        'kibana.alert.duration.us',
        'kibana.alert.reason',
      ]);
      act(() => {
        result.current.onToggleColumn(defaultColumns[0].id);
      });

      expect(visibleColumns).not.toContain('event.action');
      act(() => {
        result.current.onResetColumns();
      });
      expect(visibleColumns).toEqual([
        'event.action',
        '@timestamp',
        'kibana.alert.duration.us',
        'kibana.alert.reason',
      ]);
    });
  });

  describe('onToggleColumn', () => {
    it('should correctly update columns and visibleColumns when toggling off a column', () => {
      let columns = [...defaultColumns];
      let visibleColumns = columns.map((col) => col.id);
      const setColumns = jest.fn((updater) => {
        columns = updater(columns);
      });
      const setVisibleColumns = jest.fn((updater) => {
        visibleColumns = typeof updater === 'function' ? updater(visibleColumns) : updater;
      });
      const { result } = renderHook(
        () =>
          useColumns({
            columns,
            updateColumns: setColumns,
            defaultColumns,
            visibleColumns,
            updateVisibleColumns: setVisibleColumns,
            defaultVisibleColumns,
          }),
        { wrapper }
      );
      act(() => {
        result.current.onToggleColumn(defaultColumns[0].id);
      });
      const expectedColumns = [...defaultColumns].slice(1);
      expect(columns).toMatchObject(expectedColumns);
      expect(visibleColumns).toEqual(expectedColumns.map((col) => col.id));
    });

    it('should correctly update columns and visibleColumns when toggling on a column', () => {
      let columns = [...defaultColumns].slice(1);
      let visibleColumns = columns.map((col) => col.id);
      const setColumns = jest.fn((updater) => {
        columns = updater(columns);
      });
      const setVisibleColumns = jest.fn((updater) => {
        visibleColumns = typeof updater === 'function' ? updater(visibleColumns) : updater;
      });
      const { result } = renderHook(
        () =>
          useColumns({
            columns,
            updateColumns: setColumns,
            defaultColumns,
            visibleColumns,
            updateVisibleColumns: setVisibleColumns,
            defaultVisibleColumns,
          }),
        { wrapper }
      );
      act(() => {
        result.current.onToggleColumn(defaultColumns[0].id);
      });
      const expectedColumns = [...defaultColumns];
      expect(columns).toMatchObject(expectedColumns);
      expect(visibleColumns).toEqual(expectedColumns.map((col) => col.id));
    });
  });

  describe('onColumnResize', () => {
    it("should update the columns state changing the resized column's initialWidth", async () => {
      let columns = [...defaultColumns];
      const setColumnsMock = jest.fn((updater) => {
        columns = updater(columns);
      });
      const { result, rerender } = renderHook(
        () =>
          useColumns({
            columns,
            updateColumns: setColumnsMock,
            defaultColumns,
            visibleColumns: columns.map((col) => col.id),
            updateVisibleColumns: jest.fn(),
            defaultVisibleColumns,
            alertsFields,
          }),
        { wrapper }
      );

      await act(async () => {
        result.current.onColumnResize({ columnId: '@timestamp', width: 100 });
      });

      rerender();

      expect(columns.find((c) => c.id === '@timestamp')).toEqual({
        displayAsText: 'Last updated',
        id: '@timestamp',
        initialWidth: 100,
        schema: 'datetime',
      });
    });
  });

  describe('fields', () => {
    it('should not request the internal _source field because ES cannot fetch values for it', () => {
      const columns = [...defaultColumns, { id: '_id' }, { id: '_index' }, { id: '_source' }];
      const { result } = renderHook(
        () =>
          useColumns({
            columns,
            updateColumns: jest.fn(),
            defaultColumns,
            visibleColumns: columns.map((col) => col.id),
            updateVisibleColumns: jest.fn(),
            defaultVisibleColumns,
            alertsFields,
          }),
        { wrapper }
      );

      const requested = result.current.fields.map(({ field }) => field);
      expect(requested).not.toContain('_source');
      expect(requested).toEqual(expect.arrayContaining(['_id', '_index', '@timestamp']));
      // the column itself stays, so the user can still remove it
      expect(result.current.columnsWithFieldsData.map((c) => c.id)).toContain('_source');
    });
  });
});
