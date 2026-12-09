/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import type { OverviewSearchParams } from '../../../../common/overview_filters';
import type { ScorecardReport } from '../../../../common/types/scorecard';
import type { ApplicationData, ApplicationRequest } from '../../../hooks/use_application_data';
import { useApplicationData } from '../../../hooks/use_application_data';
import { useOverviewSearchParams } from '../../../hooks/use_overview_search';
import { withOverviewFilters } from '../../../utils/with_overview_filters';

const scorecardRequestOf =
  (searchParams: OverviewSearchParams): ApplicationRequest<ScorecardReport> =>
  (apiClient, options) =>
    apiClient.fetch(
      'GET /internal/digital_experience/applications/{serviceName}/report/scorecard',
      withOverviewFilters(options, searchParams)
    );

/** The scorecard of one application in the selected time range, environment, and filters. */
export const useScorecardReport = (serviceName: string): ApplicationData<ScorecardReport> => {
  const searchParams = useOverviewSearchParams();
  const request = useMemo(() => scorecardRequestOf(searchParams), [searchParams]);
  return useApplicationData(serviceName, request);
};
