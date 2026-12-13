/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, z } from '@kbn/zod/v4';
import type { JsErrorDetails } from '../../../common/types/errors';
import {
  APPLICATION_TAB_ROUTE_OPTIONS,
  APPLICATION_TAB_ROUTE_SECURITY,
  documentFilteredApplicationTabRouteParams,
  toApplicationSearch,
} from '../application_tab_route';
import { createDigitalExperienceServerRoute } from '../create_digital_experience_server_route';
import { getErrorDetails } from './get_error_details';

export const APPLICATION_ERROR_DETAILS_ENDPOINT =
  'GET /internal/digital_experience/applications/{serviceName}/errors/{fingerprint}';

export const errorDetailsRouteRepository = createDigitalExperienceServerRoute({
  endpoint: APPLICATION_ERROR_DETAILS_ENDPOINT,
  options: APPLICATION_TAB_ROUTE_OPTIONS,
  security: APPLICATION_TAB_ROUTE_SECURITY,
  params: lazySchema(() =>
    documentFilteredApplicationTabRouteParams.extend({
      path: documentFilteredApplicationTabRouteParams.shape.path.extend({
        fingerprint: z
          .string()
          .max(64)
          .regex(/^[0-9a-f]{64}$/i),
      }),
    })
  ),
  handler: async (resources): Promise<JsErrorDetails> =>
    getErrorDetails(await toApplicationSearch(resources), resources.params.path.fingerprint),
});
