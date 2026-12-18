/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useCallback, useEffect, useMemo, useRef, type MutableRefObject } from 'react';
import type { CoreStart } from '@kbn/core/public';
import type { ESQLCallbacks, ESQLRegistrySolutionId } from '@kbn/esql-types';
import { KQL_TYPE_TO_KIND_MAP } from '@kbn/esql-types';
import type { FavoritesClient } from '@kbn/content-management-favorites-public';
import {
  getEditorExtensions,
  getEsqlPolicies,
  getInferenceEndpoints,
  getViews,
  getDatasets,
  getSourceCommandQueryFromESQLQuery,
} from '@kbn/esql-utils';
import { EsqlSource, registerEsqlSourceInDataViewsCache } from '@kbn/data-source';
import { getHistoryItems } from '../history_local_storage';
import type { ESQLEditorDeps } from '../types';
import type { StarredQueryMetadata } from '../editor_footer/esql_starred_queries_service';
import { useCanCreateLookupIndex } from '../lookup_join';
import { useCanSuggestResourceBrowser } from '../resource_browser/use_can_suggest_resource_browser';
import {
  HISTORY_STARRED_ITEMS_CACHE_KEY,
  TIMESERIES_INDICES_CACHE_KEY,
  clearCacheWhenOld,
  getSourcesByNameCacheKey,
  type MemoizedCaches,
} from './use_memoized_caches';
import {
  fetchSharedSources,
  getLoadedSharedSources,
  releaseSharedSources,
} from './shared_sources_cache';

interface UseEsqlCallbacksParams {
  core: CoreStart;
  data: ESQLEditorDeps['data'];
  kql?: ESQLEditorDeps['kql'];
  fieldsMetadata?: ESQLEditorDeps['fieldsMetadata'];
  esqlService?: ESQLEditorDeps['esql'];
  histogramBarTarget: number;
  activeSolutionId?: ESQLRegistrySolutionId;
  minimalQueryRef: MutableRefObject<string>;
  caches: MemoizedCaches;
  favoritesClient: FavoritesClient<StarredQueryMetadata>;
  getJoinIndicesCallback: Required<ESQLCallbacks>['getJoinIndices'];
  enableResourceBrowser: boolean;
  projectRouting?: string;
}

export const useEsqlCallbacks = ({
  core,
  data,
  kql,
  fieldsMetadata,
  esqlService,
  histogramBarTarget,
  activeSolutionId,
  minimalQueryRef,
  caches,
  favoritesClient,
  getJoinIndicesCallback,
  enableResourceBrowser,
  projectRouting,
}: UseEsqlCallbacksParams): ESQLCallbacks => {
  const {
    fields: memoizedFields,
    sourcesByName: memoizedSourcesByName,
    timeseriesIndices: memoizedTimeseriesIndices,
    historyStarredItems: memoizedHistoryStarredItems,
  } = caches;
  const columnsAbortControllerRef = useRef<AbortController | undefined>(undefined);
  const previousColumnsQueryRef = useRef<string | undefined>(undefined);
  const lifecycleAbortControllerRef = useRef(new AbortController());
  const sourcesConsumerRef = useRef({});

  const getSources = useCallback<NonNullable<ESQLCallbacks['getSources']>>(
    (options) =>
      fetchSharedSources({
        core,
        getLicense: esqlService?.getLicense,
        enrichSources: esqlService?.enrichSources,
        projectRouting,
        consumer: sourcesConsumerRef.current,
        forceRefresh: options?.forceRefresh,
      }),
    [core, esqlService, projectRouting]
  );

  // Validation only needs the sources a query names: it reuses the full list when autocomplete
  // has already loaded it and otherwise asks for those names alone.
  const getSourcesByName = useCallback(
    async (names: string[]) => {
      const loadedSources = getLoadedSharedSources(projectRouting);
      if (loadedSources) {
        return loadedSources;
      }

      clearCacheWhenOld(memoizedSourcesByName.cache, getSourcesByNameCacheKey(names));
      try {
        return await memoizedSourcesByName(
          names,
          core.http,
          esqlService?.getLicense,
          lifecycleAbortControllerRef.current.signal
        ).result;
      } catch {
        return [];
      }
    },
    [memoizedSourcesByName, core.http, esqlService, projectRouting]
  );

  const getColumnsFor = useCallback(
    async ({ query: queryToExecute }: { query?: string } | undefined = {}) => {
      if (queryToExecute) {
        // Only abort if the query changed — re-requests for the same query
        // (e.g. from concurrent validation passes) should share the same fetch
        // rather than aborting each other, which causes "Unknown column" errors.
        if (
          columnsAbortControllerRef.current &&
          previousColumnsQueryRef.current !== queryToExecute
        ) {
          columnsAbortControllerRef.current.abort();
          if (previousColumnsQueryRef.current) {
            memoizedFields.cache.delete(previousColumnsQueryRef.current);
          }
        }

        if (
          !columnsAbortControllerRef.current ||
          previousColumnsQueryRef.current !== queryToExecute
        ) {
          const controller = new AbortController();
          columnsAbortControllerRef.current = controller;
          previousColumnsQueryRef.current = queryToExecute;
        }

        // Capture the controller before the await so the aborted check
        // refers to this request's signal, not a newer one that may have
        // replaced it on the ref during the async gap.
        const currentController = columnsAbortControllerRef.current;

        clearCacheWhenOld(memoizedFields.cache, queryToExecute);
        const timeRange = data.query.timefilter.timefilter.getTime();
        const result = await memoizedFields({
          esqlQuery: queryToExecute,
          timeRange,
          signal: currentController.signal,
          variables: esqlService?.variablesService?.esqlVariables,
        }).result;

        // Bail out without touching the cache — cache cleanup for the aborted query
        // already happened at abort time. Deleting here would race with a fresh re-request that may
        // have repopulated the same key.
        if (currentController.signal.aborted) {
          return [];
        }

        previousColumnsQueryRef.current = undefined;

        return result || [];
      }
      return [];
    },
    [data.query.timefilter.timefilter, memoizedFields, esqlService]
  );

  // Abort any in-flight requests when the editor unmounts.
  useEffect(() => {
    const lifecycleController = lifecycleAbortControllerRef.current;
    const sourcesConsumer = sourcesConsumerRef.current;
    return () => {
      lifecycleController.abort();
      releaseSharedSources(sourcesConsumer);
    };
  }, []);

  // The fields cache is also replaced when the project routing changes: drop its in-flight request
  // and start the next one with a fresh controller.
  useEffect(() => {
    const fieldsCache = memoizedFields.cache;
    return () => {
      columnsAbortControllerRef.current?.abort();
      if (previousColumnsQueryRef.current) {
        fieldsCache.delete(previousColumnsQueryRef.current);
      }
      columnsAbortControllerRef.current = undefined;
      previousColumnsQueryRef.current = undefined;
    };
  }, [memoizedFields]);

  const getPolicies = useCallback(
    async () => getEsqlPolicies(core.http, lifecycleAbortControllerRef.current.signal),
    [core.http]
  );

  const getPreferences = useCallback(
    async () => ({
      histogramBarTarget,
    }),
    [histogramBarTarget]
  );

  const fieldsMetadataClient = useMemo(() => fieldsMetadata?.getClient(), [fieldsMetadata]);

  const getVariables = useCallback(
    () => esqlService?.variablesService?.esqlVariables,
    [esqlService]
  );

  const canSuggestVariables = useCallback(
    () => esqlService?.variablesService?.isCreateControlSuggestionEnabled ?? false,
    [esqlService]
  );

  const getTimeseriesIndicesCallback = useCallback(async () => {
    clearCacheWhenOld(memoizedTimeseriesIndices.cache, TIMESERIES_INDICES_CACHE_KEY);
    return (
      (await memoizedTimeseriesIndices(core.http, lifecycleAbortControllerRef.current.signal)
        .result) || { indices: [] }
    );
  }, [core.http, memoizedTimeseriesIndices]);

  const getViewsCallback = useCallback(async () => {
    const views = await getViews(core.http, lifecycleAbortControllerRef.current.signal);
    const enrichViews = esqlService?.enrichViews;
    if (!enrichViews) {
      return views;
    }
    return { ...views, views: await enrichViews(views.views) };
  }, [core.http, esqlService]);

  const getDatasetsCallback = useCallback(async () => {
    return await getDatasets(core.http, lifecycleAbortControllerRef.current.signal);
  }, [core.http]);

  const getEditorExtensionsCallback = useCallback(
    async (queryString: string) => {
      // Only fetch recommendations if there's an active solutionId and a non-empty query
      // Otherwise the route will return an error
      if (activeSolutionId && queryString.trim() !== '') {
        return await getEditorExtensions(
          core.http,
          queryString,
          activeSolutionId,
          lifecycleAbortControllerRef.current.signal
        );
      }
      return {
        recommendedQueries: [],
        recommendedFields: [],
      };
    },
    [activeSolutionId, core.http]
  );

  const getInferenceEndpointsCallback = useCallback(
    async (taskType: string) => {
      return (
        (await getInferenceEndpoints(
          core.http,
          taskType,
          lifecycleAbortControllerRef.current.signal
        )) || []
      );
    },
    [core.http]
  );

  const getLicense = useCallback(async () => {
    const ls = await esqlService?.getLicense();

    if (!ls) {
      return undefined;
    }

    return {
      ...ls,
      hasAtLeast: ls.hasAtLeast.bind(ls),
    };
  }, [esqlService]);

  const getActiveProduct = useCallback(() => core.pricing.getActiveProduct(), [core.pricing]);

  const getHistoryStarredItems = useCallback(async () => {
    clearCacheWhenOld(memoizedHistoryStarredItems.cache, HISTORY_STARRED_ITEMS_CACHE_KEY);
    return await memoizedHistoryStarredItems(getHistoryItems, favoritesClient).result;
  }, [memoizedHistoryStarredItems, favoritesClient]);

  const isServerless = Boolean(esqlService?.isServerless);

  const canCreateLookupIndex = useCanCreateLookupIndex();
  const canSuggestResourceBrowser = useCanSuggestResourceBrowser(enableResourceBrowser);

  const getKqlSuggestions = useCallback(
    async (kqlQuery: string, cursorPositionInKql: number) => {
      const hasQuerySuggestions = kql?.autocomplete?.hasQuerySuggestions('kuery');
      if (!hasQuerySuggestions) {
        return undefined;
      }
      const sourceQuery = getSourceCommandQueryFromESQLQuery(minimalQueryRef.current);
      if (!sourceQuery) {
        return undefined;
      }
      const source = await EsqlSource.create({
        query: sourceQuery,
        http: core.http,
        projectRouting,
        // Only the fields are needed for KQL suggestions: skip the time field request.
        resolveTimeField: false,
      });
      const dataView = await registerEsqlSourceInDataViewsCache(data.dataViews, source, core.http);
      const suggestions = await kql?.autocomplete.getQuerySuggestions({
        language: 'kuery',
        query: kqlQuery,
        selectionStart: cursorPositionInKql,
        selectionEnd: cursorPositionInKql,
        indexPatterns: [dataView],
      });
      return (
        suggestions?.map((suggestion) => {
          return {
            text: suggestion.text,
            label: suggestion.text,
            detail: typeof suggestion.description === 'string' ? suggestion.description : undefined,
            kind: KQL_TYPE_TO_KIND_MAP[suggestion.type] ?? 'Value',
            range: { start: suggestion.start, end: suggestion.end },
          };
        }) ?? []
      );
    },
    [core.http, data.dataViews, kql?.autocomplete, minimalQueryRef, projectRouting]
  );

  return useMemo<ESQLCallbacks>(
    () => ({
      getSources,
      getSourcesByName,
      getColumnsFor,
      getPolicies,
      getPreferences,
      // @ts-expect-error To prevent circular type import, type defined here is partial of full client
      getFieldsMetadata: fieldsMetadataClient,
      getVariables,
      canSuggestVariables,
      getJoinIndices: getJoinIndicesCallback,
      getTimeseriesIndices: getTimeseriesIndicesCallback,
      getViews: getViewsCallback,
      getDatasets: getDatasetsCallback,
      getEditorExtensions: getEditorExtensionsCallback,
      getInferenceEndpoints: getInferenceEndpointsCallback,
      getLicense,
      getActiveProduct,
      getHistoryStarredItems,
      canCreateLookupIndex,
      isServerless,
      getKqlSuggestions,
      canSuggestResourceBrowser,
    }),
    [
      getSources,
      getSourcesByName,
      getColumnsFor,
      getPolicies,
      getPreferences,
      fieldsMetadataClient,
      getVariables,
      canSuggestVariables,
      getJoinIndicesCallback,
      getTimeseriesIndicesCallback,
      getViewsCallback,
      getDatasetsCallback,
      getEditorExtensionsCallback,
      getInferenceEndpointsCallback,
      getLicense,
      getActiveProduct,
      getHistoryStarredItems,
      canCreateLookupIndex,
      isServerless,
      getKqlSuggestions,
      canSuggestResourceBrowser,
    ]
  );
};
