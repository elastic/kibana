/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MobileRenderingResponse } from '../../../../../common/types/mobile';
import { useMobilePanelData, type MobilePanelRequest } from '../use_mobile_panel_data';

export interface MobileRenderingState {
  /** The response of the current filters, `undefined` while they load. */
  rendering: MobileRenderingResponse | undefined;
  isLoading: boolean;
  error: Error | undefined;
  refresh: () => void;
}

const fetchRendering: MobilePanelRequest<MobileRenderingResponse> = (apiClient, options) =>
  apiClient.fetch(
    'GET /internal/digital_experience/mobile_applications/{serviceName}/rendering',
    options
  );

/** The rendering quality of a mobile application's screen visits over time. */
export const useMobileRendering = (serviceName: string): MobileRenderingState => {
  const { response, ...state } = useMobilePanelData(fetchRendering, serviceName, {
    // The raw events have none of the summaries' fields the KQL query is on
    appliesKuery: false,
  });
  return { rendering: response, ...state };
};
