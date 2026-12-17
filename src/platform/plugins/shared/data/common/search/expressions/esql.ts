/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { KibanaRequest } from '@kbn/core/server';
import { i18n } from '@kbn/i18n';
import type { ISearchMethods } from '@kbn/search-types';
import type { Datatable, ExpressionFunctionDefinition } from '@kbn/expressions-plugin/common';
import { RequestAdapter } from '@kbn/inspector-plugin/common';
import { getTimeZoneFromSettings, type Filter } from '@kbn/es-query';
import { getSideEffectFunction, type KibanaContext } from '..';
import { UI_SETTINGS } from '../../constants';
import type { UiSettingsCommon } from '../..';
import { getAbsoluteTimeRange } from '../../query/timefilter/get_time';

declare global {
  interface Window {
    /**
     * Debug setting to make requests complete slower than normal. Only available on snapshots where `error_query` is enabled in ES.
     */
    ELASTIC_ESQL_DELAY_SECONDS?: number;
  }
}

type Input = KibanaContext | null;
type Output = Promise<Datatable>;

interface Arguments {
  query: string;
  timeField?: string;
  locale?: string;

  /**
   * Requests' meta for showing in Inspector
   */
  titleForInspector?: string;
  descriptionForInspector?: string;
  ignoreGlobalFilters?: boolean;
  schemaOnly?: boolean;
}

export type EsqlExpressionFunctionDefinition = ExpressionFunctionDefinition<
  'esql',
  Input,
  Arguments,
  Output
>;

interface EsqlFnArguments {
  getStartDependencies(getKibanaRequest: () => KibanaRequest): Promise<EsqlStartDependencies>;
}

interface EsqlStartDependencies {
  searchService: ISearchMethods;
  uiSettings: UiSettingsCommon;
}

export const getEsqlFn = ({ getStartDependencies }: EsqlFnArguments) => {
  const essql: EsqlExpressionFunctionDefinition = {
    name: 'esql',
    type: 'datatable',
    inputTypes: ['kibana_context', 'null'],
    help: i18n.translate('data.search.esql.help', {
      defaultMessage: 'Queries Elasticsearch using ES|QL.',
    }),
    args: {
      query: {
        aliases: ['_', 'q'],
        types: ['string'],
        help: i18n.translate('data.search.esql.query.help', {
          defaultMessage: 'An ES|QL query.',
        }),
      },
      timeField: {
        aliases: ['timeField'],
        types: ['string'],
        help: i18n.translate('data.search.essql.timeField.help', {
          defaultMessage: 'The time field to use in the time range filter set in the context.',
        }),
      },
      locale: {
        aliases: ['locale'],
        types: ['string'],
        help: i18n.translate('data.search.essql.locale.help', {
          defaultMessage: 'The locale to use.',
        }),
      },
      titleForInspector: {
        aliases: ['titleForInspector'],
        types: ['string'],
        help: i18n.translate('data.search.esql.titleForInspector.help', {
          defaultMessage: 'The title to show in Inspector.',
        }),
      },
      descriptionForInspector: {
        aliases: ['descriptionForInspector'],
        types: ['string'],
        help: i18n.translate('data.search.esql.descriptionForInspector.help', {
          defaultMessage: 'The description to show in Inspector.',
        }),
      },
      ignoreGlobalFilters: {
        types: ['boolean'],
        default: false,
        help: i18n.translate('data.search.esql.ignoreGlobalFilters.help', {
          defaultMessage: 'Whether to ignore or use global query and filters',
        }),
      },
      schemaOnly: {
        types: ['boolean'],
        default: false,
        help: i18n.translate('data.search.esql.schemaOnly.help', {
          defaultMessage:
            'Whether to resolve only the columns of the query, without reading any data',
        }),
      },
    },
    allowCache: {
      withSideEffects: (_, { inspectorAdapters }) => {
        return getSideEffectFunction(inspectorAdapters);
      },
    },
    async fn(
      input,
      {
        query,
        timeField,
        locale,
        titleForInspector,
        descriptionForInspector,
        ignoreGlobalFilters,
        schemaOnly,
      },
      { abortSignal, inspectorAdapters, getKibanaRequest, getSearchSessionId, getExecutionContext }
    ) {
      const { searchService, uiSettings } = await getStartDependencies(() => {
        const request = getKibanaRequest?.();
        if (!request) {
          throw new Error(
            'A KibanaRequest is required to run queries on the server. ' +
              'Please provide a request object to the expression execution params.'
          );
        }

        return request;
      });

      // Used for debugging & inside automated tests to simulate a slow query
      // `window` is not defined when the expression runs on the server
      const delaySeconds =
        typeof window !== 'undefined' ? window.ELASTIC_ESQL_DELAY_SECONDS : undefined;
      const delayFilter: Filter | undefined = delaySeconds
        ? {
            meta: {},
            query: {
              error_query: {
                indices: [
                  {
                    name: '*',
                    error_type: 'warning',
                    stall_time_seconds: delaySeconds,
                  },
                ],
              },
            },
          }
        : undefined;

      let timeRange = input?.timeRange;

      if (timeRange && input?.now !== undefined) {
        timeRange = getAbsoluteTimeRange(timeRange, { forceNow: new Date(input.now) });
      }

      const dateFormatTZ = await uiSettings.get<string>(UI_SETTINGS.DATEFORMAT_TZ);

      const { datatable } = await searchService.esql(
        {
          query,
          timeZone: dateFormatTZ ? getTimeZoneFromSettings(dateFormatTZ) : 'UTC',
          locale,
          kibanaQueryContext: {
            timeRange,
            timeField,
            kibanaFilters: [
              ...(ignoreGlobalFilters ? [] : (input?.filters ?? [])),
              ...(delayFilter ? [delayFilter] : []),
            ],
            kqlQuery: ignoreGlobalFilters ? undefined : input?.query,
            esqlVariables: input?.esqlVariables,
          },
          approximation: input?.isApproximate,
          projectRouting: input?.projectRouting,
          dropNullColumns: true,
          includeExecutionMetadata: true,
          columnMetadata: true,
          schemaOnly,
        },
        {
          abortSignal,
          sessionId: getSearchSessionId(),
          executionContext: getExecutionContext(),
          includeDataTable: true,
          inspector: {
            adapter: inspectorAdapters.requests ?? new RequestAdapter(),
            title:
              titleForInspector ??
              i18n.translate('data.search.dataRequest.title', {
                defaultMessage: 'Data',
              }),
            description:
              descriptionForInspector ??
              i18n.translate('data.search.es_search.dataRequest.description', {
                defaultMessage:
                  'This request queries Elasticsearch to fetch the data for the visualization.',
              }),
          },
        }
      );

      return datatable!;
    },
  };

  return essql;
};
