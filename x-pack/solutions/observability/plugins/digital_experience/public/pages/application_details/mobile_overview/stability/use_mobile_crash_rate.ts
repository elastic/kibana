/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MobileCrashRateResponse } from '../../../../../common/types/mobile';
import { useMobilePanelData, type MobilePanelRequest } from '../use_mobile_panel_data';

export interface MobileCrashRateState {
  /** The response of the current filters, `undefined` while they load. */
  crashRate: MobileCrashRateResponse | undefined;
  isLoading: boolean;
  error: Error | undefined;
  refresh: () => void;
}

const fetchCrashRate: MobilePanelRequest<MobileCrashRateResponse> = (apiClient, options) =>
  apiClient.fetch(
    'GET /internal/digital_experience/mobile_applications/{serviceName}/crash_rate',
    options
  );

/** A mobile application's crash rate over time, over the URL's filters and range. */
export const useMobileCrashRate = (serviceName: string): MobileCrashRateState => {
  const { response, ...state } = useMobilePanelData(fetchCrashRate, serviceName);
  return { crashRate: response, ...state };
};
