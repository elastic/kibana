/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  MAX_COUNTRY_LENGTH,
  MAX_DEVICE_MODEL_LENGTH,
  MAX_NETWORK_TYPE_LENGTH,
  MAX_OS_NAME_LENGTH,
  MAX_OS_VERSION_LENGTH,
  MAX_RELEASE_LENGTH,
} from '../filter_lengths';
import { singleIncludedValue } from '../filter_values';
import { createFiltersParam, type FilterSelection } from '../filters_param';

/**
 * The filters of the mobile application page, in display order: the release in `service.version`,
 * the resource `os.name`, the OS name and major version (e.g. `iOS 18`, so Android and iOS majors
 * stay apart), the device's `device.model.identifier`, the `network.connection.type` and the
 * country from GeoIP. The environment has a picker of its own.
 */
export const MOBILE_FILTER_NAMES = [
  'release',
  'os',
  'osVersion',
  'device',
  'network',
  'country',
] as const;

export type MobileFilterName = (typeof MOBILE_FILTER_NAMES)[number];

/** The selected values of each of the mobile page's filters (see `FilterSelection`). */
export type MobileFilters = FilterSelection<MobileFilterName>;

/** The longest value of each filter, as the routes and the URL take it. */
export const MOBILE_FILTER_MAX_LENGTHS = {
  release: MAX_RELEASE_LENGTH,
  os: MAX_OS_NAME_LENGTH,
  osVersion: MAX_OS_VERSION_LENGTH,
  device: MAX_DEVICE_MODEL_LENGTH,
  network: MAX_NETWORK_TYPE_LENGTH,
  country: MAX_COUNTRY_LENGTH,
} as const satisfies Record<MobileFilterName, number>;

/** The mobile page's filters as one param, Kibana filters as rison (see `filters_param.ts`). */
export const mobileFiltersParam = createFiltersParam({
  names: MOBILE_FILTER_NAMES,
  maxLengths: MOBILE_FILTER_MAX_LENGTHS,
  pageName: 'mobile application',
});

/** The URL param of the mobile page's filters; the Overview's `filters` param takes other names. */
export const MOBILE_FILTERS_URL_PARAM = 'mobileFilters';

/** The filters of `filters` but `names`. */
export const omitMobileFilters = (
  filters: MobileFilters,
  names: readonly MobileFilterName[]
): MobileFilters =>
  Object.fromEntries(
    Object.entries(filters).filter(([name]) => !names.some((omitted) => omitted === name))
  );

/**
 * The OS name and release an alert rule takes from the filters, each a single included value, and
 * whether the filters also narrow the view in a way the rule can't apply.
 */
export const toMobileAlertScope = (
  filters: MobileFilters
): { osName?: string; release?: string; hasUnsupportedFilters: boolean } => {
  const osName = singleIncludedValue(filters.os);
  const release = singleIncludedValue(filters.release);
  const applied = new Set<MobileFilterName>([
    ...(osName ? (['os'] as const) : []),
    ...(release ? (['release'] as const) : []),
  ]);
  return {
    osName,
    release,
    hasUnsupportedFilters: MOBILE_FILTER_NAMES.some(
      (name) => (filters[name]?.length ?? 0) > 0 && !applied.has(name)
    ),
  };
};

/** An OS version filter value, e.g. `iOS 18`: an OS name and a numeric major. */
const OS_MAJOR_VERSION = /^(.+) ([0-9]+)$/;

/** The OS name and major of an OS version filter value, or `undefined` when it has no numeric major. */
export const parseOsMajorVersion = (
  value: string
): { osName: string; major: string } | undefined => {
  const match = OS_MAJOR_VERSION.exec(value);
  return match ? { osName: match[1], major: match[2] } : undefined;
};
