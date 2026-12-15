/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { BehaviorSubject, Observable } from 'rxjs';
import {
  combineLatest,
  debounceTime,
  finalize,
  startWith,
  switchMap,
  tap,
  withLatestFrom,
} from 'rxjs';

import type { KibanaExecutionContext } from '@kbn/core/public';
import {
  apiHasExecutionContext,
  fetch$,
  type PublishingSubject,
} from '@kbn/presentation-publishing';
import type {
  OptionsListSearchTechnique,
  OptionsListSelection,
  OptionsListSortingType,
} from '@kbn/controls-schemas';
import { DEFAULT_DSL_OPTIONS_LIST_STATE } from '@kbn/controls-constants';

import type {
  OptionsListFailureResponse,
  OptionsListSuccessResponse,
} from '../../../../common/options_list/types';
import {
  buildDslFetchBody,
  buildEsqlFetchBody,
  type BuildOptionsListFetchBodyResult,
} from './build_options_list_fetch_body';
import { OptionsListFetchCache } from './options_list_fetch_cache';
import type { DSLOptionsListComponentApi, OptionsListControlApi } from './types';
import type { DataControlStateManager } from '../data_control_manager';

/**
 * Execution context sent in `x-opaque-id`. `name` is a fixed kind so metrics can be grouped on
 * `type:name`; the dynamic control title goes in `description`. Nested under the parent (e.g. dashboard)
 * context so the parent is not overwritten.
 */
const getOptionsListExecutionContext = (api: {
  parentApi?: unknown;
  uuid: string;
  title$?: PublishingSubject<string | undefined>;
  defaultTitle$?: PublishingSubject<string | undefined>;
}): KibanaExecutionContext => {
  const { parentApi, uuid, title$, defaultTitle$ } = api;
  const child: KibanaExecutionContext = {
    type: 'control',
    name: 'optionsList',
    id: uuid,
    description: title$?.getValue() ?? defaultTitle$?.getValue() ?? '',
  };
  return apiHasExecutionContext(parentApi) && parentApi.executionContext
    ? { ...parentApi.executionContext, child }
    : child;
};

export function fetchAndValidate$({
  api,
  requestSize$,
  runPastTimeout$,
  selectedOptions$,
  searchTechnique$,
  sort$,
}: {
  api: DataControlStateManager['api'] &
    Pick<OptionsListControlApi, 'parentApi' | 'uuid'> &
    Partial<Pick<OptionsListControlApi, 'title$' | 'defaultTitle$'>> &
    Pick<DSLOptionsListComponentApi, 'loadMoreSubject'> & {
      loadingSuggestions$: BehaviorSubject<boolean>;
      debouncedSearchString: Observable<string>;
    };
  requestSize$: PublishingSubject<number>;
  runPastTimeout$: PublishingSubject<boolean | undefined>;
  selectedOptions$: PublishingSubject<OptionsListSelection[] | undefined>;
  searchTechnique$: PublishingSubject<OptionsListSearchTechnique | undefined>;
  sort$: PublishingSubject<OptionsListSortingType | undefined>;
}): {
  suggestions$: Observable<OptionsListSuccessResponse | { error: Error }>;
  cancelRequests: () => void;
} {
  const requestCache = new OptionsListFetchCache();
  let abortController: AbortController | undefined;

  const cancelRequests = () => {
    if (abortController) {
      abortController.abort();
      abortController = undefined;
    }
  };

  const suggestions$ = combineLatest({
    dataSources: api.dataSources$,
    field: api.field$,
    valuesSourceFetchPlan: api.valuesSourceFetchPlan$,
    fetchContext: fetch$(api),
    useGlobalFilters: api.useGlobalFilters$,
    searchString: api.debouncedSearchString,
    ignoreValidations: api.ignoreValidations$,
    sort: sort$,
    searchTechnique: searchTechnique$,
    // cannot use requestSize directly, because we need to be able to reset the size to the default without refetching
    loadMore: api.loadMoreSubject.pipe(
      startWith(null), // start with null so that `combineLatest` subscription fires
      debounceTime(100) // debounce load more so "loading" state briefly shows
    ),
  }).pipe(
    tap(() => {
      // abort any in progress requests
      if (abortController) {
        abortController.abort();
        abortController = undefined;
      }
    }),
    withLatestFrom(requestSize$, runPastTimeout$, selectedOptions$),
    switchMap(
      async ([
        {
          dataSources,
          field,
          fetchContext,
          useGlobalFilters,
          ignoreValidations,
          searchString,
          sort,
          searchTechnique,
          valuesSourceFetchPlan,
        },
        requestSize,
        runPastTimeout,
        selectedOptions,
      ]) => {
        // The data source is not loaded yet
        if (!valuesSourceFetchPlan) {
          return { suggestions: [], totalCardinality: 0, isPartial: false };
        }

        let built: BuildOptionsListFetchBodyResult;
        try {
          const sharedArgs = {
            dataSource: dataSources?.[0],
            fetchContext,
            useGlobalFilters,
            searchString,
            sort: sort ?? DEFAULT_DSL_OPTIONS_LIST_STATE.sort,
            searchTechnique: searchTechnique ?? DEFAULT_DSL_OPTIONS_LIST_STATE.search_technique,
            selectedOptions: selectedOptions ?? [],
            ignoreValidations,
          };
          built =
            valuesSourceFetchPlan.fetchMode === 'esql'
              ? buildEsqlFetchBody({ ...sharedArgs, esqlQuery: valuesSourceFetchPlan.query })
              : buildDslFetchBody({
                  ...sharedArgs,
                  field,
                  requestSize,
                  runPastTimeout: runPastTimeout ?? false,
                });
        } catch (error) {
          return { error };
        }

        if (built.outcome === 'empty') {
          const emptyResponse = built.response;
          if ('totalCardinality' in emptyResponse) {
            return emptyResponse;
          }
          return { suggestions: emptyResponse.suggestions, totalCardinality: 0, isPartial: false };
        }

        if (built.showLoadingSuggestions) {
          api.loadingSuggestions$.next(true);
        }

        /** Fetch the suggestions list + perform validation */
        const newAbortController = new AbortController();
        abortController = newAbortController;
        try {
          const result = await requestCache.runFetchRequest(
            built.body,
            newAbortController.signal,
            getOptionsListExecutionContext(api)
          );
          if ('error' in result) {
            const err = (result as OptionsListFailureResponse).error;
            if (err === 'aborted') {
              const abortError = new Error('Request aborted');
              abortError.name = 'AbortError';
              return { error: abortError };
            }
            return { error: err };
          }
          return result;
        } catch (error) {
          return { error };
        }
      }
    ),
    tap(() => {
      api.loadingSuggestions$.next(false);
    }),
    // Unsubscribing, as the control does when it unmounts, does not stop the async fetch above,
    // so abort its request: the route then cancels the search it started.
    finalize(() => {
      cancelRequests();
    })
  );

  return {
    suggestions$,
    cancelRequests,
  };
}
