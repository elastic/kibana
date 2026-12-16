/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScoutPage, SecurityPageObjects } from '@kbn/scout-security';
import { createLazyPageObject } from '@kbn/scout-security';
import { EndpointDetailsInsightsPage } from './endpoint_details_insights';
import { EndpointListEmptyStatePage } from './endpoint_list_empty_state';
import { EndpointListPage } from '../../../../edr_response_actions/ui/fixtures/page_objects/endpoint_list_page';

export interface EndpointsPageObjects extends SecurityPageObjects {
  endpointDetailsInsights: EndpointDetailsInsightsPage;
  endpointListEmptyState: EndpointListEmptyStatePage;
  endpointList: EndpointListPage;
}

export const extendPageObjects = (
  pageObjects: SecurityPageObjects,
  page: ScoutPage
): EndpointsPageObjects => ({
  ...pageObjects,
  endpointDetailsInsights: createLazyPageObject(EndpointDetailsInsightsPage, page),
  endpointListEmptyState: createLazyPageObject(EndpointListEmptyStatePage, page),
  endpointList: createLazyPageObject(EndpointListPage, page),
});
