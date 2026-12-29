/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MobileNetworkResponse } from '../../../../common/types/network';
import {
  useMobilePanelData,
  type MobilePanelRequest,
} from '../mobile_overview/use_mobile_panel_data';

export interface MobileNetworkState {
  /** The response of the current filters, `undefined` while they load. */
  network: MobileNetworkResponse | undefined;
  isLoading: boolean;
  error: Error | undefined;
  refresh: () => void;
}

const fetchNetwork: MobilePanelRequest<MobileNetworkResponse> = (apiClient, options) =>
  apiClient.fetch(
    'GET /internal/digital_experience/mobile_applications/{serviceName}/network',
    options
  );

/** A mobile application's endpoints, over the URL's range, filters and the Network tab's KQL query. */
export const useMobileNetwork = (serviceName: string): MobileNetworkState => {
  const { response, ...state } = useMobilePanelData(fetchNetwork, serviceName, { tab: 'network' });
  return { network: response, ...state };
};
