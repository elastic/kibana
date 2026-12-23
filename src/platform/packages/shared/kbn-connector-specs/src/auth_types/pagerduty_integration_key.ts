/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';
import type { AxiosInstance } from 'axios';
import type { AuthContext, AuthTypeSpec } from '../connector_spec';
import * as i18n from './translations';

const authSchema = lazySchema(() =>
  z
    .object({
      routingKey: z
        .string()
        .trim()
        .min(1, { message: i18n.PAGERDUTY_INTEGRATION_KEY_REQUIRED_MESSAGE })
        .max(256)
        .meta({ label: i18n.PAGERDUTY_INTEGRATION_KEY_LABEL, sensitive: true }),
    })
    .meta({ label: i18n.PAGERDUTY_INTEGRATION_KEY_LABEL })
);

type AuthSchemaType = z.infer<typeof authSchema>;

/** PagerDuty Events API v2 integration key, sent in the X-Routing-Key header. */
export const PagerdutyIntegrationKeyAuth: AuthTypeSpec<AuthSchemaType> = {
  id: 'pagerduty_integration_key',
  schema: authSchema,
  configure: async (
    _: AuthContext,
    axiosInstance: AxiosInstance,
    { routingKey }: AuthSchemaType
  ): Promise<AxiosInstance> => {
    axiosInstance.defaults.headers.common['X-Routing-Key'] = routingKey;
    return axiosInstance;
  },
};
