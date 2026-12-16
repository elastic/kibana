/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import { schema } from '@kbn/config-schema';
import type { ElasticsearchClient, IRouter, PluginInitializerContext } from '@kbn/core/server';
import {
  getColumnsFromDescribeResponse,
  getNamedParams,
  getSourceCommandQueryFromESQLQuery,
  fixESQLQueryWithVariables,
  parseTimeFieldFromESQLQuery,
} from '@kbn/esql-utils';
import { ESQLVariableType, SOURCE_INFO_ROUTE } from '@kbn/esql-types';
import { buildEsQuery, getTimeZoneFromSettings } from '@kbn/es-query';
import { getTime, getEsQueryConfig } from '@kbn/data-plugin/common';
import type { ESQLColumn, ESQLSearchResponse } from '@kbn/es-types';
import type { Logger } from '@kbn/logging';
import { getErrorStatusCode, recordRouteFailure, recordRouteSuccess } from '../metrics';
import { getMaxNestingDepth, MAX_NESTING_DEPTH } from './nesting_depth';
import { routeSecurity } from './route_security';
import {
  ES_TIMESTAMP_FIELD_NAME,
  getTimeFieldLookup,
  isTimeRole,
  resolveTimeFieldOfSources,
} from './time_field';

const DATE_FORMAT_TZ_SETTING = 'dateFormat:tz';
const QUERY_ERROR_STATUS_CODES = new Set([400, 404]);

const esqlVariableValueSchema = schema.oneOf([
  schema.string({ maxLength: 10000 }),
  schema.number(),
  schema.arrayOf(schema.oneOf([schema.string({ maxLength: 10000 }), schema.number()]), {
    maxSize: 1000,
  }),
]);

const esqlVariableTypeSchema = schema.oneOf([
  schema.literal(ESQLVariableType.TIME_LITERAL),
  schema.literal(ESQLVariableType.FIELDS),
  schema.literal(ESQLVariableType.VALUES),
  schema.literal(ESQLVariableType.MULTI_VALUES),
  schema.literal(ESQLVariableType.FUNCTIONS),
]);

interface DescribeArgs {
  query: string;
  params?: ReturnType<typeof getNamedParams>;
  projectRouting?: string;
  filter?: ReturnType<typeof buildEsQuery>;
  timeZone: string;
}

// DESCRIBE answers with one row per column of the query and reads no data.
const describeQuery = async (
  client: ElasticsearchClient,
  { query, params, projectRouting, filter, timeZone }: DescribeArgs
): Promise<ESQLColumn[]> => {
  const result = (await client.esql.query({
    query: `${query}\n| DESCRIBE`,
    ...(params?.length ? { params } : {}),
    ...(projectRouting ? { project_routing: projectRouting } : {}),
    ...(filter ? { filter } : {}),
    time_zone: timeZone,
  })) as unknown as ESQLSearchResponse;
  return getColumnsFromDescribeResponse(result);
};

const toSourceInfoColumns = (columns: ESQLColumn[]) =>
  columns.map(({ name, type, original_types, _meta }) => ({
    name,
    esType: type,
    ...(original_types?.length ? { originalTypes: original_types } : {}),
    ...(_meta !== undefined ? { columnMeta: _meta } : {}),
  }));

const getTimeFieldOfSchema = (columns: ESQLColumn[]): string | null => {
  const timestamp = columns.find(({ name }) => name === ES_TIMESTAMP_FIELD_NAME);
  return isTimeRole(timestamp?._meta?.role) ? ES_TIMESTAMP_FIELD_NAME : null;
};

/**
 * What a client can ask for next to the schema of a query, so that it needs one request: the fields
 * of the queried dataset (the schema of the source command alone) and the time field.
 *
 * The time field is the one the query names or, when `@timestamp` is a time column of its sources,
 * that one. The pipeline of a query can drop or replace the column, so its own schema only tells for a
 * query that is its source command alone. For any other query the schema of the dataset tells, when
 * it is asked for anyway, and otherwise the sources are asked for that one column. All of it runs
 * while the schema of the query is resolved.
 */
const startSourceLookups = ({
  client,
  query,
  projectRouting,
  timeZone,
  includeTimeField,
  includeDataset,
  logger,
}: {
  client: ElasticsearchClient;
  query: string;
  projectRouting: string | undefined;
  timeZone: string;
  includeTimeField: boolean;
  includeDataset: boolean;
  logger: Logger;
}) => {
  const lookup = getTimeFieldLookup(query, projectRouting);
  const datasetQuery = includeDataset ? getSourceCommandQueryFromESQLQuery(query) : '';
  const datasetRequest =
    datasetQuery && !lookup.isSourceCommandOnly
      ? describeQuery(client, {
          query: datasetQuery,
          projectRouting: lookup.projectRouting,
          timeZone,
        }).catch(() => undefined)
      : undefined;

  const readsSchema =
    lookup.isSourceCommandOnly || (datasetRequest !== undefined && lookup.isSingleSourceList);
  const timeFieldOfSources =
    includeTimeField && !lookup.timeField && !readsSchema
      ? resolveTimeFieldOfSources(client, lookup, logger)
      : undefined;

  return {
    /** With the columns of the query, when it was described. What could not be resolved is left out. */
    resolve: async (columns?: ESQLColumn[]) => {
      const datasetColumns = lookup.isSourceCommandOnly ? columns : await datasetRequest;
      // `null` is a query without a time field.
      const timeField =
        lookup.timeField ??
        (timeFieldOfSources
          ? ((await timeFieldOfSources) ?? null)
          : datasetColumns && getTimeFieldOfSchema(datasetColumns));

      return {
        ...(includeTimeField && timeField !== undefined && { timeField }),
        ...(datasetQuery &&
          datasetColumns && { datasetColumns: toSourceInfoColumns(datasetColumns) }),
      };
    },
  };
};

export const registerGetSourceInfoRoute = (
  router: IRouter,
  { logger }: PluginInitializerContext
) => {
  router.post(
    {
      path: SOURCE_INFO_ROUTE,
      security: routeSecurity,
      validate: {
        body: schema.object({
          query: schema.string({ maxLength: 1000000 }),
          projectRouting: schema.maybe(schema.string({ maxLength: 10000 })),
          timeRange: schema.maybe(
            schema.object({
              from: schema.string({ maxLength: 100 }),
              to: schema.string({ maxLength: 100 }),
            })
          ),
          timeFieldName: schema.maybe(schema.string({ maxLength: 1000 })),
          includeTimeField: schema.maybe(schema.boolean()),
          includeDataset: schema.maybe(schema.boolean()),
          esqlVariables: schema.maybe(
            schema.arrayOf(
              schema.object({
                key: schema.string({ maxLength: 1000 }),
                value: esqlVariableValueSchema,
                type: esqlVariableTypeSchema,
              }),
              { maxSize: 1000 }
            )
          ),
        }),
      },
    },
    async (requestHandlerContext, request, response) => {
      const {
        query,
        projectRouting,
        timeRange,
        timeFieldName,
        includeTimeField = false,
        includeDataset = false,
        esqlVariables,
      } = request.body;

      if (getMaxNestingDepth(query) > MAX_NESTING_DEPTH) {
        return response.badRequest({
          body: 'Query nesting depth exceeds the maximum allowed limit',
        });
      }

      const core = await requestHandlerContext.core;
      const client = core.elasticsearch.client.asCurrentUser;
      let sourceLookups: ReturnType<typeof startSourceLookups> | undefined;
      try {
        const fixedQuery = fixESQLQueryWithVariables(query, esqlVariables ?? []);
        const namedParams = getNamedParams(fixedQuery, timeRange, esqlVariables);

        const esQueryConfigs = getEsQueryConfig(
          core.uiSettings.client as Parameters<typeof getEsQueryConfig>[0]
        );
        const dateFormatTZ = await core.uiSettings.client.get<string>(DATE_FORMAT_TZ_SETTING);
        const timeZone = getTimeZoneFromSettings(dateFormatTZ ?? 'UTC');

        // `TBUCKET(<count>)` needs the time range as a filter on @timestamp, even to be described.
        // The query can tell the time field (TBUCKET, or the column used with ?_tstart / ?_tend).
        const timeFilterField =
          timeFieldName ?? (timeRange ? parseTimeFieldFromESQLQuery(fixedQuery) : undefined);
        const timeFilter =
          timeRange && timeFilterField
            ? getTime(undefined, timeRange, { fieldName: timeFilterField })
            : undefined;
        const filter = timeFilter
          ? buildEsQuery(undefined, [], [timeFilter], esQueryConfigs)
          : undefined;

        if (includeTimeField || includeDataset) {
          // The query as the client has it, without its variables replaced: the client keeps the
          // answers by that query.
          sourceLookups = startSourceLookups({
            client,
            query,
            projectRouting,
            timeZone,
            includeTimeField,
            includeDataset,
            logger: logger.get(),
          });
        }

        let describedColumns: ESQLColumn[];
        try {
          describedColumns = await describeQuery(client, {
            query: fixedQuery,
            params: namedParams,
            projectRouting,
            filter,
            timeZone,
          });
        } catch (error) {
          // Invalid or partial queries (e.g. while typing) are client errors, not worth an error log.
          if (getErrorStatusCode(error) >= 500) {
            const message = error instanceof Error ? error.message : String(error);
            logger.get().error(`Failed to fetch ES|QL source info columns: ${message}`, {
              tags: ['esql', 'source_info'],
              error: {
                stack_trace: error instanceof Error ? error.stack : undefined,
              },
            });
          }
          throw error;
        }

        const sourceInfo = await sourceLookups?.resolve(describedColumns);

        recordRouteSuccess('source_info');
        return response.ok({
          body: { columns: toSourceInfoColumns(describedColumns), ...sourceInfo },
        });
      } catch (error) {
        const statusCode = getErrorStatusCode(error);
        const message = error instanceof Error ? error.message : String(error);
        // Errors in the query text (invalid or partial query, unknown index) are expected while
        // typing: answer 200 with no columns and the error, which clients treat as a failure.
        const isQueryError = QUERY_ERROR_STATUS_CODES.has(statusCode);
        recordRouteFailure('source_info', isQueryError ? 200 : statusCode, {
          'error.type': String(statusCode),
        });
        if (isQueryError) {
          // The sources can still tell the dataset and the time field of a query with an invalid pipeline.
          const sourceInfo = await sourceLookups?.resolve();
          return response.ok({
            body: { columns: [], error: { statusCode, message }, ...sourceInfo },
          });
        }
        return response.customError({ statusCode, body: { message } });
      }
    }
  );
};
