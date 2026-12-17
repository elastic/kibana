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
  MAX_SCREEN_NAME_LENGTH,
} from '../filter_lengths';
import { singleIncludedValue } from '../filter_values';
import { createFiltersParam, type FilterSelection } from '../filters_param';

/**
 * The filters of the mobile application page, in display order: the release in `service.version`,
 * the resource `os.name`, the OS name and major version (e.g. `iOS 18`, so Android and iOS majors
 * stay apart), the device's `device.model.identifier`, the `network.connection.type`, the
 * country from GeoIP and the `app.screen.name`. The environment has a picker of its own.
 */
export const MOBILE_FILTER_NAMES = [
  'release',
  'os',
  'osVersion',
  'device',
  'network',
  'country',
  'screen',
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
  screen: MAX_SCREEN_NAME_LENGTH,
} as const satisfies Record<MobileFilterName, number>;

/** A numeric OS major, e.g. `18` of `18.1`, as the OS version filter takes it. */
export const OS_MAJOR_PATTERN = '[0-9]+';

/**
 * An OS version filter value, e.g. `iOS 18`: an OS name and a numeric major. Lucene's `RLIKE` and
 * JS (with the `s` flag) read it alike, so the options query and the param take the same values.
 */
export const OS_MAJOR_VERSION_PATTERN = `(.+) (${OS_MAJOR_PATTERN})`;

const OS_MAJOR_VERSION = new RegExp(`^${OS_MAJOR_VERSION_PATTERN}$`, 's');

/** The mobile page's filters as one param, Kibana filters as rison (see `filters_param.ts`). */
export const mobileFiltersParam = createFiltersParam({
  names: MOBILE_FILTER_NAMES,
  maxLengths: MOBILE_FILTER_MAX_LENGTHS,
  // An OS version without a numeric major matches no summary, while Discover would match its text.
  valueRules: {
    osVersion: {
      isValid: (value) => OS_MAJOR_VERSION.test(value),
      shape: 'an OS name and a numeric major, e.g. iOS 18',
    },
  },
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
 * The OS name and release an alert rule takes from the filters, each a single included value,
 * whether the filters also narrow the view in a way the rule can't apply, and the view's KQL query,
 * which the rule can't apply either.
 */
export const toMobileAlertScope = (
  filters: MobileFilters,
  kuery?: string
): { osName?: string; release?: string; hasUnsupportedFilters: boolean; kuery?: string } => {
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
    kuery,
  };
};

/** The OS name and major of an OS version filter value, or `undefined` when it has no numeric major. */
export const parseOsMajorVersion = (
  value: string
): { osName: string; major: string } | undefined => {
  const match = OS_MAJOR_VERSION.exec(value);
  return match ? { osName: match[1], major: match[2] } : undefined;
};
