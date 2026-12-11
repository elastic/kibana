/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, z } from '@kbn/zod/v4';
import {
  CLICK_TYPES,
  DEFAULT_CLICK_TYPE,
  DEFAULT_GROUP_BY,
  GROUP_BY_PATTERN,
  type ClickMapResponse,
} from '../../../common/click_map';
import {
  APPLICATION_TAB_ROUTE_OPTIONS,
  APPLICATION_TAB_ROUTE_SECURITY,
  toApplicationSearch,
} from '../application_tab_route';
import { createDigitalExperienceServerRoute } from '../create_digital_experience_server_route';
import {
  START_AFTER_END_ISSUE,
  isStartBeforeEnd,
  serviceNameParam,
  timeRangeShape,
} from '../params';
import { getClickMap } from './get_click_map';

export const APPLICATION_CLICK_MAP_ENDPOINT =
  'GET /internal/digital_experience/applications/{serviceName}/click_map';

const MAX_PAGE_PATH_LENGTH = 512;

const clickMapRouteParams = lazySchema(() =>
  z.object({
    path: z.object({ serviceName: serviceNameParam() }),
    query: z
      .object({
        ...timeRangeShape(),
        // The most clicked page when left out.
        pagePath: z.string().min(1).max(MAX_PAGE_PATH_LENGTH).optional(),
        clickType: z.enum(CLICK_TYPES).default(DEFAULT_CLICK_TYPE),
        groupBy: z.string().regex(GROUP_BY_PATTERN).default(DEFAULT_GROUP_BY),
      })
      .refine(isStartBeforeEnd, START_AFTER_END_ISSUE),
  })
);

/** The Click map tab's route, keyed by its endpoint; `plugin.ts` registers it. */
export const clickMapRouteRepository = createDigitalExperienceServerRoute({
  endpoint: APPLICATION_CLICK_MAP_ENDPOINT,
  options: APPLICATION_TAB_ROUTE_OPTIONS,
  security: APPLICATION_TAB_ROUTE_SECURITY,
  params: clickMapRouteParams,
  handler: async (resources): Promise<ClickMapResponse> => {
    return getClickMap({
      ...(await toApplicationSearch(resources)),
      pagePath: resources.params.query.pagePath,
      clickType: resources.params.query.clickType,
      groupBy: resources.params.query.groupBy,
    });
  },
});
