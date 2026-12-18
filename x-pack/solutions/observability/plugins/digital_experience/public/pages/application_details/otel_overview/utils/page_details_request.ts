/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { OverviewSearchParams } from '../../../../../common/overview_filters';
import type { ApplicationPageDetailsResponse } from '../../../../../common/types/overview';
import type { ApplicationRequest } from '../../../../hooks/use_application_data';
import { withOverviewFilters } from '../../../../utils/with_overview_filters';

/** The request for the details of one page of Top pages, in the Overview's filters. */
export const pageDetailsRequestOf = (
  searchParams: OverviewSearchParams,
  page: string
): ApplicationRequest<ApplicationPageDetailsResponse> => {
  return (apiClient, options) => {
    const { signal, params } = withOverviewFilters(options, searchParams);
    return apiClient.fetch(
      'GET /internal/digital_experience/applications/{serviceName}/overview/page-details',
      { signal, params: { ...params, query: { ...params.query, page } } }
    );
  };
};
