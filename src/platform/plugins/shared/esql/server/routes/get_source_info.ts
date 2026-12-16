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
  fixESQLQueryWithVariables,
  parseTimeFieldFromESQLQuery,
} from '@kbn/esql-utils';
import { ESQLVariableType, SOURCE_INFO_ROUTE } from '@kbn/esql-types';
import { buildEsQuery, getTimeZoneFromSettings } from '@kbn/es-query';
import { getTime, getEsQueryConfig } from '@kbn/data-plugin/common';
import type { ESQLColumn, ESQLSearchResponse } from '@kbn/es-types';
import type { Logger } from '@kbn/logging';
import { getErrorStatusCode, recordRouteFailure, recordRouteSuccess } from '../metrics';
import {
  ES_TIMESTAMP_FIELD_NAME,
  getMaxNestingDepth,
  getTimeFieldLookup,
  isTimeRole,
  MAX_NESTING_DEPTH,
  resolveTimeFieldOfSources,
} from './get_timefield';
import { routeSecurity } from './route_security';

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

/**
 * Resolves the time field of the query next to its schema, so a client needs one request for both.
 * The schema of a query that is its source command alone already says whether `@timestamp` is a time
 * column. Any other query can drop or replace the column, so its sources are asked, while the schema
 * request runs. `null` is a query without a time field.
 */
const startTimeFieldLookup = (
  client: ElasticsearchClient,
  query: string,
  projectRouting: string | undefined,
  logger: Logger
) => {
  const lookup = getTimeFieldLookup(query, projectRouting);
  const readsSchema = !lookup.timeField && lookup.isSourceCommandOnly;
  const fromSources = readsSchema
    ? undefined
    : Promise.resolve(lookup.timeField ?? resolveTimeFieldOfSources(client, lookup, logger));

  return {
    /** With the columns of the query. `undefined`: the schema is needed and was not resolved. */
    resolve: async (columns?: ESQLColumn[]): Promise<string | null | undefined> => {
      if (fromSources) {
        return (await fromSources) ?? null;
      }
      if (!columns) {
        return undefined;
      }
      const role = columns.find(({ name }) => name === ES_TIMESTAMP_FIELD_NAME)?._meta?.role;
      return isTimeRole(role) ? ES_TIMESTAMP_FIELD_NAME : null;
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
      const { query, projectRouting, timeRange, timeFieldName, includeTimeField, esqlVariables } =
        request.body;

      if (getMaxNestingDepth(query) > MAX_NESTING_DEPTH) {
        return response.badRequest({
          body: 'Query nesting depth exceeds the maximum allowed limit',
        });
      }

      const core = await requestHandlerContext.core;
      const client = core.elasticsearch.client.asCurrentUser;
      let timeFieldLookup: ReturnType<typeof startTimeFieldLookup> | undefined;
      try {
        const fixedQuery = fixESQLQueryWithVariables(query, esqlVariables ?? []);
        if (includeTimeField) {
          timeFieldLookup = startTimeFieldLookup(client, fixedQuery, projectRouting, logger.get());
        }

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

        let describeResult: Pick<ESQLSearchResponse, 'columns' | 'values'>;
        try {
          // DESCRIBE answers with one row per column of the query and reads no data.
          describeResult = (await client.esql.query({
            query: `${fixedQuery}\n| DESCRIBE`,
            ...(namedParams.length ? { params: namedParams } : {}),
            ...(projectRouting ? { project_routing: projectRouting } : {}),
            ...(filter ? { filter } : {}),
            time_zone: timeZone,
          })) as unknown as ESQLSearchResponse;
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

        const describedColumns = getColumnsFromDescribeResponse(describeResult);

        const columns = describedColumns.map(({ name, type, original_types, _meta }) => ({
          name,
          esType: type,
          ...(original_types?.length ? { originalTypes: original_types } : {}),
          ...(_meta !== undefined ? { columnMeta: _meta } : {}),
        }));

        const timeField = await timeFieldLookup?.resolve(describedColumns);

        recordRouteSuccess('source_info');
        return response.ok({ body: { columns, ...(timeField !== undefined && { timeField }) } });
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
          // The sources can still tell the time field of a query whose pipeline is invalid.
          const timeField = await timeFieldLookup?.resolve();
          return response.ok({
            body: {
              columns: [],
              error: { statusCode, message },
              ...(timeField !== undefined && { timeField }),
            },
          });
        }
        return response.customError({ statusCode, body: { message } });
      }
    }
  );
};
