/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MobileViewsResponse } from '../../../../../common/types/mobile';
import { useMobilePanelData, type MobilePanelRequest } from '../use_mobile_panel_data';

export interface MobileViewsState {
  /** The response of the current filters, `undefined` while they load. */
  views: MobileViewsResponse | undefined;
  isLoading: boolean;
  error: Error | undefined;
  refresh: () => void;
}

const fetchViews: MobilePanelRequest<MobileViewsResponse> = (apiClient, options) =>
  apiClient.fetch(
    'GET /internal/digital_experience/mobile_applications/{serviceName}/views',
    options
  );

/** A mobile application's top screens, over the URL's filters and range. */
export const useMobileViews = (serviceName: string): MobileViewsState => {
  const { response, ...state } = useMobilePanelData(fetchViews, serviceName, {
    // The raw events have none of the summaries' fields the KQL query is on
    appliesKuery: false,
  });
  return { views: response, ...state };
};
