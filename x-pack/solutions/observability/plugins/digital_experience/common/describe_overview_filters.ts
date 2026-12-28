/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { partitionFilterValues } from './filter_values';
import {
  OVERVIEW_FILTER_NAMES,
  type OverviewFilterName,
  type OverviewFilters,
} from './overview_filters';

export const OVERVIEW_FILTER_LABELS: Record<OverviewFilterName, string> = {
  browser: i18n.translate('xpack.digitalExperience.overview.filters.browserLabel', {
    defaultMessage: 'Browser',
  }),
  os: i18n.translate('xpack.digitalExperience.overview.filters.osLabel', {
    defaultMessage: 'OS',
  }),
  device: i18n.translate('xpack.digitalExperience.overview.filters.deviceLabel', {
    defaultMessage: 'Device',
  }),
  country: i18n.translate('xpack.digitalExperience.overview.filters.countryLabel', {
    defaultMessage: 'Country',
  }),
  appVersion: i18n.translate('xpack.digitalExperience.overview.filters.appVersionLabel', {
    defaultMessage: 'App version',
  }),
  pageUrl: i18n.translate('xpack.digitalExperience.overview.filters.pageLabel', {
    defaultMessage: 'Page',
  }),
  pageContains: i18n.translate('xpack.digitalExperience.overview.filters.pageContainsLabel', {
    defaultMessage: 'URL contains',
  }),
};

/** Formats active Overview filters and an optional KQL query into readable summary entries. */
export const describeOverviewFilters = (filters?: OverviewFilters, kuery?: string): string[] => {
  const parts: string[] = [];
  if (filters) {
    for (const name of OVERVIEW_FILTER_NAMES) {
      const { include, exclude } = partitionFilterValues(filters[name] ?? []);
      const label = OVERVIEW_FILTER_LABELS[name];
      if (include.length > 0) {
        parts.push(`${label}: ${include.join(', ')}`);
      }
      if (exclude.length > 0) {
        parts.push(`NOT ${label}: ${exclude.join(', ')}`);
      }
    }
  }
  const trimmedKuery = kuery?.trim();
  if (trimmedKuery) {
    parts.push(`KQL: ${trimmedKuery}`);
  }
  return parts;
};
