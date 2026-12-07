/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { ControlValuesSource } from '@kbn/controls-constants';
import type { DataControlState } from '@kbn/controls-schemas';
import { DataViewSource, EsqlSource } from '@kbn/data-source';
import type { DataSource } from '@kbn/data-source';
import { getIndexPatternFromESQLQuery, getProjectRoutingFromEsqlQuery } from '@kbn/esql-utils';
import { i18n } from '@kbn/i18n';
import { apiPublishesProjectRouting } from '@kbn/presentation-publishing';
import { coreServices, dataViewsService } from '../../services/kibana_services';

/** The part of the state of a data control that picks the source its values come from. */
export type DataControlSourceState = Partial<
  Pick<DataControlState, 'values_source' | 'data_view_id' | 'esql_query'>
>;

const isEsqlSource = ({ values_source: valuesSource }: DataControlSourceState) =>
  valuesSource === ControlValuesSource.ESQL;

/**
 * Whether two states pick the same source: the same data view, or the same query text. A new query
 * text is resolved again, as it can read another dataset.
 */
export const isSameControlSource = (
  a: DataControlSourceState,
  b: DataControlSourceState
): boolean =>
  isEsqlSource(a) === isEsqlSource(b) &&
  (isEsqlSource(a)
    ? (a.esql_query ?? '') === (b.esql_query ?? '')
    : (a.data_view_id ?? '') === (b.data_view_id ?? ''));

const getQueryTarget = (query: string = '') =>
  [getIndexPatternFromESQLQuery(query), getProjectRoutingFromEsqlQuery(query)].join();

/**
 * Whether two states read the same values: the same field of the same data view, or the same column
 * of a query on the same `FROM` target and project routing. Editing the rest of a query keeps them
 * the same.
 */
export const isSameValuesSource = (
  a: DataControlSourceState & Pick<DataControlState, 'field_name'>,
  b: DataControlSourceState & Pick<DataControlState, 'field_name'>
): boolean =>
  isEsqlSource(a) === isEsqlSource(b) &&
  (a.field_name ?? '') === (b.field_name ?? '') &&
  (isEsqlSource(a)
    ? getQueryTarget(a.esql_query) === getQueryTarget(b.esql_query)
    : (a.data_view_id ?? '') === (b.data_view_id ?? ''));

/** The data source a control reads its values from: a data view, or what an ES|QL query reads. */
export const resolveControlSource = async (
  state: DataControlSourceState,
  { parentApi }: { parentApi?: unknown } = {}
): Promise<DataSource> => {
  if (!isEsqlSource(state)) {
    return new DataViewSource(await dataViewsService.get(state.data_view_id ?? ''));
  }
  if (!state.esql_query) {
    throw new Error(
      i18n.translate('controls.dataControl.esqlMissingQuery', {
        defaultMessage: 'Variable control is missing a query',
      })
    );
  }
  return EsqlSource.forDataset({
    query: state.esql_query,
    http: coreServices.http,
    projectRouting: apiPublishesProjectRouting(parentApi)
      ? parentApi.projectRouting$.value
      : undefined,
  });
};
