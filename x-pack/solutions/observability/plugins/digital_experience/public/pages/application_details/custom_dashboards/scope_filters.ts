/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  ENVIRONMENT_ALL_VALUE,
  RESOURCE_ATTRIBUTES_DEPLOYMENT_ENVIRONMENT_NAME,
  SERVICE_ENVIRONMENT,
  SERVICE_NAME,
  getEnvironmentLabel,
} from '@kbn/apm-types';
import { FILTERS, FilterStateStore, type Filter } from '@kbn/es-query';
import { environmentFilter } from '../../../../common/environment_filter';

/** Marks the filters the tab adds, so it can find and replace them among the dashboard's own. */
export const SCOPE_FILTER_OWNER = 'digitalExperienceScope';

/**
 * The environment fields of both sources: Classic RUM sets `service.environment`, EDOT Browser
 * either of them. One set for every application, so a panel over either source is scoped alike.
 */
export const SCOPE_ENVIRONMENT_FIELDS = [
  SERVICE_ENVIRONMENT,
  RESOURCE_ATTRIBUTES_DEPLOYMENT_ENVIRONMENT_NAME,
];

/**
 * How the `service.name` filter is built: a phrase filter keyed by the field, which data-view
 * panels drop when `courier:ignoreFilterIfFieldNotInIndex` is on and their data view lacks the
 * field, or a custom query DSL filter without a key, which every panel applies.
 */
export type ServiceNameFilterVariant = 'phrase' | 'custom';

const appState = { store: FilterStateStore.APP_STATE };

const serviceNameFilter = (serviceName: string, variant: ServiceNameFilterVariant): Filter => {
  if (variant === 'phrase') {
    return {
      meta: {
        key: SERVICE_NAME,
        type: FILTERS.PHRASE,
        params: { query: serviceName },
        disabled: false,
        negate: false,
        alias: null,
        controlledBy: SCOPE_FILTER_OWNER,
      },
      query: { match_phrase: { [SERVICE_NAME]: serviceName } },
      $state: appState,
    };
  }
  return {
    meta: {
      type: FILTERS.CUSTOM,
      disabled: false,
      negate: false,
      alias: `${SERVICE_NAME}: ${serviceName}`,
      controlledBy: SCOPE_FILTER_OWNER,
    },
    query: { term: { [SERVICE_NAME]: serviceName } },
    $state: appState,
  };
};

/**
 * The filters that scope a dashboard to one application and environment, whatever data view or
 * ES|QL query its panels use: they name no data view, and are app-state filters, which a
 * drilldown only carries when it is set to use the dashboard's filters. No environment filter for
 * all environments; "Not defined" matches the sentinel or documents without an environment.
 */
export const buildScopeFilters = ({
  serviceName,
  environment,
  serviceNameVariant = 'custom',
}: {
  serviceName: string;
  environment: string | undefined;
  serviceNameVariant?: ServiceNameFilterVariant;
}): Filter[] => {
  const filters = [serviceNameFilter(serviceName, serviceNameVariant)];
  if (!environment || environment === ENVIRONMENT_ALL_VALUE) {
    return filters;
  }
  return [
    ...filters,
    {
      meta: {
        type: FILTERS.CUSTOM,
        disabled: false,
        negate: false,
        alias: `environment: ${getEnvironmentLabel(environment)}`,
        controlledBy: SCOPE_FILTER_OWNER,
      },
      query: environmentFilter(SCOPE_ENVIRONMENT_FIELDS, environment),
      $state: appState,
    },
  ];
};

export const isScopeFilter = (filter: Filter): boolean =>
  filter.meta?.controlledBy === SCOPE_FILTER_OWNER;

/** The dashboard's own filters without the scope ones, followed by `scopeFilters`. */
export const withScopeFilters = (
  filters: Filter[] | undefined,
  scopeFilters: Filter[]
): Filter[] => [...(filters ?? []).filter((filter) => !isScopeFilter(filter)), ...scopeFilters];
