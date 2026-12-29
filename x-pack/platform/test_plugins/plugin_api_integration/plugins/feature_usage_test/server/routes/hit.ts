/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IRouter, StartServicesAccessor } from '@kbn/core/server';
import { boundedString, lazySchema, z } from '@kbn/zod';
import type { FeatureUsageTestStartDependencies, FeatureUsageTestPluginStart } from '../plugin';

const numberSchema = lazySchema(() =>
  z
    .union([
      z.number(),
      boundedString
        .warn({ maxLength: 256, label: 'feature_usage_test.hit.usedAt' })
        .regex(/^\s*[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?\s*$/i)
        .transform(Number),
    ])
    .pipe(z.number().min(Number.MIN_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER))
);

export function registerFeatureHitRoute(
  router: IRouter,
  getStartServices: StartServicesAccessor<
    FeatureUsageTestStartDependencies,
    FeatureUsageTestPluginStart
  >
) {
  router.get(
    {
      path: '/api/feature_usage_test/hit',
      security: {
        authz: {
          enabled: false,
          reason: 'This route is opted out from authorization',
        },
      },
      validate: {
        query: z.strictObject({
          featureName: boundedString.warn({
            maxLength: 1024,
            label: 'feature_usage_test.hit.featureName',
          }),
          usedAt: numberSchema.optional(),
        }),
      },
    },
    async (context, request, response) => {
      const [, { licensing }] = await getStartServices();
      try {
        const { featureName, usedAt } = request.query;
        licensing.featureUsage.notifyUsage(featureName, usedAt);
        return response.ok();
      } catch (e) {
        return response.badRequest();
      }
    }
  );
}
