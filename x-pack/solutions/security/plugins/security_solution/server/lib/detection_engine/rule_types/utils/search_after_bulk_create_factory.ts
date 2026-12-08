/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { identity } from 'lodash';
import type { estypes } from '@elastic/elasticsearch';
import { isMaximumResponseSizeExceededError } from '@kbn/es-errors';
import { singleSearchAfter } from './single_search_after';
import { getNoReadableShardsWarning, hasZeroShards } from './no_readable_shards';
import { filterEventsAgainstList } from './large_list_filters/filter_events_against_list';
import { sendAlertTelemetryEvents } from './send_telemetry_events';
import { buildEventsSearchQuery } from './build_events_query';
import {
  createSearchAfterReturnType,
  createSearchAfterReturnTypeFromResponse,
  getTotalHitsValue,
  mergeReturns,
  getSafeSortIds,
  getSafeNanosSortIds,
  getUnusableCursorWarning,
} from './utils';
import type {
  SearchAfterAndBulkCreateParams,
  SearchAfterAndBulkCreateReturnType,
  SignalSourceHit,
  LoggedRequestsConfig,
} from '../types';
import { withSecuritySpan } from '../../../../utils/with_security_span';
import type { GenericBulkCreateResponse } from '../factories';
import type { RulePreviewLoggedRequest } from '../../../../../common/api/detection_engine/rule_preview/rule_preview.gen';

import type { DetectionAlertLatest } from '../../../../../common/api/detection_engine/model/alerts';
import * as i18n from '../translations';

const createLoggedRequestsConfig = (
  isLoggedRequestsEnabled: boolean | undefined,
  sortIds: estypes.SortResults | undefined,
  page: number
): LoggedRequestsConfig | undefined => {
  if (!isLoggedRequestsEnabled) {
    return undefined;
  }
  const description = sortIds
    ? i18n.FIND_EVENTS_AFTER_CURSOR_DESCRIPTION(JSON.stringify(sortIds))
    : i18n.FIND_EVENTS_DESCRIPTION;

  return {
    type: 'findDocuments',
    description,
    skipRequestQuery: page > 2, // skipping query logging for performance reasons, so we won't overwhelm Kibana with large response size
  };
};

export interface SearchAfterAndBulkCreateFactoryParams extends SearchAfterAndBulkCreateParams {
  bulkCreateExecutor: (params: {
    enrichedEvents: SignalSourceHit[];
    toReturn: SearchAfterAndBulkCreateReturnType;
  }) => Promise<GenericBulkCreateResponse<DetectionAlertLatest>>;
  getWarningMessage: () => string;
}

export const searchAfterAndBulkCreateFactory = async ({
  sharedParams,
  enrichment = identity,
  eventsTelemetry,
  filter,
  services,
  sortOrder,
  trackTotalHits,
  additionalFilters,
  bulkCreateExecutor,
  getWarningMessage,
  isLoggedRequestsEnabled,
  maxSignalsOverride,
}: SearchAfterAndBulkCreateFactoryParams): Promise<SearchAfterAndBulkCreateReturnType> => {
  const {
    inputIndex: inputIndexPattern,
    runtimeMappings,
    searchAfterSize: pageSize,
    primaryTimestamp,
    secondaryTimestamp,
    dateNanosTimestampFields,
    mixedTimestampFields,
    unprocessedExceptions: exceptionsList,
    tuple,
    ruleExecutionLogger,
    listClient,
  } = sharedParams;

  return withSecuritySpan('searchAfterAndBulkCreate', async () => {
    let toReturn = createSearchAfterReturnType();
    let searchingIteration = 0;
    let totalEventsFound = 0;
    const loggedRequests: RulePreviewLoggedRequest[] = [];
    const hasDateNanosTimestampFields = dateNanosTimestampFields.length > 0;

    // sortId tells us where to start our next consecutive search_after query
    let sortIds: estypes.SortResults | undefined;

    const maxSignals = maxSignalsOverride ?? tuple.maxSignals;
    let searchSize = Math.ceil(Math.min(maxSignals, pageSize));

    while (toReturn.createdSignalsCount <= maxSignals) {
      const cycleNum = `cycle ${searchingIteration++}`;
      try {
        ruleExecutionLogger.trace(
          `${cycleNum}: Searching events\nSearching events after cursor ${JSON.stringify(
            sortIds
          )} in index pattern "${inputIndexPattern}".`
        );

        const searchAfterQuery = buildEventsSearchQuery({
          aggregations: undefined,
          index: inputIndexPattern,
          from: tuple.from.toISOString(),
          to: tuple.to.toISOString(),
          runtimeMappings,
          filter,
          size: searchSize,
          sortOrder,
          searchAfterSortIds: sortIds,
          primaryTimestamp,
          secondaryTimestamp,
          trackTotalHits,
          additionalFilters,
          dateNanosTimestampFields,
          mixedTimestampFields,
        });
        const {
          searchResult,
          searchDuration,
          searchErrors,
          searchWarnings,
          loggedRequests: singleSearchLoggedRequests = [],
        } = await singleSearchAfter({
          searchRequest: searchAfterQuery,
          services,
          ruleExecutionLogger,
          loggedRequestsConfig: createLoggedRequestsConfig(
            isLoggedRequestsEnabled,
            sortIds,
            searchingIteration
          ),
        });
        toReturn = mergeReturns([
          toReturn,
          createSearchAfterReturnTypeFromResponse({
            searchResult,
            primaryTimestamp,
          }),
          createSearchAfterReturnType({
            searchAfterTimes: [searchDuration],
            errors: searchErrors,
            nonGapErrors: searchErrors,
            warningMessages: searchWarnings,
          }),
        ]);
        loggedRequests.push(...singleSearchLoggedRequests);

        if (searchErrors.length === 0 && hasZeroShards(searchResult)) {
          toReturn.warningMessages.push(
            getNoReadableShardsWarning({
              inputIndex: inputIndexPattern,
              cpsLinkedProjects: sharedParams.cpsData?.linkedProjects,
            })
          );
          break;
        }

        // determine if there are any candidate signals to be processed
        const totalHits = getTotalHitsValue(searchResult.hits.total);
        const lastHitSort = searchResult.hits.hits[searchResult.hits.hits.length - 1]?.sort;
        // with date_nanos, sort values are formatted ISO strings which round-trip exactly;
        // getSafeSortIds would corrupt them (its null branch produces an out-of-range cursor)
        const lastSortIds = hasDateNanosTimestampFields
          ? getSafeNanosSortIds(lastHitSort)
          : getSafeSortIds(lastHitSort);

        if (totalHits === 0 || searchResult.hits.hits.length === 0) {
          ruleExecutionLogger.trace(
            `${cycleNum}: No results found\nFound 0 events after cursor ${JSON.stringify(sortIds)}.`
          );
          break;
        } else {
          totalEventsFound += searchResult.hits.hits.length;
          ruleExecutionLogger.trace(
            `${cycleNum}: Results found\nFound ${
              searchResult.hits.hits.length
            } of total ${totalHits} events after cursor ${JSON.stringify(
              sortIds
            )}. Last cursor: ${JSON.stringify(lastSortIds)}.`
          );
        }

        // filter out the search results that match with the values found in the list.
        // the resulting set are signals to be indexed, given they are not duplicates
        // of signals already present in the signals index.
        const [includedEvents, _] = await filterEventsAgainstList({
          listClient,
          exceptionsList,
          ruleExecutionLogger,
          events: searchResult.hits.hits,
        });

        // only bulk create if there are filteredEvents leftover
        // if there isn't anything after going through the value list filter
        // skip the call to bulk create and proceed to the next search_after,
        // if there is a sort id to continue the search_after with.
        if (includedEvents.length !== 0) {
          const enrichedEvents = await enrichment(includedEvents);
          const bulkCreateResult = await bulkCreateExecutor({
            enrichedEvents,
            toReturn,
          });

          ruleExecutionLogger.trace(
            `${cycleNum}: Created alerts from enriched events\nCreated ${bulkCreateResult.createdItemsCount} alerts from ${enrichedEvents.length} events.`
          );

          sendAlertTelemetryEvents(
            enrichedEvents,
            bulkCreateResult.createdItems,
            eventsTelemetry,
            ruleExecutionLogger
          );

          if (bulkCreateResult.alertsWereTruncated) {
            toReturn.warningMessages.push(getWarningMessage());
            break;
          }
        }

        if (hasDateNanosTimestampFields && searchResult.hits.hits.length < searchSize) {
          ruleExecutionLogger.trace(
            `${cycleNum}: Last page reached\nFound ${searchResult.hits.hits.length} of the ${searchSize} requested events, so no further pages exist.`
          );
          break;
        }

        const cursorWarning = hasDateNanosTimestampFields
          ? getUnusableCursorWarning(lastSortIds, sortIds)
          : undefined;
        if (cursorWarning != null) {
          toReturn.warningMessages.push(cursorWarning);
          ruleExecutionLogger.warn(`${cycleNum}: ${cursorWarning}`);
          break;
        }

        // ES can return negative sort id for date field, when sort order set to desc
        // this could happen when event has empty sort field
        // https://github.com/elastic/kibana/issues/174573 (happens to IM rule only since it uses desc order for events search)
        // when negative sort id used in subsequent request it fails, so when negative sort value found we don't do next request
        const hasNegativeNumber = lastSortIds?.some((val) => Number(val) < 0);
        if (lastSortIds != null && lastSortIds.length !== 0 && !hasNegativeNumber) {
          sortIds = lastSortIds;
        } else {
          ruleExecutionLogger.trace(`${cycleNum}: Failed to fetch last event cursor`);
          break;
        }
      } catch (exc: unknown) {
        if (isMaximumResponseSizeExceededError(exc) && searchSize > 1) {
          // halve the page size and retry the same search_after window with the reduced size
          const reducedSearchSize = Math.floor(searchSize / 2);
          const warningMessage = `The search response exceeded the "elasticsearch.maxResponseSize" limit, reducing the number of events fetched per page from ${searchSize} to ${reducedSearchSize} and retrying. Error: ${exc.message}`;

          ruleExecutionLogger.warn(`${cycleNum}: ${warningMessage}`);
          toReturn.warningMessages.push(warningMessage);
          searchSize = reducedSearchSize;
        } else {
          const errorMessage = isMaximumResponseSizeExceededError(exc)
            ? `A single event exceeded the "elasticsearch.maxResponseSize" limit, it is impossible to fetch events for this rule. Error: ${exc.message}`
            : `${exc}`;

          // Log the error message rather than JSON.stringify(exc): an Error serializes to `{}`,
          // which lost the message and prevented determineExecutionResult from classifying it.
          ruleExecutionLogger.error(
            `${cycleNum}: Error extracting/processing events or creating alerts\nError: ${errorMessage}`
          );
          return mergeReturns([
            toReturn,
            createSearchAfterReturnType({
              success: false,
              errors: [errorMessage],
            }),
          ]);
        }
      }
    }
    ruleExecutionLogger.debug(`Alerts created: ${toReturn.createdSignalsCount}`);

    toReturn.totalEventsFound = totalEventsFound;

    if (isLoggedRequestsEnabled) {
      toReturn.loggedRequests = loggedRequests;
    }

    return toReturn;
  });
};
