/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { UseQueryResult } from '@kbn/react-query';
import { useQuery } from '@kbn/react-query';
import { casesQueriesKeys, DEFAULT_FILTER_OPTIONS, DEFAULT_QUERY_PARAMS } from './constants';
import type { CasesFindResponseUI, FilterOptions, QueryParams } from './types';
import { useToasts } from '../common/lib/kibana';
import * as i18n from './translations';
import { getCases } from './api';
import type { ServerError } from '../types';
import { useCasesContext } from '../components/cases_context/use_cases_context';
import { useAvailableCasesOwners } from '../components/app/use_available_owners';
import { getAllPermissionsExceptFrom } from '../utils/permissions';
import {
  getIncrementalIdSearchOverrides,
  getObservableValueSearchOverrides,
  parseExtendedFieldSearch,
} from './utils';

export const initialData: CasesFindResponseUI = {
  cases: [],
  countClosedCases: 0,
  countInProgressCases: 0,
  countOpenCases: 0,
  mttr: null,
  page: 0,
  perPage: 0,
  total: 0,
};

export const useGetCases = (
  params: {
    queryParams?: Partial<QueryParams>;
    filterOptions?: Partial<FilterOptions>;
  } = {}
): UseQueryResult<CasesFindResponseUI> => {
  const toasts = useToasts();
  const { owner } = useCasesContext();
  const availableSolutions = useAvailableCasesOwners(getAllPermissionsExceptFrom('delete'));

  const hasOwner = !!owner.length;
  const initialOwner = hasOwner ? owner : availableSolutions;

  const ownerFilter =
    params.filterOptions?.owner != null && params.filterOptions.owner.length > 0
      ? { owner: params.filterOptions.owner }
      : { owner: initialOwner };

  const rawSearch = params.filterOptions?.search ?? '';

  // overrides for incremental_id search
  const overrides = getIncrementalIdSearchOverrides(rawSearch);

  const extendedFieldOverrides = (() => {
    if (Object.keys(overrides).length > 0) {
      return {};
    }
    const { extendedFieldFilters: parsedSearchFilters, freeText } =
      parseExtendedFieldSearch(rawSearch);
    if (parsedSearchFilters.length === 0) {
      return {};
    }
    const searchFilters = parsedSearchFilters.filter(({ value }) => value.length > 0);
    const pickerFilters = params.filterOptions?.extendedFieldFilters ?? [];
    const seen = new Set(
      pickerFilters.map((entry) => `${entry.label.toLowerCase()}\0${entry.value}`)
    );
    const merged = [
      ...pickerFilters,
      ...searchFilters.filter((entry) => {
        const key = `${entry.label.toLowerCase()}\0${entry.value}`;
        if (seen.has(key)) {
          return false;
        }
        seen.add(key);
        return true;
      }),
    ];
    return { search: freeText, extendedFieldFilters: merged };
  })();

  return useQuery(
    casesQueriesKeys.cases(params),
    ({ signal }) => {
      const filterOptions: FilterOptions = {
        ...DEFAULT_FILTER_OPTIONS,
        ...(params.filterOptions ?? {}),
        ...ownerFilter,
        ...overrides,
        ...extendedFieldOverrides,
      };

      return getCases({
        filterOptions: { ...filterOptions, ...getObservableValueSearchOverrides(filterOptions) },
        queryParams: {
          ...DEFAULT_QUERY_PARAMS,
          ...(params.queryParams ?? {}),
        },
        signal,
      });
    },
    {
      keepPreviousData: true,
      onError: (error: ServerError) => {
        if (error.name !== 'AbortError') {
          toasts.addError(
            error.body && error.body.message ? new Error(error.body.message) : error,
            { title: i18n.ERROR_TITLE }
          );
        }
      },
    }
  );
};
