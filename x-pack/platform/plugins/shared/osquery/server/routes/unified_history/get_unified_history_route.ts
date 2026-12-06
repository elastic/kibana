/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import type { IRouter, Logger } from '@kbn/core/server';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';

import { PLUGIN_ID } from '../../../common';
import {
  API_VERSIONS,
  ACTIONS_INDEX,
  ACTION_RESPONSES_DATA_STREAM_INDEX,
  MAX_FILTER_PARAM_LENGTH,
  OSQUERY_INTEGRATION_NAME,
} from '../../../common/constants';
import type { OsqueryAppContext } from '../../lib/osquery_app_context_services';
import { createInternalSavedObjectsClientForSpaceId } from '../../utils/get_internal_saved_object_client';
import type {
  UnifiedHistoryRow,
  UnifiedHistoryResponse,
  SourceFilter,
} from '../../../common/api/unified_history/types';
import { buildLiveActionsQuery } from './query_live_actions_dsl';
import { buildScheduledResponsesQuery } from './query_scheduled_responses_dsl';
import { hasConnectedRemoteClusters, prefixIndexPatternsWithCcs } from '../../utils/ccs_utils';
import { getReadEsClient } from '../../utils/get_read_es_client';
import { mergeRows } from './merge_rows';
import { decodeCursor, encodeCursor, computePaginationCursors } from './cursor_utils';
import { processLiveHistory } from './process_live_history';
import {
  getPacksForSpace,
  resolvePackFilterForKuery,
  processScheduledHistory,
  type ScheduledAggregations,
} from './process_scheduled_history';
import type { LiveActionHit } from './map_live_hit_to_row';

import { unifiedHistoryResponseSchema } from './response_schemas';

const VALID_SOURCE_FILTERS = new Set(['live', 'rule', 'scheduled', 'workflow']);

export const getUnifiedHistoryRoute = (router: IRouter, osqueryContext: OsqueryAppContext) => {
  const logger: Logger = osqueryContext.logFactory.get('unifiedHistory');
  router.versioned
    .get({
      access: 'public',
      path: '/api/osquery/history',
      security: {
        authz: {
          requiredPrivileges: [`${PLUGIN_ID}-read`],
        },
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        validate: {
          request: {
            query: schema.object({
              pageSize: schema.number({ defaultValue: 20, min: 1, max: 100 }),
              nextPage: schema.maybe(schema.string({ maxLength: 4096 })),
              kuery: schema.maybe(schema.searchFilter({ maxLength: MAX_FILTER_PARAM_LENGTH })),
              userIds: schema.maybe(schema.string({ maxLength: MAX_FILTER_PARAM_LENGTH })),
              sourceFilters: schema.maybe(
                schema.string({
                  maxLength: 64,
                  validate: (value) => {
                    const tokens = value.split(',').filter(Boolean);
                    const invalid = tokens.filter((t) => !VALID_SOURCE_FILTERS.has(t));
                    if (invalid.length) {
                      return `invalid sourceFilter values: ${invalid.join(
                        ', '
                      )}. Allowed: live, rule, scheduled, workflow`;
                    }
                  },
                })
              ),
              startDate: schema.maybe(schema.string({ maxLength: 64 })),
              endDate: schema.maybe(schema.string({ maxLength: 64 })),
              tags: schema.maybe(schema.string({ maxLength: MAX_FILTER_PARAM_LENGTH })),
              sortDirection: schema.oneOf([schema.literal('asc'), schema.literal('desc')], {
                defaultValue: 'desc',
              }),
            }),
          },
          response: {
            200: {
              body: () => unifiedHistoryResponseSchema,
            },
          },
        },
      },
      async (context, request, response) => {
        // Hoisted above the `try` so the error paths below can report which read routing was in
        // effect; the catch block is what surfaces an authorization failure on a fanned-out read.
        let cpsActive = false;

        try {
          cpsActive = await osqueryContext.isCpsActive(request);
          const [coreStart] = await osqueryContext.getStartServices();
          const clusterClient = coreStart.elasticsearch.client;
          const internalEsClient = clusterClient.asInternalUser;
          const readEsClient = getReadEsClient(clusterClient, request, cpsActive);
          // A fanned-out CPS read does not also add CCS `*:` remote expressions.
          const ccsEnabled = !cpsActive && (await hasConnectedRemoteClusters(internalEsClient));

          const spaceId = osqueryContext?.service?.getActiveSpace
            ? (await osqueryContext.service.getActiveSpace(request))?.id || DEFAULT_SPACE_ID
            : DEFAULT_SPACE_ID;

          const {
            pageSize,
            nextPage,
            kuery,
            userIds: userIdsRaw,
            sourceFilters: sourceFiltersRaw,
            startDate,
            endDate,
            tags: tagsRaw,
            sortDirection,
          } = request.query;

          const decoded = decodeCursor(nextPage);
          const userIds = userIdsRaw ? userIdsRaw.split(',').filter(Boolean) : undefined;
          let tags: string[] | undefined;
          if (tagsRaw) {
            try {
              tags = JSON.parse(tagsRaw);
            } catch {
              tags = tagsRaw.split(',').filter(Boolean);
            }
          }

          const activeFilters: Set<SourceFilter> | undefined = sourceFiltersRaw
            ? new Set(sourceFiltersRaw.split(',').filter(Boolean) as SourceFilter[])
            : undefined;

          const hasUserFilter = userIds && userIds.length > 0;
          const hasTagsFilter = tags && tags.length > 0;
          const includeLive =
            !activeFilters ||
            activeFilters.has('live') ||
            activeFilters.has('rule') ||
            activeFilters.has('workflow');
          // Scheduled queries are excluded when user or tags filters are active because
          // scheduled execution docs don't carry user_id or tags fields.
          const includeScheduled =
            (!activeFilters || activeFilters.has('scheduled')) && !hasUserFilter && !hasTagsFilter;

          const fetchSize = pageSize + 1;

          const spaceScopedClient = await createInternalSavedObjectsClientForSpaceId(
            osqueryContext,
            request
          );

          // Fetch all packs once — used for both kuery filtering and
          // resolving query names on scheduled rows.
          const packSOs = includeScheduled ? await getPacksForSpace(spaceScopedClient) : [];
          let integrationNamespaces: string[] | undefined;

          if (includeLive && osqueryContext?.service?.getIntegrationNamespaces) {
            try {
              const namespaceMap = await osqueryContext.service.getIntegrationNamespaces(
                [OSQUERY_INTEGRATION_NAME],
                spaceScopedClient,
                logger
              );
              const osqueryNamespaces = namespaceMap[OSQUERY_INTEGRATION_NAME];
              integrationNamespaces =
                osqueryNamespaces && osqueryNamespaces.length > 0 ? osqueryNamespaces : undefined;

              logger.debug(
                () => `Retrieved integration namespaces: ${JSON.stringify(namespaceMap)}`
              );
            } catch (err) {
              logger.warn(`Failed to resolve integration namespaces: ${(err as Error).message}`);
            }
          }

          let packIdsForQuery: string[] | undefined;
          let scheduleIdsForQuery: string[] | undefined;
          if (kuery && includeScheduled) {
            const resolved = resolvePackFilterForKuery(packSOs, kuery);
            packIdsForQuery = resolved.packIds;
            scheduleIdsForQuery = resolved.scheduleIds;
          }

          const actionsQuery = includeLive
            ? buildLiveActionsQuery({
                pageSize: fetchSize,
                searchAfter: decoded.actionSearchAfter,
                kuery,
                userIds,
                tags,
                spaceId,
                startDate,
                endDate,
                sortDirection,
                activeFilters,
              })
            : undefined;

          const scheduledOffset = decoded.scheduledOffset ?? 0;

          const scheduledQuery = includeScheduled
            ? buildScheduledResponsesQuery({
                cursor: decoded.scheduledCursor,
                scheduledOffset,
                pageSize,
                packIds: packIdsForQuery,
                scheduleIds: scheduleIdsForQuery,
                spaceId,
                startDate,
                endDate,
                sortDirection,
                cpsActive,
              })
            : undefined;

          const emptyScheduledResult = { aggregations: {} as ScheduledAggregations };

          const [actionsResult, scheduledResult] = await Promise.all([
            actionsQuery
              ? readEsClient.search(
                  {
                    index: prefixIndexPatternsWithCcs(`${ACTIONS_INDEX}*`, ccsEnabled),
                    ...actionsQuery,
                  },
                  { ignore: [404] }
                )
              : Promise.resolve({ hits: { hits: [] } }),
            scheduledQuery
              ? readEsClient
                  .search(
                    {
                      index: prefixIndexPatternsWithCcs(
                        `${ACTION_RESPONSES_DATA_STREAM_INDEX}-*`,
                        ccsEnabled
                      ),
                      ...scheduledQuery,
                    },
                    { ignore: [404] }
                  )
                  .catch((err) => {
                    // Graceful degradation is only intended for one case: if the osquery
                    // integration has not been upgraded yet, `planned_schedule_time` may be
                    // mapped as `keyword` instead of `date`, which makes the `max`
                    // aggregation fail with a 400. Anything else — notably a 403 when the
                    // caller cannot read the fanned-out indices — has to surface, because
                    // returning empty here is indistinguishable from "no scheduled history".
                    const statusCode = (err as { statusCode?: number }).statusCode;
                    if (statusCode !== 400) {
                      throw err;
                    }

                    logger.warn(
                      `Scheduled query aggregation failed, likely outdated integration mappings (spaceId: ${spaceId}, cpsActive: ${cpsActive}): ${err.message}`
                    );

                    return emptyScheduledResult;
                  })
              : Promise.resolve(emptyScheduledResult),
          ]);

          const liveHits = (actionsResult.hits?.hits ?? []) as LiveActionHit[];

          const { liveRows: filteredLiveRows, sortValuesMap } = await processLiveHistory({
            liveHits,
            osqueryContext,
            request,
            integrationNamespaces,
            ccsEnabled,
            cpsActive,
            logger,
          });

          const scheduledAgg = (scheduledResult.aggregations as ScheduledAggregations)
            ?.scheduled_executions;
          const scheduledBuckets = scheduledAgg?.buckets ?? [];

          const allScheduledRows = processScheduledHistory({
            scheduledBuckets,
            packSOs,
            spaceId,
          });

          const mergeResult = mergeRows<UnifiedHistoryRow>(
            filteredLiveRows,
            allScheduledRows,
            pageSize,
            scheduledOffset,
            sortDirection
          );

          const { nextActionSearchAfter, nextScheduledCursor, nextScheduledOffset } =
            computePaginationCursors({
              mergeResult,
              sortValuesMap,
              decoded,
              scheduledOffset,
            });

          let nextPageToken: string | undefined;
          if (mergeResult.hasMore) {
            nextPageToken = encodeCursor({
              actionSearchAfter: nextActionSearchAfter,
              scheduledCursor: nextScheduledCursor,
              scheduledOffset: nextScheduledOffset,
            });
          }

          const body: UnifiedHistoryResponse = {
            data: mergeResult.rows,
            nextPage: nextPageToken,
            hasMore: mergeResult.hasMore,
          };

          return response.ok({ body });
        } catch (err) {
          const error = err as Error & { statusCode?: number };
          logger.error(
            `Failed to fetch unified history (cpsActive: ${cpsActive}, indices: ${ACTIONS_INDEX}* and ${ACTION_RESPONSES_DATA_STREAM_INDEX}-*): ${error.message}`
          );

          return response.customError({
            statusCode: error.statusCode ?? 500,
            body: { message: error.message || 'Failed to fetch query history' },
          });
        }
      }
    );
};
