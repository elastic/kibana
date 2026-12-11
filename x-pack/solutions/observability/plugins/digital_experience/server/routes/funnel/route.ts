/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, z } from '@kbn/zod/v4';
import {
  FUNNEL_STEPS_PARAM_MAX_LENGTH,
  parseFunnelSteps,
  type FunnelResponse,
} from '../../../common/funnel';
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
import { getFunnel } from './get_funnel';

export const APPLICATION_FUNNEL_ENDPOINT =
  'GET /internal/digital_experience/applications/{serviceName}/funnel';

const funnelRouteParams = lazySchema(() =>
  z.object({
    path: z.object({ serviceName: serviceNameParam() }),
    query: z
      .object({
        ...timeRangeShape(),
        // The steps as JSON (see `FunnelStepDef`); only the pages are answered when left out.
        steps: z.string().max(FUNNEL_STEPS_PARAM_MAX_LENGTH).optional(),
      })
      .refine(isStartBeforeEnd, START_AFTER_END_ISSUE)
      .refine(({ steps }) => steps === undefined || parseFunnelSteps(steps) !== null, {
        message: '`steps` must be a JSON list of valid funnel steps',
        path: ['steps'],
      }),
  })
);

/** The Funnels tab's route, keyed by its endpoint. */
export const funnelRouteRepository = createDigitalExperienceServerRoute({
  endpoint: APPLICATION_FUNNEL_ENDPOINT,
  options: APPLICATION_TAB_ROUTE_OPTIONS,
  security: APPLICATION_TAB_ROUTE_SECURITY,
  params: funnelRouteParams,
  handler: async (resources): Promise<FunnelResponse> => {
    const { steps } = resources.params.query;
    return getFunnel({
      ...(await toApplicationSearch(resources)),
      steps: (steps !== undefined ? parseFunnelSteps(steps) : null) ?? [],
    });
  },
});
