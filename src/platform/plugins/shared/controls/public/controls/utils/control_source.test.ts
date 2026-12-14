/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { BehaviorSubject } from 'rxjs';
import { ControlValuesSource } from '@kbn/controls-constants';
import { EsqlSource } from '@kbn/data-source';
import type { DataView } from '@kbn/data-views-plugin/common';
import { coreServices, dataViewsService } from '../../services/kibana_services';
import { isSameControlSource, resolveControlSource } from './control_source';

describe('control source', () => {
  const dataView = { id: 'myDataViewId' } as DataView;
  const esqlSource = { kind: 'esql' } as EsqlSource;
  const mockForDataset = jest.spyOn(EsqlSource, 'forDataset');

  beforeEach(() => {
    jest.clearAllMocks();
    dataViewsService.get = jest.fn().mockResolvedValue(dataView);
    mockForDataset.mockResolvedValue(esqlSource);
  });

  describe('isSameControlSource', () => {
    const field = { values_source: ControlValuesSource.FIELD, data_view_id: 'myDataViewId' };
    const esql = { values_source: ControlValuesSource.ESQL, esql_query: 'FROM logs' };

    it('compares a field control by its data view only', () => {
      expect(isSameControlSource(field, { ...field, esql_query: 'FROM other' })).toBe(true);
      expect(isSameControlSource(field, { ...field, data_view_id: 'otherDataViewId' })).toBe(false);
    });

    it('compares a query control by the text of its query only', () => {
      expect(isSameControlSource(esql, { ...esql, data_view_id: 'derivedDataViewId' })).toBe(true);
      expect(isSameControlSource(esql, { ...esql, esql_query: 'FROM logs | LIMIT 1' })).toBe(false);
    });

    it('tells a field control from a query control, even with the same ids', () => {
      expect(
        isSameControlSource(
          { ...field, esql_query: 'FROM logs' },
          { ...esql, data_view_id: 'myDataViewId' }
        )
      ).toBe(false);
    });

    it('treats a control without a values source as a field control', () => {
      expect(isSameControlSource({ data_view_id: 'myDataViewId' }, field)).toBe(true);
    });
  });

  it('resolves a data view by its id, without reading any query', async () => {
    const source = await resolveControlSource({
      values_source: ControlValuesSource.FIELD,
      data_view_id: 'myDataViewId',
      esql_query: 'FROM logs',
    });

    expect(source.kind === 'index-pattern' && source.getDataView()).toBe(dataView);
    expect(dataViewsService.get).toHaveBeenCalledWith('myDataViewId');
    expect(mockForDataset).not.toHaveBeenCalled();
  });

  it('resolves a query to an ES|QL source of what it reads, with no data view', async () => {
    const parentApi = { projectRouting$: new BehaviorSubject<string | undefined>('_alias:*') };

    expect(
      await resolveControlSource(
        { values_source: ControlValuesSource.ESQL, esql_query: 'FROM logs | STATS BY os' },
        { parentApi }
      )
    ).toBe(esqlSource);
    expect(mockForDataset).toHaveBeenCalledWith({
      query: 'FROM logs | STATS BY os',
      http: coreServices.http,
      projectRouting: '_alias:*',
    });
    expect(dataViewsService.get).not.toHaveBeenCalled();
  });

  it('fails for a query control without a query', async () => {
    await expect(
      resolveControlSource({ values_source: ControlValuesSource.ESQL, esql_query: '' })
    ).rejects.toThrow('Variable control is missing a query');
  });
});
