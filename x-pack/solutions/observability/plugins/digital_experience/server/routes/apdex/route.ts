/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, z } from '@kbn/zod/v4';
import {
  MAX_APDEX_THRESHOLD_MS,
  MIN_APDEX_THRESHOLD_MS,
  type ApdexThreshold,
} from '../../../common/apdex';
import { DIGITAL_EXPERIENCE_API_PRIVILEGES } from '../../../common/feature';
import { getApdexThreshold, saveApdexThreshold } from '../../lib/apdex/apdex_thresholds';
import { APPLICATION_SERVICE_NAME_MAX_LENGTH } from '../../saved_objects';
import { createDigitalExperienceServerRoute } from '../create_digital_experience_server_route';

export const APDEX_THRESHOLD_GET_ENDPOINT =
  'GET /internal/digital_experience/applications/{serviceName}/apdex_threshold';
export const APDEX_THRESHOLD_SAVE_ENDPOINT =
  'PUT /internal/digital_experience/applications/{serviceName}/apdex_threshold';

const OPTIONS = { access: 'internal' } as const;

/** Reading the threshold needs the app's read privilege; changing it, its manage one. */
const READ_SECURITY = {
  authz: { requiredPrivileges: [DIGITAL_EXPERIENCE_API_PRIVILEGES.read] },
};
const WRITE_SECURITY = {
  authz: { requiredPrivileges: [DIGITAL_EXPERIENCE_API_PRIVILEGES.manage] },
};

const pathParams = () =>
  z.object({ serviceName: z.string().min(1).max(APPLICATION_SERVICE_NAME_MAX_LENGTH) });

const getRoute = createDigitalExperienceServerRoute({
  endpoint: APDEX_THRESHOLD_GET_ENDPOINT,
  options: OPTIONS,
  security: READ_SECURITY,
  params: lazySchema(() => z.object({ path: pathParams() })),
  handler: async ({ params, context, logger }): Promise<ApdexThreshold> => {
    const { savedObjects } = await context.core;
    return getApdexThreshold(savedObjects.client, params.path.serviceName, logger);
  },
});

const saveRoute = createDigitalExperienceServerRoute({
  endpoint: APDEX_THRESHOLD_SAVE_ENDPOINT,
  options: OPTIONS,
  security: WRITE_SECURITY,
  params: lazySchema(() =>
    z.object({
      path: pathParams(),
      // `null` removes the saved threshold, so the default applies again.
      body: z.object({
        thresholdMs: z
          .number()
          .int()
          .min(MIN_APDEX_THRESHOLD_MS)
          .max(MAX_APDEX_THRESHOLD_MS)
          .nullable(),
      }),
    })
  ),
  handler: async ({ params, context }): Promise<ApdexThreshold> => {
    const { savedObjects } = await context.core;
    const { path, body } = params;
    return saveApdexThreshold(savedObjects.client, path.serviceName, body.thresholdMs);
  },
});

export const apdexRouteRepository = {
  ...getRoute,
  ...saveRoute,
};
