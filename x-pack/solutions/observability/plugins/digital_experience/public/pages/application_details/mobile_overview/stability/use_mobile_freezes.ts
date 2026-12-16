/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MobileFreezesResponse } from '../../../../../common/types/mobile';
import { useMobilePanelData, type MobilePanelRequest } from '../use_mobile_panel_data';

export interface MobileFreezesState {
  /** The response of the current filters, `undefined` while they load. */
  freezes: MobileFreezesResponse | undefined;
  isLoading: boolean;
  error: Error | undefined;
  refresh: () => void;
}

const fetchFreezes: MobilePanelRequest<MobileFreezesResponse> = (apiClient, options) =>
  apiClient.fetch(
    'GET /internal/digital_experience/mobile_applications/{serviceName}/freezes',
    options
  );

/** A mobile application's ANRs and hangs over time, over the URL's filters and range. */
export const useMobileFreezes = (serviceName: string): MobileFreezesState => {
  const { response, ...state } = useMobilePanelData(fetchFreezes, serviceName);
  return { freezes: response, ...state };
};
