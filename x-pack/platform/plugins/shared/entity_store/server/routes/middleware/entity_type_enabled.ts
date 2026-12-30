/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { EntityType } from '../../../common/domain/definitions/entity_schema';
import { type Middleware } from '.';

const ParamsSchema = lazySchema(() => z.object({ entityType: EntityType }));

/**
 * Gates routes for one feature-flagged entity type, named by the `entityType` path parameter. With
 * the type's flag off the route is not served at all, so the type stays invisible in that
 * deployment.
 */
export const entityTypeEnabledMiddleware: Middleware = async (ctx, req, res) => {
  const params = ParamsSchema.safeParse(req.params);
  // Route validation rejects an unknown type first; this only narrows the type for the check.
  if (!params.success) return;

  const { entityType } = params.data;
  const enabled = await (await ctx.entityStore).isEntityTypeEnabled(entityType);
  if (!enabled) {
    return res.notFound({
      body: { message: `Entity type ${entityType} is not enabled` },
    });
  }
};
