/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Adapters } from '@kbn/inspector-plugin/common';
import type { SortOrder } from '@kbn/saved-search-plugin/public';
import type { ISearchSource } from '@kbn/data-plugin/common';
import type { BehaviorSubject } from 'rxjs';
import { combineLatest, distinctUntilChanged, filter, firstValueFrom, race, switchMap } from 'rxjs';
import { isOfAggregateQueryType } from '@kbn/es-query';
import { buildDataTableRecordList } from '@kbn/discover-utils';
import type { EsHitRecord } from '@kbn/discover-utils/types';
import { i18n } from '@kbn/i18n';
import type { SearchResponseWarning } from '@kbn/search-response-warnings';
import { DataViewSource, type EsqlSource } from '@kbn/data-source';
import { AbortReason } from '@kbn/kibana-utils-common';
import { updateVolatileSearchSource } from './update_search_source';
import {
  checkHitCount,
  sendCompleteMsg,
  sendErrorMsg,
  sendLoadingMsg,
  sendLoadingMoreMsg,
  sendLoadingMoreFinishedMsg,
  sendResetMsg,
} from '../hooks/use_saved_search_messages';
import { fetchDocuments } from './fetch_documents';
import { FetchStatus } from '../../types';
import type {
  DataMain$,
  DataMsg,
  SavedSearchData,
} from '../state_management/discover_data_state_container';
import type { RecordsFetchResponse } from '../../types';
import type { DiscoverServices } from '../../../build_services';
import { ESQL_STREAM_PAGE_SIZE } from '../../../../common/constants';
import { fetchEsql } from './fetch_esql';
import { fetchEsqlStream } from './fetch_esql_streaming';
import type { InternalStateStore, TabState } from '../state_management/redux';
import { isReplayedLoad } from '../state_management/utils/is_replayed_load';
import type { ScopedProfilesManager } from '../../../context_awareness';
import type { ScopedDiscoverEBTManager } from '../../../ebt_manager';

export interface CommonFetchParams {
  dataSubjects: SavedSearchData;
  abortController: AbortController;
  internalState: InternalStateStore;
  initialFetchStatus: FetchStatus;
  inspectorAdapters: Adapters;
  searchSource: ISearchSource;
  searchSessionId: string;
  services: DiscoverServices;
  scopedProfilesManager: ScopedProfilesManager;
  scopedEbtManager: ScopedDiscoverEBTManager;
  getCurrentTab: () => TabState;
  esqlSource?: EsqlSource;
}

/**
 * This function starts fetching all required queries in Discover. This will be the query to load the individual
 * documents as well as any other requests that might be required to load the main view.
 *
 * This method returns a promise, which will resolve (without a value), as soon as all queries that have been started
 * have been completed (failed or successfully).
 */
export async function fetchAll(
  params: CommonFetchParams & {
    reset: boolean;
    onFetchRecordsComplete?: () => Promise<void>;
  }
): Promise<void> {
  const {
    dataSubjects,
    reset = false,
    initialFetchStatus,
    services,
    scopedProfilesManager,
    scopedEbtManager,
    inspectorAdapters,
    searchSource: originalSearchSource,
    abortController,
    getCurrentTab,
    onFetchRecordsComplete,
    esqlSource,
  } = params;
  const { data } = services;

  try {
    const searchSource = originalSearchSource.createChild();
    const dataView = searchSource.getField('index')!;
    const { query, sort } = getCurrentTab().appState;
    const isEsqlQuery = isOfAggregateQueryType(query);
    const currentTab = getCurrentTab();

    if (reset) {
      sendResetMsg(dataSubjects, initialFetchStatus);
    }

    if (!isEsqlQuery) {
      // Update the base searchSource, base for all child fetches
      updateVolatileSearchSource(searchSource, {
        dataView,
        services,
        sort: sort as SortOrder[],
        inputTimeRange: currentTab.dataRequestParams.timeRangeAbsolute,
      });
    }

    const loadingDataSource = isEsqlQuery
      ? esqlSource
      : dataView.id
        ? new DataViewSource(dataView)
        : undefined;

    // Mark all subjects as loading
    sendLoadingMsg(dataSubjects.main$);
    sendLoadingMsg(dataSubjects.documents$, {
      query,
      ...(loadingDataSource ? { dataSource: loadingDataSource } : {}),
    });
    sendLoadingMsg(dataSubjects.totalHits$, {
      result: dataSubjects.totalHits$.getValue().result,
    });

    let response: Promise<RecordsFetchResponse>;
    if (isEsqlQuery) {
      const esqlRequestParams = {
        query,
        esqlSource,
        abortSignal: abortController.signal,
        inspectorAdapters,
        data,
        uiSettings: services.uiSettings,
        scopedProfilesManager,
        timeRange: currentTab.dataRequestParams.timeRangeAbsolute,
        esqlVariables: currentTab.esqlVariables,
        searchSessionId: params.searchSessionId,
        esqlApproximation: currentTab.appState.esqlApproximation ?? false,
        maxRows: ESQL_STREAM_PAGE_SIZE,
      };
      const hasEsqlStreaming = true;
      response = hasEsqlStreaming
        ? fetchEsqlStream(esqlRequestParams, ({ records, dataSource }) => {
            // Rows are arriving. PARTIAL can't be used here: the ES|QL fetch subscriber promotes
            // it to COMPLETE right away, which would settle the fetch with the first batch.
            const current = dataSubjects.documents$.getValue();
            if (abortController.signal.aborted) return;
            dataSubjects.documents$.next({
              ...current,
              fetchStatus: FetchStatus.LOADING_MORE,
              result: records,
              ...(dataSource ? { dataSource } : {}),
              query,
            });
            dataSubjects.totalHits$.next({
              fetchStatus: FetchStatus.PARTIAL,
              result: records.length,
            });
            // main$ decides between the loading view and the table: it only leaves LOADING here
            checkHitCount(dataSubjects.main$, records.length);
          })
        : fetchEsql(esqlRequestParams);
    } else {
      response = fetchDocuments(searchSource, params);
    }

    const fetchAllRequestsOnlyTracker = scopedEbtManager.trackQueryPerformanceEvent({
      eventName: 'discoverFetchAllRequestsOnly',
      query,
      timeRange: currentTab.dataRequestParams.timeRangeAbsolute,
    });

    // Handle results of the individual queries and forward the results to the corresponding dataSubjects
    response
      .then(
        ({
          records,
          interceptedWarnings = [],
          esqlHeaderWarning,
          dataSource: fetchedDataSource,
          approximationApplied,
          pagination,
          esqlStream,
        }) => {
          fetchAllRequestsOnlyTracker.reportEvent({
            requestAdapter: inspectorAdapters.requests,
            approximationApplied,
            isReplayedLoad: isReplayedLoad(currentTab.dataRequestParams),
          });

          if (isEsqlQuery) {
            const fetchStatus =
              interceptedWarnings.filter(({ type }) => type === 'incomplete').length > 0
                ? FetchStatus.ERROR
                : FetchStatus.COMPLETE;
            dataSubjects.totalHits$.next({
              fetchStatus,
              result: records.length,
            });
          } else {
            const currentTotalHits = dataSubjects.totalHits$.getValue();
            // If the total hits (or chart) query is still loading, emit a partial
            // hit count that's at least our retrieved document count
            if (currentTotalHits.fetchStatus === FetchStatus.LOADING && !currentTotalHits.result) {
              // trigger `partial` only for the first request (if no total hits value yet)
              dataSubjects.totalHits$.next({
                fetchStatus: FetchStatus.PARTIAL,
                result: records.length,
              });
            }
          }

          /**
           * Determine the appropriate fetch status
           *
           * The partial state for ES|QL mode is necessary to limit data table renders.
           * Depending on the type of query new columns can be added to AppState to ensure the data table
           * shows the updated columns. The partial state was introduced to prevent
           * too frequent state changes that cause the table to re-render too often, which can cause
           * race conditions, poor user experience, and potential test flakiness.
           *
           * For non-ES|QL queries, we always use COMPLETE status as they don't require this
           * special handling.
           */
          const fetchStatus = isEsqlQuery ? FetchStatus.PARTIAL : FetchStatus.COMPLETE;

          dataSubjects.documents$.next({
            fetchStatus,
            result: records,
            dataSource: isEsqlQuery
              ? fetchedDataSource
              : dataView.id
                ? new DataViewSource(dataView)
                : undefined,
            esqlHeaderWarning,
            interceptedWarnings,
            approximationApplied,
            query,
            pagination,
            esqlStream,
          });

          checkHitCount(dataSubjects.main$, records.length);
        }
      )
      // In the case that the request was aborted (e.g. a refresh), swallow the abort error
      .catch((e) => {
        if (!abortController.signal.aborted) throw e;

        // Without this, Discover keeps loading forever after the user clicks Cancel: a replaced
        // fetch is finished by the newer one, but nothing else finishes a canceled one.
        if (abortController.signal.reason === AbortReason.CANCELED) {
          dataSubjects.documents$.next({
            ...dataSubjects.documents$.getValue(),
            fetchStatus: FetchStatus.COMPLETE,
          });

          // ES|QL returns the hit count with the documents, classic mode loads it with the chart.
          if (isEsqlQuery) {
            dataSubjects.totalHits$.next({
              ...dataSubjects.totalHits$.getValue(),
              fetchStatus: FetchStatus.COMPLETE,
            });
          }
        }
      })
      // Only the document query sends its errors to main$, which puts all of Discover into an
      // error state. Errors of the other queries are shown in place (e.g. of the chart).
      // Exception: a displayed ES|QL chart is kept, see isChartDisplayed below.
      .catch((e) => {
        sendErrorMsg(dataSubjects.documents$, e, { query });

        if (isEsqlQuery) {
          // ES|QL total hits come from the documents, without this fetchAll would never resolve
          sendErrorMsg(dataSubjects.totalHits$, e);
        }

        // main$ is PARTIAL once a chart of this fetch is displayed. The error is then shown in
        // place of the documents. A chart loading later replaces the full page error.
        const isChartDisplayed =
          isEsqlQuery &&
          dataSubjects.main$.getValue().fetchStatus === FetchStatus.PARTIAL &&
          !getCurrentTab().appState.hideChart;

        if (!isChartDisplayed) {
          sendErrorMsg(dataSubjects.main$, e);
        }
      });

    // Return a promise that will resolve once all the requests have finished or failed, or no results are found
    return firstValueFrom(
      race(
        combineLatest([
          isComplete(dataSubjects.documents$).pipe(
            switchMap(async () => {
              if (abortController.signal.aborted) {
                return;
              }

              return onFetchRecordsComplete?.();
            })
          ),
          isComplete(dataSubjects.totalHits$),
        ]),
        noResultsFound(dataSubjects.main$)
      )
    ).then(() => {
      // Send a complete message to main$ once all queries are done and if main$
      // is not already in an ERROR state, e.g. because the document query has failed.
      // This will only complete main$, if it hasn't already been completed previously
      // by a query finding no results.
      if (dataSubjects.main$.getValue().fetchStatus !== FetchStatus.ERROR) {
        sendCompleteMsg(dataSubjects.main$);
      }
    });
  } catch (error) {
    sendErrorMsg(dataSubjects.main$, error);
    // We also want to return a resolved promise in an error case, since it just indicates we're done with querying.
    return Promise.resolve();
  }
}

/**
 * Reads the next page of a streamed ES|QL result with the stream id and the offset the previous
 * stream ended with. Only possible once that stream has finished: the rows are appended to the
 * documents already loaded, so new rows show up while the page streams in.
 */
const fetchMoreEsqlDocuments = async (params: CommonFetchParams): Promise<void> => {
  const {
    dataSubjects,
    getCurrentTab,
    esqlSource,
    scopedProfilesManager,
    abortController,
    inspectorAdapters,
    services,
  } = params;
  const { query } = getCurrentTab().appState;
  const currentDocs = dataSubjects.documents$.getValue();
  const { esqlStream } = currentDocs;

  if (
    !isOfAggregateQueryType(query) ||
    currentDocs.fetchStatus !== FetchStatus.COMPLETE ||
    !esqlStream?.streamId ||
    esqlStream.complete ||
    esqlStream.nextOffset === undefined
  ) {
    return;
  }

  const loadedRecords = currentDocs.result ?? [];
  sendLoadingMoreMsg(dataSubjects.documents$);

  const more = await fetchEsqlStream(
    {
      query,
      esqlSource,
      abortSignal: abortController.signal,
      inspectorAdapters,
      data: services.data,
      uiSettings: services.uiSettings,
      scopedProfilesManager,
      esqlApproximation: false,
      maxRows: ESQL_STREAM_PAGE_SIZE,
      continuation: {
        streamId: esqlStream.streamId,
        offset: esqlStream.nextOffset,
        startIndex: loadedRecords.length,
      },
      inspectorConfig: {
        title: i18n.translate('discover.inspectorRequestDataTitleMoreDocuments', {
          defaultMessage: 'More documents',
        }),
        description: i18n.translate('discover.inspectorEsqlRequestDescription', {
          defaultMessage: 'This request queries Elasticsearch to fetch results for the table.',
        }),
      },
    },
    ({ records }) => {
      if (abortController.signal.aborted) return;
      dataSubjects.documents$.next({
        ...dataSubjects.documents$.getValue(),
        fetchStatus: FetchStatus.LOADING_MORE,
        result: [...loadedRecords, ...records],
      });
      // the count grows with the rows, as in the first request
      dataSubjects.totalHits$.next({
        fetchStatus: FetchStatus.PARTIAL,
        result: loadedRecords.length + records.length,
      });
    }
  );

  // The snapshots already put the new records in documents$, and the last one can be missing a
  // batch. Set the final result here and finish without records: `sendLoadingMoreFinishedMsg`
  // appends `moreRecords` to what documents$ holds, which would duplicate the new page.
  dataSubjects.documents$.next({
    ...dataSubjects.documents$.getValue(),
    result: [...loadedRecords, ...more.records],
  });
  sendLoadingMoreFinishedMsg(dataSubjects.documents$, {
    moreRecords: [],
    interceptedWarnings: more.interceptedWarnings,
    esqlStream: more.esqlStream,
  });
  dataSubjects.totalHits$.next({
    fetchStatus: FetchStatus.COMPLETE,
    result: loadedRecords.length + more.records.length,
  });
};

export async function fetchMoreDocuments(params: CommonFetchParams): Promise<void> {
  const {
    dataSubjects,
    searchSource,
    getCurrentTab,
    scopedProfilesManager,
    abortController,
    services,
  } = params;

  try {
    const { query } = getCurrentTab().appState;
    const isEsqlQuery = isOfAggregateQueryType(query);

    if (isEsqlQuery) {
      await fetchMoreEsqlDocuments(params);
      return;
    }

    const currentDocs = dataSubjects.documents$.getValue();
    const pagination = currentDocs.pagination;

    if (!pagination?.hasNextPage(dataSubjects.totalHits$.getValue().result ?? 0)) {
      return; // No more pages available
    }

    // Mark as loading
    sendLoadingMoreMsg(dataSubjects.documents$);

    const nextPageResult = await pagination.nextPage({
      abortSignal: abortController.signal,
      executionContext: { description: 'fetch more documents' },
      inspectorTitle: i18n.translate('discover.inspectorRequestDataTitleMoreDocuments', {
        defaultMessage: 'More documents',
      }),
    });

    if (!nextPageResult) {
      sendLoadingMoreFinishedMsg(dataSubjects.documents$, {
        moreRecords: [],
        interceptedWarnings: undefined,
      });
      return;
    }

    const dataView = searchSource.getField('index')!;
    const moreRecords = buildDataTableRecordList({
      records: nextPageResult.rawResponse.hits.hits as unknown as EsHitRecord[],
      dataView,
      processRecord: (record) => scopedProfilesManager.resolveDocumentProfile({ record }),
    });

    // Intercept warnings from pagination request
    const adapter = params.inspectorAdapters.requests;
    const interceptedWarnings: SearchResponseWarning[] = [];
    if (adapter) {
      params.services.data.search.showWarnings(adapter, (warning) => {
        interceptedWarnings.push(warning);
        return true; // suppress the default behaviour
      });
    }

    // Update the state and finish the loading state
    sendLoadingMoreFinishedMsg(dataSubjects.documents$, {
      moreRecords,
      interceptedWarnings,
      pagination: nextPageResult.pagination,
    });
  } catch (error) {
    const currentDocs = dataSubjects.documents$.getValue();
    sendLoadingMoreFinishedMsg(dataSubjects.documents$, {
      moreRecords: [],
      interceptedWarnings: undefined,
      pagination: currentDocs.pagination,
    });
    if (!abortController.signal.aborted) {
      services.data.search.showError(error);
    }
  }
}

const isComplete = <T extends DataMsg>(subject: BehaviorSubject<T>) => {
  return subject.pipe(
    filter(({ fetchStatus }) => [FetchStatus.COMPLETE, FetchStatus.ERROR].includes(fetchStatus)),
    distinctUntilChanged((a, b) => a.fetchStatus === b.fetchStatus)
  );
};

const noResultsFound = (subject: DataMain$) => {
  return subject.pipe(
    filter(
      ({ fetchStatus, foundDocuments }) => fetchStatus === FetchStatus.COMPLETE && !foundDocuments
    ),
    distinctUntilChanged(
      (a, b) => a.fetchStatus === b.fetchStatus && a.foundDocuments === b.foundDocuments
    )
  );
};
