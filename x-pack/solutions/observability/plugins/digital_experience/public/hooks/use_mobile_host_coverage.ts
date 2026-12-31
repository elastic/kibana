/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MobileHostCoverageResponse } from '../../common/types/network';
import {
  useMobilePanelData,
  type MobilePanelRequest,
} from '../pages/application_details/mobile_overview/use_mobile_panel_data';

export interface MobileHostCoverageState {
  /** The coverage of the current filters, `undefined` while they load. */
  coverage: MobileHostCoverageResponse | undefined;
  isLoading: boolean;
  error: Error | undefined;
  refresh: () => void;
}

const fetchCoverage: MobilePanelRequest<MobileHostCoverageResponse> = (apiClient, options) =>
  apiClient.fetch(
    'GET /internal/digital_experience/mobile_applications/{serviceName}/network/coverage',
    options
  );

/**
 * A mobile application's traces by request host, over the URL's range, filters and the Network
 * tab's KQL query: read apart from the endpoints, so a slow count leaves the tables available.
 */
export const useMobileHostCoverage = (serviceName: string): MobileHostCoverageState => {
  const { response, ...state } = useMobilePanelData(fetchCoverage, serviceName, {
    tab: 'network',
  });
  return { coverage: response, ...state };
};
