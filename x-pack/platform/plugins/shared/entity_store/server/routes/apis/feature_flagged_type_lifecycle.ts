/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import type { IKibanaResponse, KibanaRequest, KibanaResponseFactory } from '@kbn/core-http-server';
import { buildStrictRouteValidationWithZod } from './utils/build_strict_route_validation';
import { API_VERSIONS, ENTITY_STORE_ROUTES } from '../../../common';
import { DEFAULT_ENTITY_STORE_PERMISSIONS } from '../constants';
import type { EntityStorePluginRouter, EntityStoreRequestHandlerContext } from '../../types';
import { wrapMiddlewares } from '../middleware';
import { entityTypeEnabledMiddleware } from '../middleware/entity_type_enabled';
import { FEATURE_FLAGGED_ENTITY_TYPES } from '../../../common/domain/definitions/entity_schema';
import { enforceEntityStorePrivileges } from './utils/check_entity_store_privileges';
import { EntityTypeNotEnabledError } from '../../domain/errors';

const ParamsSchema = lazySchema(() =>
  z.object({ entityType: z.enum(FEATURE_FLAGGED_ENTITY_TYPES) })
);
type Params = z.infer<typeof ParamsSchema>;

export async function handleInstallFeatureFlaggedType(
  ctx: EntityStoreRequestHandlerContext,
  req: KibanaRequest<Params>,
  res: KibanaResponseFactory
): Promise<IKibanaResponse> {
  const {
    logger,
    assetManagerClient: assetManager,
    entityMaintainersClient,
  } = await ctx.entityStore;
  const { entityType } = req.params;
  logger.debug(`Internal install API invoked for ${entityType}`);

  const forbidden = await enforceEntityStorePrivileges(assetManager, req, res);
  if (forbidden) return forbidden;

  const { engines } = await assetManager.getStatus();
  if (engines.some(({ type }) => type === entityType)) {
    return res.ok({ body: { ok: true } });
  }

  try {
    await assetManager.init(req, [entityType]);
  } catch (error) {
    // The middleware already checked the flag; this covers it turning off mid-request.
    if (error instanceof EntityTypeNotEnabledError) {
      return res.notFound({ body: { message: error.message } });
    }
    throw error;
  }
  await entityMaintainersClient.init(req);

  return res.created({ body: { ok: true } });
}

export async function handleUninstallFeatureFlaggedType(
  ctx: EntityStoreRequestHandlerContext,
  req: KibanaRequest<Params>,
  res: KibanaResponseFactory
): Promise<IKibanaResponse> {
  const { logger, assetManagerClient: assetManager } = await ctx.entityStore;
  const { entityType } = req.params;
  logger.debug(`Internal uninstall API invoked for ${entityType}`);

  // `uninstall` cleans up the namespace itself when this was the last engine.
  await assetManager.uninstall(entityType);

  return res.ok({ body: { ok: true } });
}

const register = (
  router: EntityStorePluginRouter,
  {
    path,
    summary,
    description,
    handler,
  }: {
    path: string;
    summary: string;
    description: string;
    handler: (
      ctx: EntityStoreRequestHandlerContext,
      req: KibanaRequest<Params>,
      res: KibanaResponseFactory
    ) => Promise<IKibanaResponse>;
  }
) => {
  router.versioned
    .post({
      path,
      access: 'internal',
      summary,
      description,
      security: {
        authz: DEFAULT_ENTITY_STORE_PERMISSIONS,
      },
      enableQueryVersion: true,
    })
    .addVersion(
      {
        version: API_VERSIONS.internal.v2,
        validate: {
          request: {
            params: buildStrictRouteValidationWithZod(ParamsSchema),
          },
        },
      },
      wrapMiddlewares(handler, [entityTypeEnabledMiddleware])
    );
};

/** Internal install and uninstall for entity types that are behind a feature flag. */
export function registerFeatureFlaggedTypeLifecycle(router: EntityStorePluginRouter) {
  register(router, {
    path: ENTITY_STORE_ROUTES.internal.FEATURE_FLAGGED_TYPE_INSTALL,
    summary: 'Install a feature-flagged Entity Store entity type',
    description:
      'Install the engine of an entity type that is behind a feature flag, with default settings. ' +
      'Installs the shared Entity Store assets too when the store is not installed yet. ' +
      'Returns 404 while the type is not enabled in this deployment.',
    handler: handleInstallFeatureFlaggedType,
  });
  register(router, {
    path: ENTITY_STORE_ROUTES.internal.FEATURE_FLAGGED_TYPE_UNINSTALL,
    summary: 'Uninstall a feature-flagged Entity Store entity type',
    description:
      'Uninstall the engine of an entity type that is behind a feature flag. Its entities stay in ' +
      'the latest index until the store is uninstalled. Returns 404 while the type is not enabled.',
    handler: handleUninstallFeatureFlaggedType,
  });
}
