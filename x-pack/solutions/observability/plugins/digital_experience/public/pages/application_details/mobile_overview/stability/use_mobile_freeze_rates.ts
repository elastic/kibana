/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MobileFreezeRatesResponse } from '../../../../../common/types/mobile';
import { useMobilePanelData, type MobilePanelRequest } from '../use_mobile_panel_data';

export interface MobileFreezeRatesState {
  /** The response of the current filters, `undefined` while they load. */
  freezeRates: MobileFreezeRatesResponse | undefined;
  isLoading: boolean;
  error: Error | undefined;
  refresh: () => void;
}

const fetchFreezeRates: MobilePanelRequest<MobileFreezeRatesResponse> = (apiClient, options) =>
  apiClient.fetch(
    'GET /internal/digital_experience/mobile_applications/{serviceName}/freeze_rates',
    options
  );

/** A mobile application's ANR and hang rates, over the URL's filters and range. */
export const useMobileFreezeRates = (serviceName: string): MobileFreezeRatesState => {
  const { response, ...state } = useMobilePanelData(fetchFreezeRates, serviceName);
  return { freezeRates: response, ...state };
};
