/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { BehaviorSubject } from 'rxjs';
import type { IUiSettingsClient } from '@kbn/core/public';
import type { DataPublicPluginStart } from '@kbn/data-plugin/public';
import { createSearchSourceMock } from '@kbn/data-plugin/common/search/search_source/mocks';
import type { Filter } from '@kbn/es-query';
import { dataViewMock } from '@kbn/discover-utils/src/__mocks__';
import type { SavedSearch } from '@kbn/saved-search-plugin/public';
import { getCsvExportLocatorParams } from './get_csv_export_locator_params';

const absoluteTime = { from: '2024-01-01T00:00:00.000Z', to: '2024-01-02T00:00:00.000Z' };
const filterOf = (key: string): Filter => ({ meta: { key, disabled: false }, query: {} });
const keysOf = (filters: Filter[] | undefined) => filters?.map(({ meta }) => meta.key);

describe('getCsvExportLocatorParams', () => {
  const services = {
    uiSettings: { get: () => false } as unknown as IUiSettingsClient,
    data: {
      query: {
        timefilter: {
          timefilter: {
            getAbsoluteTime: () => absoluteTime,
            createFilter: () => undefined,
            createRelativeFilter: () => undefined,
          },
        },
      },
    } as unknown as DataPublicPluginStart,
  };

  const createApi = ({
    searchSourceFields,
    parentFields,
    hasTimeRange = true,
    savedSearchFields,
    parentApi,
    savedObjectId,
  }: {
    searchSourceFields: Parameters<typeof createSearchSourceMock>[0];
    parentFields?: Parameters<typeof createSearchSourceMock>[0];
    hasTimeRange?: boolean;
    savedSearchFields?: Partial<SavedSearch>;
    parentApi?: object;
    savedObjectId?: string;
  }) => {
    const searchSource = createSearchSourceMock(searchSourceFields);
    if (parentFields) {
      searchSource.setParent(createSearchSourceMock(parentFields));
    }
    return {
      savedSearch$: new BehaviorSubject({
        searchSource,
        columns: ['column_a'],
        sort: [['@timestamp', 'desc']],
        ...savedSearchFields,
      } as unknown as SavedSearch),
      hasTimeRange: () => hasTimeRange,
      ...(savedObjectId ? { savedObjectId$: new BehaviorSubject(savedObjectId) } : {}),
      ...(parentApi ? { parentApi } : {}),
    };
  };

  describe('Classic', () => {
    it('describes the state of the panel without referencing the saved search', async () => {
      const api = createApi({
        searchSourceFields: { index: dataViewMock, query: { query: 'a: 1', language: 'kuery' } },
        savedObjectId: 'saved-search-id',
      });

      const params = await getCsvExportLocatorParams(api, services);

      expect(params).toEqual({
        dataViewId: dataViewMock.id,
        query: { query: 'a: 1', language: 'kkuery'.slice(1) },
        filters: [],
        columns: ['column_a'],
        sort: [['@timestamp', 'desc']],
      });
    });

    it('sends the spec of an ad hoc data view', async () => {
      const adHocDataView = {
        ...dataViewMock,
        isPersisted: () => false,
        toMinimalSpec: () => ({ id: 'ad-hoc', title: 'logs-*' }),
      } as unknown as typeof dataViewMock;
      const api = createApi({ searchSourceFields: { index: adHocDataView } });

      const params = await getCsvExportLocatorParams(api, services);

      expect(params.dataViewId).toBeUndefined();
      expect(params.dataViewSpec).toEqual({ id: 'ad-hoc', title: 'logs-*' });
    });

    it('merges the filters of the parents before the ones of the panel', async () => {
      const api = createApi({
        searchSourceFields: { index: dataViewMock, filter: [filterOf('panel')] },
        parentFields: { filter: [filterOf('time'), filterOf('dashboard')] },
      });

      const { filters } = await getCsvExportLocatorParams(api, services);

      expect(keysOf(filters)).toEqual(['time', 'dashboard', 'panel']);
    });

    it('uses the query of the dashboard when the panel does not have one', async () => {
      const api = createApi({
        searchSourceFields: { index: dataViewMock, query: { query: '', language: 'kuery' } },
        parentFields: { query: { query: 'dashboard: query', language: 'kuery' } },
      });

      const { query, filters } = await getCsvExportLocatorParams(api, services);

      expect(query).toEqual({ query: 'dashboard: query', language: 'kuery' });
      expect(filters).toEqual([]);
    });

    it('keeps the query of the panel and sends the one of the dashboard as a filter', async () => {
      const api = createApi({
        searchSourceFields: {
          index: dataViewMock,
          query: { query: 'panel: query', language: 'kuery' },
        },
        parentFields: { query: { query: 'dashboard: query', language: 'kuery' } },
      });

      const { query, filters } = await getCsvExportLocatorParams(api, services);

      expect(query).toEqual({ query: 'panel: query', language: 'kuery' });
      expect(filters).toHaveLength(1);
      expect(filters?.[0]).toEqual(
        expect.objectContaining({
          meta: expect.objectContaining({ type: 'custom', negate: false, disabled: false }),
          bool: expect.any(Object),
        })
      );
    });

    it('does not send a time range when the time range of the panel is in its filters', async () => {
      const api = createApi({ searchSourceFields: { index: dataViewMock }, hasTimeRange: true });

      expect((await getCsvExportLocatorParams(api, services)).timeRange).toBeUndefined();
    });

    it('sends the time range of the page when the panel does not have one', async () => {
      const api = createApi({ searchSourceFields: { index: dataViewMock }, hasTimeRange: false });

      expect((await getCsvExportLocatorParams(api, services)).timeRange).toEqual(absoluteTime);
    });

    it('sends empty columns and sort to keep a saved search from replacing them', async () => {
      const api = createApi({
        searchSourceFields: { index: dataViewMock },
        savedSearchFields: { columns: undefined, sort: undefined },
      });

      const { columns, sort } = await getCsvExportLocatorParams(api, services);

      expect(columns).toEqual([]);
      expect(sort).toEqual([]);
    });
  });

  describe('ES|QL', () => {
    const esqlQuery = { esql: 'FROM logs | LIMIT 10' };

    it('sends the query as it is, with the saved search and the filters of the parent', async () => {
      const api = createApi({
        searchSourceFields: { query: esqlQuery },
        parentFields: { filter: [filterOf('time')] },
        savedObjectId: 'saved-search-id',
        savedSearchFields: { columns: ['column_a'] },
      });

      const params = await getCsvExportLocatorParams(api, services);

      expect(params.savedSearchId).toBe('saved-search-id');
      expect(params.query).toEqual(esqlQuery);
      expect(keysOf(params.filters)).toEqual(['time']);
      expect(params.columns).toEqual(['column_a']);
      expect(params.dataViewId).toBeUndefined();
      expect(params.dataViewSpec).toBeUndefined();
    });

    it('does not reference a saved search for a by-value panel', async () => {
      const api = createApi({ searchSourceFields: { query: esqlQuery } });

      expect(await getCsvExportLocatorParams(api, services)).not.toHaveProperty('savedSearchId');
    });

    it('includes the ES|QL variables of the dashboard', async () => {
      const esqlVariables = [{ key: 'crew_id', value: '123', type: 'values' }];
      const api = createApi({
        searchSourceFields: { query: esqlQuery },
        parentApi: { esqlVariables$: new BehaviorSubject(esqlVariables) },
      });

      expect((await getCsvExportLocatorParams(api, services)).esqlVariables).toEqual(esqlVariables);
    });

    it('does not include ES|QL variables when the dashboard has none', async () => {
      const api = createApi({
        searchSourceFields: { query: esqlQuery },
        parentApi: { esqlVariables$: new BehaviorSubject([]) },
      });

      expect(await getCsvExportLocatorParams(api, services)).not.toHaveProperty('esqlVariables');
    });
  });
});
