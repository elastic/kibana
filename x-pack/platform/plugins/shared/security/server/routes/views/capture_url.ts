/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { urlString, z } from '@kbn/zod';

import type { RouteDefinitionParams } from '..';

/**
 * Defines routes required for the Capture URL view.
 */
export function defineCaptureURLRoutes({ httpResources }: RouteDefinitionParams) {
  httpResources.register(
    {
      path: '/internal/security/capture-url',
      validate: {
        query: z
          .object({ next: urlString.warn({ label: 'security.capture_url.next' }).optional() })
          .default({}),
      },
      options: { excludeFromOAS: true },
      security: {
        authz: {
          enabled: false,
          reason:
            'This route is opted out from authorization because it is used for anonymous access.',
        },
        authc: {
          enabled: false,
          reason:
            'This route is opted out from authentication because it is used for anonymous access.',
        },
      },
    },
    (context, request, response) => response.renderAnonymousCoreApp()
  );
}
