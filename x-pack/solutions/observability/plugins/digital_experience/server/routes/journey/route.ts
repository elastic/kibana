/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, z } from '@kbn/zod/v4';
import {
  JOURNEY_DEFAULT_DEPTH,
  JOURNEY_DEFAULT_PAGES_PER_STEP,
  JOURNEY_MAX_DEPTH,
  JOURNEY_MAX_PAGES_PER_STEP,
  JOURNEY_PAGE_MAX_LENGTH,
  type JourneyResponse,
} from '../../../common/journey';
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
import { getJourney } from './get_journey';

export const APPLICATION_JOURNEY_ENDPOINT =
  'GET /internal/digital_experience/applications/{serviceName}/journey';

const journeyRouteParams = lazySchema(() =>
  z.object({
    path: z.object({ serviceName: serviceNameParam() }),
    query: z
      .object({
        ...timeRangeShape(),
        // The page most sessions open with when left out.
        startPage: z.string().min(1).max(JOURNEY_PAGE_MAX_LENGTH).optional(),
        depth: z.coerce.number().int().min(1).max(JOURNEY_MAX_DEPTH).default(JOURNEY_DEFAULT_DEPTH),
        pagesPerStep: z.coerce
          .number()
          .int()
          .min(1)
          .max(JOURNEY_MAX_PAGES_PER_STEP)
          .default(JOURNEY_DEFAULT_PAGES_PER_STEP),
      })
      .refine(isStartBeforeEnd, START_AFTER_END_ISSUE),
  })
);

/** The Page journeys tab's route, keyed by its endpoint. */
export const journeyRouteRepository = createDigitalExperienceServerRoute({
  endpoint: APPLICATION_JOURNEY_ENDPOINT,
  options: APPLICATION_TAB_ROUTE_OPTIONS,
  security: APPLICATION_TAB_ROUTE_SECURITY,
  params: journeyRouteParams,
  handler: async (resources): Promise<JourneyResponse> => {
    const { startPage, depth, pagesPerStep } = resources.params.query;
    return getJourney({
      ...(await toApplicationSearch(resources)),
      startPage,
      depth,
      pagesPerStep,
    });
  },
});
