/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  MAX_NETWORK_TYPE_LENGTH,
  MAX_OS_NAME_LENGTH,
  MAX_OS_VERSION_LENGTH,
  MAX_RELEASE_LENGTH,
} from '../filter_lengths';
import { createFiltersParam, type FilterSelection } from '../filters_param';

/**
 * The filters of the mobile application page, in display order: the resource `os.name`, the OS
 * name and major version (e.g. `iOS 18`, so Android and iOS majors stay apart), the release in
 * `service.version`, and the `network.connection.type` an event was sent on. The environment has
 * a picker of its own.
 */
export const MOBILE_FILTER_NAMES = ['os', 'osVersion', 'release', 'network'] as const;

export type MobileFilterName = (typeof MOBILE_FILTER_NAMES)[number];

/** The selected values of each of the mobile page's filters (see `FilterSelection`). */
export type MobileFilters = FilterSelection<MobileFilterName>;

/** The longest value of each filter, as the routes and the URL take it. */
export const MOBILE_FILTER_MAX_LENGTHS = {
  os: MAX_OS_NAME_LENGTH,
  osVersion: MAX_OS_VERSION_LENGTH,
  release: MAX_RELEASE_LENGTH,
  network: MAX_NETWORK_TYPE_LENGTH,
} as const satisfies Record<MobileFilterName, number>;

/** The mobile page's filters as one param, Kibana filters as rison (see `filters_param.ts`). */
export const mobileFiltersParam = createFiltersParam({
  names: MOBILE_FILTER_NAMES,
  maxLengths: MOBILE_FILTER_MAX_LENGTHS,
  pageName: 'mobile application',
});

/** The URL param of the mobile page's filters; the Overview's `filters` param takes other names. */
export const MOBILE_FILTERS_URL_PARAM = 'mobileFilters';

/**
 * The page's filters param with the OS name and release of a link from before the filters were
 * one param, each as a single included value; a filter the param already has keeps its values.
 * A value the param can't hold is left out.
 */
export const withLegacyMobileFilters = (
  raw: string | undefined,
  { osName, release }: { osName?: unknown; release?: unknown }
): string | undefined => {
  const legacy: ReadonlyArray<readonly [MobileFilterName, unknown]> = [
    ['os', osName],
    ['release', release],
  ];
  const filters = legacy.reduce<MobileFilters>((kept, [name, value]) => {
    if (typeof value !== 'string' || value === '' || kept[name]) {
      return kept;
    }
    const withValue = { ...kept, [name]: [{ value, exclude: false }] };
    const encoded = mobileFiltersParam.encode(withValue);
    return encoded !== undefined && mobileFiltersParam.issue(encoded) === undefined
      ? withValue
      : kept;
  }, mobileFiltersParam.read(raw));
  return mobileFiltersParam.encode(filters);
};

/** The filters of `filters` but `names`. */
export const omitMobileFilters = (
  filters: MobileFilters,
  names: readonly MobileFilterName[]
): MobileFilters =>
  Object.fromEntries(
    Object.entries(filters).filter(([name]) => !names.some((omitted) => omitted === name))
  );
