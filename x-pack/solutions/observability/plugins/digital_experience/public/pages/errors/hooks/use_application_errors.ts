/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { URL_FILTER_NAMES } from '../../../../common/overview_filters';
import type { OverviewSearchParams } from '../../../../common/overview_filters';
import { omitOverviewFilters } from '../../../../common/overview_filters_param';
import type {
  ApplicationErrorsResponse,
  JsErrorDetails,
  JsErrorOccurrenceResponse,
} from '../../../../common/types/errors';
import type {
  ApplicationData,
  ApplicationRequest,
  ApplicationRequestOptions,
} from '../../../hooks/use_application_data';
import { useApplicationData } from '../../../hooks/use_application_data';
import { useOverviewSearchParams } from '../../../hooks/use_overview_search';
import { withOverviewFilters } from '../../../utils/with_overview_filters';

export type ApplicationErrors = ApplicationData<ApplicationErrorsResponse>;

const errorOptions = (options: ApplicationRequestOptions, searchParams: OverviewSearchParams) => {
  // The URL text does not apply to errors: they carry no URL, and the route rejects it.
  const { filters, ...rest } = searchParams;
  const errorFilters = omitOverviewFilters(filters, URL_FILTER_NAMES);
  const errorsParams: OverviewSearchParams = errorFilters
    ? { ...rest, filters: errorFilters }
    : rest;
  return withOverviewFilters(options, errorsParams);
};

/**
 * The JS error groups of one application in the selected time range and environment, for the Errors
 * tab and the Overview's top errors, narrowed by the filters and the KQL query of the URL.
 */
export const useApplicationErrors = (
  serviceName: string,
  {
    includeImpact = false,
    includeFilterOptions = false,
    errorFacets,
  }: { includeImpact?: boolean; includeFilterOptions?: boolean; errorFacets?: string } = {}
): ApplicationErrors => {
  const searchParams = useOverviewSearchParams();
  const request = useMemo<ApplicationRequest<ApplicationErrorsResponse>>(
    () => (apiClient, options) => {
      const {
        signal,
        params: { path, query },
      } = errorOptions(options, searchParams);
      return apiClient.fetch('GET /internal/digital_experience/applications/{serviceName}/errors', {
        signal,
        params: {
          path,
          query: {
            ...query,
            ...(includeImpact && { includeImpact }),
            ...(includeFilterOptions && { includeFilterOptions: 'true' as const }),
            ...(errorFacets && { errorFacets }),
          },
        },
      });
    },
    [searchParams, includeImpact, includeFilterOptions, errorFacets]
  );
  return useApplicationData(serviceName, request);
};

const useErrorGroupOptions = (
  fingerprint: string,
  range: ApplicationErrorsResponse['histogramRange']
) => {
  const searchParams = useOverviewSearchParams();
  return useMemo(
    () => (options: ApplicationRequestOptions) => {
      const {
        signal,
        params: { path, query },
      } = errorOptions(options, searchParams);
      // Relative date math must resolve to the same window as the table, even if opened later.
      return {
        signal,
        params: { path: { ...path, fingerprint }, query: { ...query, ...range } },
      };
    },
    [searchParams, fingerprint, range]
  );
};

export const useErrorDetails = (
  serviceName: string,
  fingerprint: string,
  range: ApplicationErrorsResponse['histogramRange']
): ApplicationData<JsErrorDetails> => {
  const groupOptions = useErrorGroupOptions(fingerprint, range);
  const request = useMemo<ApplicationRequest<JsErrorDetails>>(
    () => (apiClient, options) =>
      apiClient.fetch(
        'GET /internal/digital_experience/applications/{serviceName}/errors/{fingerprint}',
        groupOptions(options)
      ),
    [groupOptions]
  );
  return useApplicationData(serviceName, request);
};

export type OccurrencePosition =
  | { direction: 'first' | 'latest' }
  | { direction: 'previous' | 'next'; cursor: string };

export const useErrorOccurrence = (
  serviceName: string,
  fingerprint: string,
  range: ApplicationErrorsResponse['histogramRange'],
  position: OccurrencePosition
): ApplicationData<JsErrorOccurrenceResponse> => {
  const groupOptions = useErrorGroupOptions(fingerprint, range);
  const request = useMemo<ApplicationRequest<JsErrorOccurrenceResponse>>(
    () => (apiClient, options) => {
      const {
        signal,
        params: { path, query },
      } = groupOptions(options);
      return apiClient.fetch(
        'GET /internal/digital_experience/applications/{serviceName}/errors/{fingerprint}/occurrence',
        { signal, params: { path, query: { ...query, ...position } } }
      );
    },
    [groupOptions, position]
  );
  return useApplicationData(serviceName, request);
};
