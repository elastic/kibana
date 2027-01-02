/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  ApplicationJourneyResponse,
  ApplicationJourneySignalsResponse,
  ApplicationStepSuggestionsResponse,
  ApplicationJourneyStepResponse,
  ApplicationJourneyStepsResponse,
  JourneySessionSteps,
} from '../../../common/journeys';
import type { JourneyStep } from '../../../common/analysis/step';
import { getSummariesReachFor } from '../../lib/helpers/get_summaries_reach_for';
import {
  APPLICATION_TAB_ROUTE_OPTIONS,
  APPLICATION_TAB_ROUTE_SECURITY,
  journeyApplicationTabRouteParams,
  journeyStepApplicationTabRouteParams,
  journeyStepsApplicationTabRouteParams,
  stepSuggestionsApplicationTabRouteParams,
  toApplicationSearch,
} from '../application_tab_route';
import {
  createDigitalExperienceServerRoute,
  type DigitalExperienceRouteHandlerResources,
} from '../create_digital_experience_server_route';
import {
  getJourney,
  getJourneySignals,
  getJourneyStep,
  getJourneySteps,
  getStepSuggestions,
} from './get_journey';

/** The length of the sessions a journey reads, from its route's query. */
const sessionStepsOf = ({
  minSessionSteps,
  maxSessionSteps,
}: {
  minSessionSteps?: number;
  maxSessionSteps?: number;
}): JourneySessionSteps => ({ min: minSessionSteps, max: maxSessionSteps });

/**
 * A journey route's search, and how far the session summaries reach when the anchor is a page,
 * which they can pick the sessions of.
 */
const toJourneySearch = async (
  resources: Parameters<typeof toApplicationSearch>[0] &
    Pick<DigitalExperienceRouteHandlerResources, 'getSessionsServices'>,
  anchor: JourneyStep | undefined
) => {
  const search = await toApplicationSearch(resources);
  const summaries =
    anchor?.type === 'page'
      ? await getSummariesReachFor({
          indices: search.indices,
          getSessionsServices: resources.getSessionsServices,
          logger: resources.logger,
        })
      : null;
  return { ...search, summaries };
};

export const APPLICATION_JOURNEY_ENDPOINT =
  'GET /internal/digital_experience/applications/{serviceName}/journey';

export const APPLICATION_JOURNEY_STEPS_ENDPOINT =
  'GET /internal/digital_experience/applications/{serviceName}/journey/steps';

export const APPLICATION_JOURNEY_STEP_ENDPOINT =
  'GET /internal/digital_experience/applications/{serviceName}/journey/step';

export const APPLICATION_JOURNEY_SIGNALS_ENDPOINT =
  'GET /internal/digital_experience/applications/{serviceName}/journey/signals';

export const APPLICATION_STEP_SUGGESTIONS_ENDPOINT =
  'GET /internal/digital_experience/applications/{serviceName}/funnels/step-suggestions';

const journeyRoute = createDigitalExperienceServerRoute({
  endpoint: APPLICATION_JOURNEY_ENDPOINT,
  options: APPLICATION_TAB_ROUTE_OPTIONS,
  security: APPLICATION_TAB_ROUTE_SECURITY,
  params: journeyApplicationTabRouteParams,
  handler: async (resources): Promise<ApplicationJourneyResponse> => {
    const { direction, anchor, steps, combineRepeated, includeClicks, through, compareTo } =
      resources.params.query;
    return getJourney({
      sessionSteps: sessionStepsOf(resources.params.query),
      compareTo,
      ...(await toJourneySearch(resources, anchor)),
      direction,
      anchor,
      steps,
      combineRepeated,
      includeClicks,
      through,
    });
  },
});

const journeyStepRoute = createDigitalExperienceServerRoute({
  endpoint: APPLICATION_JOURNEY_STEP_ENDPOINT,
  options: APPLICATION_TAB_ROUTE_OPTIONS,
  security: APPLICATION_TAB_ROUTE_SECURITY,
  params: journeyStepApplicationTabRouteParams,
  handler: async (resources): Promise<ApplicationJourneyStepResponse> => {
    const { direction, anchor, steps, combineRepeated, includeClicks, through, node } =
      resources.params.query;
    return getJourneyStep({
      sessionSteps: sessionStepsOf(resources.params.query),
      ...(await toJourneySearch(resources, anchor)),
      direction,
      anchor,
      steps,
      combineRepeated,
      includeClicks,
      through,
      node: node[0],
    });
  },
});

/** What each node's sessions ran into, for the badges of the nodes that stand out. */
const journeySignalsRoute = createDigitalExperienceServerRoute({
  endpoint: APPLICATION_JOURNEY_SIGNALS_ENDPOINT,
  options: APPLICATION_TAB_ROUTE_OPTIONS,
  security: APPLICATION_TAB_ROUTE_SECURITY,
  params: journeyApplicationTabRouteParams,
  handler: async (resources): Promise<ApplicationJourneySignalsResponse> => {
    const { direction, anchor, steps, combineRepeated, includeClicks, through } =
      resources.params.query;
    return getJourneySignals({
      sessionSteps: sessionStepsOf(resources.params.query),
      ...(await toJourneySearch(resources, anchor)),
      direction,
      anchor,
      steps,
      combineRepeated,
      includeClicks,
      through,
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

/** The pages, clicked elements and actions a funnel step can be, for an application. */
const stepSuggestionsRoute = createDigitalExperienceServerRoute({
  endpoint: APPLICATION_STEP_SUGGESTIONS_ENDPOINT,
  options: APPLICATION_TAB_ROUTE_OPTIONS,
  security: APPLICATION_TAB_ROUTE_SECURITY,
  params: stepSuggestionsApplicationTabRouteParams,
  handler: async (resources): Promise<ApplicationStepSuggestionsResponse> =>
    getStepSuggestions(await toApplicationSearch(resources), resources.params.query.size),
});

/** The Journeys tab's routes, keyed by their endpoints; `plugin.ts` registers them. */
export const journeysRouteRepository = {
  ...stepSuggestionsRoute,
  ...journeyRoute,
  ...journeyStepsRoute,
  ...journeyStepRoute,
  ...journeySignalsRoute,
};
