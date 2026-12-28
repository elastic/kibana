/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo } from 'react';
import { i18n } from '@kbn/i18n';
import { FILTER_VALUE_CAP, type FilterValue } from '../../common/filter_values';
import {
  FILTERS_PARAM_MAX_LENGTH,
  type FilterSelection,
  type FiltersParamCodec,
} from '../../common/filters_param';
import { useKibanaServices } from './use_kibana_services';
import { useUpdateUrlQuery } from './use_update_url_query';

const FILTERS_NOT_APPLIED_TITLE = i18n.translate(
  'xpack.digitalExperience.filters.notAppliedTitle',
  { defaultMessage: "The filters weren't changed" }
);

const FILTERS_NOT_APPLIED_TEXT = i18n.translate('xpack.digitalExperience.filters.notAppliedText', {
  defaultMessage:
    'The selected values are too long to apply together. Remove a value, or pick shorter ones.',
});

const TOO_MANY_VALUES_TEXT = i18n.translate('xpack.digitalExperience.filters.tooManyValuesText', {
  defaultMessage: 'A filter takes at most {cap} values. Remove a value before adding another.',
  values: { cap: FILTER_VALUE_CAP },
});

/** Whether every value `patch` sets is one of `filters` already. */
const takesValuesOff = <TName extends string>(
  filters: FilterSelection<TName>,
  patch: FilterSelection<TName>
): boolean => {
  const current = new Map(Object.entries<FilterValue[] | undefined>(filters));
  return Object.entries<FilterValue[] | undefined>(patch).every(([name, values = []]) =>
    values.every(({ value, exclude }) =>
      (current.get(name) ?? []).some((kept) => kept.value === value && kept.exclude === exclude)
    )
  );
};

export interface FiltersParamState<TName extends string> {
  filters: FilterSelection<TName>;
  /** The param the routes take, written out from `filters`; unset for none. */
  param: string | undefined;
  setFilter: (name: TName, values: FilterValue[]) => void;
  setFilters: (patch: FilterSelection<TName>) => void;
  clearFilters: () => void;
  hasActiveFilters: boolean;
}

/** Preserve compact URL metadata when removing values would otherwise exceed the length limit. */
export const resolveFiltersParam = <TName extends string>(
  codec: FiltersParamCodec<TName>,
  { filters, param }: Pick<FiltersParamState<TName>, 'filters' | 'param'>,
  nextFilters: FilterSelection<TName>
) => {
  const encoded = codec.encode(nextFilters);
  const next =
    encoded !== undefined &&
    encoded.length > FILTERS_PARAM_MAX_LENGTH &&
    param !== undefined &&
    takesValuesOff(filters, nextFilters)
      ? codec.keep(param, nextFilters)
      : encoded;
  return { param: next, isValid: next === undefined || codec.issue(next) === undefined };
};

/**
 * A page's filters from the URL's `paramKey` param (Kibana filters as rison, see
 * `filters_param.ts`), as the values they select and as the param the routes take, and setters that
 * change only them; the other params, e.g. the time range, stay.
 */
export const useFiltersParam = <TName extends string>(
  codec: FiltersParamCodec<TName>,
  paramKey: string,
  raw: string | undefined
): FiltersParamState<TName> => {
  const updateUrlQuery = useUpdateUrlQuery();
  const {
    notifications: { toasts },
  } = useKibanaServices();

  const filters = useMemo(() => codec.read(raw), [codec, raw]);

  // Written out from the values read, so a request gets the same param for the same filters, but
  // for a valid URL param the written one would make too long, e.g. without the optional `meta`.
  const param = useMemo(() => {
    const encoded = codec.encode(filters);
    return encoded !== undefined && encoded.length > FILTERS_PARAM_MAX_LENGTH ? raw : encoded;
  }, [codec, filters, raw]);

  /**
   * Sets the values of the filters in `patch` at once, and removes a filter given none. A selection
   * the param cannot hold, e.g. a value past its limit, is left out with a warning: the router
   * would drop the whole param, and every other filter with it. A change that only takes values
   * off always applies: a valid hand-written param can be shorter than its written-out form, so
   * when that form is too long, the values are taken off the param as written. A change that leaves
   * the filters as they are writes nothing, so it adds no history entry.
   */
  const setFilters = useCallback(
    (patch: FilterSelection<TName>) => {
      const { param: next, isValid } = resolveFiltersParam(
        codec,
        { filters, param },
        {
          ...filters,
          ...patch,
        }
      );
      if (next === param) {
        return;
      }
      if (!isValid) {
        const hasTooManyValues = Object.values<FilterValue[] | undefined>(patch).some(
          (values) => (values?.length ?? 0) > FILTER_VALUE_CAP
        );
        toasts.addWarning({
          title: FILTERS_NOT_APPLIED_TITLE,
          text: hasTooManyValues ? TOO_MANY_VALUES_TEXT : FILTERS_NOT_APPLIED_TEXT,
        });
        return;
      }
      updateUrlQuery({ [paramKey]: next });
    },
    [codec, filters, param, paramKey, toasts, updateUrlQuery]
  );

  const setFilter = useCallback(
    (name: TName, values: FilterValue[]) => {
      const patch: FilterSelection<TName> = {};
      patch[name] = values;
      setFilters(patch);
    },
    [setFilters]
  );

  const clearFilters = useCallback(
    () => updateUrlQuery({ [paramKey]: undefined }),
    [paramKey, updateUrlQuery]
  );

  return {
    filters,
    param,
    setFilter,
    setFilters,
    clearFilters,
    hasActiveFilters: Object.keys(filters).length > 0,
  };
};
