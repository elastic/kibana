/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  ApplicationJourneyResponse,
  ApplicationJourneyStepsResponse,
} from '../../../common/journeys';
import {
  APPLICATION_TAB_ROUTE_OPTIONS,
  APPLICATION_TAB_ROUTE_SECURITY,
  journeyApplicationTabRouteParams,
  journeyStepsApplicationTabRouteParams,
  toApplicationSearch,
} from '../application_tab_route';
import { createDigitalExperienceServerRoute } from '../create_digital_experience_server_route';
import { getJourney, getJourneySteps } from './get_journey';

export const APPLICATION_JOURNEY_ENDPOINT =
  'GET /internal/digital_experience/applications/{serviceName}/journey';

export const APPLICATION_JOURNEY_STEPS_ENDPOINT =
  'GET /internal/digital_experience/applications/{serviceName}/journey/steps';

const journeyRoute = createDigitalExperienceServerRoute({
  endpoint: APPLICATION_JOURNEY_ENDPOINT,
  options: APPLICATION_TAB_ROUTE_OPTIONS,
  security: APPLICATION_TAB_ROUTE_SECURITY,
  params: journeyApplicationTabRouteParams,
  handler: async (resources): Promise<ApplicationJourneyResponse> => {
    const { direction, anchor, steps, combineRepeated } = resources.params.query;
    return getJourney({
      ...(await toApplicationSearch(resources)),
      direction,
      anchor,
      steps,
      combineRepeated,
    });
  },
});

const journeyStepsRoute = createDigitalExperienceServerRoute({
  endpoint: APPLICATION_JOURNEY_STEPS_ENDPOINT,
  options: APPLICATION_TAB_ROUTE_OPTIONS,
  security: APPLICATION_TAB_ROUTE_SECURITY,
  params: journeyStepsApplicationTabRouteParams,
  handler: async (resources): Promise<ApplicationJourneyStepsResponse> =>
    getJourneySteps(await toApplicationSearch(resources)),
});

/** The Journeys tab's routes, keyed by their endpoints; `plugin.ts` registers them. */
export const journeysRouteRepository = { ...journeyRoute, ...journeyStepsRoute };
