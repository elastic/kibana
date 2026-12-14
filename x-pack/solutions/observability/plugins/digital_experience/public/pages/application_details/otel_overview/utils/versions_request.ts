/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { OverviewSearchParams } from '../../../../../common/overview_filters';
import type {
  VersionComparisonResponse,
  VersionsResponse,
} from '../../../../../common/types/versions';
import type { ApplicationRequest } from '../../../../hooks/use_application_data';
import { withOverviewFilters } from '../../../../utils/with_overview_filters';

/** The request for the versions of the application, narrowed by `searchParams`. */
export const versionsRequestOf = (
  searchParams: OverviewSearchParams
): ApplicationRequest<VersionsResponse> => {
  return (apiClient, options) => {
    return apiClient.fetch(
      'GET /internal/digital_experience/applications/{serviceName}/overview/versions',
      withOverviewFilters(options, searchParams)
    );
  };
};

/** The request for one version against the versions before it, narrowed by `searchParams`. */
export const versionComparisonRequestOf = (
  searchParams: OverviewSearchParams,
  version: string
): ApplicationRequest<VersionComparisonResponse> => {
  return (apiClient, { signal, params: { path, query } }) =>
    apiClient.fetch(
      'GET /internal/digital_experience/applications/{serviceName}/overview/versions/comparison',
      { signal, params: { path, query: { ...query, ...searchParams, version } } }
    );
};
