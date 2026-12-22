/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import path from 'node:path';
import type { z } from '@kbn/zod/v4';
import type { IKibanaResponse, KibanaRequest, KibanaResponseFactory } from '@kbn/core-http-server';
import { buildStrictRouteValidationWithZod } from '../utils/build_strict_route_validation';
import { DEFAULT_ENTITY_STORE_PERMISSIONS } from '../../constants';
import type { EntityStorePluginRouter, EntityStoreRequestHandlerContext } from '../../../types';
import { wrapMiddlewares } from '../../middleware';
import { BodySchema } from './validator';
import { API_VERSIONS, ENTITY_STORE_ROUTES } from '../../../../common';
import { FALLBACK_DATA_VIEW_INDEX_PATTERNS } from '../../../domain/logs_extraction/logs_extraction_client';
import { enforceEntityStorePrivileges } from '../utils/check_entity_store_privileges';

type InstallRequestBody = z.infer<typeof BodySchema>;

export async function handleInstall(
  ctx: EntityStoreRequestHandlerContext,
  req: KibanaRequest<unknown, unknown, InstallRequestBody>,
  res: KibanaResponseFactory
): Promise<IKibanaResponse> {
  const entityStoreCtx = await ctx.entityStore;
  const {
    logger,
    assetManagerClient: assetManager,
    entityMaintainersClient,
    logsExtractionClient,
  } = entityStoreCtx;
  const { entityTypes, logExtraction, historySnapshot, excludedUserNames } = req.body;
  logger.debug('Install api called');

  // Read the data view once, check the caller against that exact list and save that same list.
  // When it cannot be read (it does not exist yet), the fallback list is checked and saved, so a
  // data view created later changes nothing until someone sends `refreshDataViewSources`.
  const dataViewIndexPatterns = (await logsExtractionClient.readDataViewIndexPatterns()) ?? [
    ...FALLBACK_DATA_VIEW_INDEX_PATTERNS,
  ];

  const forbidden = await enforceEntityStorePrivileges(
    assetManager,
    req,
    res,
    logExtraction?.additionalIndexPatterns ?? undefined,
    dataViewIndexPatterns
  );
  if (forbidden) return forbidden;
  const { engines } = await assetManager.getStatus();
  const installedTypes = new Set(engines.map((e) => e.type));
  const toInstall = entityTypes.filter((type) => !installedTypes.has(type));

  if (!toInstall.length) {
    return res.ok({ body: { ok: true } });
  }

  await assetManager.init(
    req,
    toInstall,
    logExtraction,
    historySnapshot,
    excludedUserNames,
    dataViewIndexPatterns
  );
  await entityMaintainersClient.init(req);

  return res.created({ body: { ok: true } });
}

export function registerInstall(router: EntityStorePluginRouter) {
  router.versioned
    .post({
      path: ENTITY_STORE_ROUTES.public.INSTALL,
      access: 'public',
      summary: 'Install the Entity Store',
      description:
        'Install the Entity Store and create engines for the specified entity types. ' +
        '`logExtraction` sets overrides that apply to all entity types, on top of built-in defaults per entity type. ' +
        'The default `frequency` is 1m for `host` and `user`, 10m for `service` and 30m for `generic`. ' +
        'Supply it once at install to customize settings; omit it (or send an empty object) to use defaults on first install or preserve the existing configuration on re-install. ' +
        'Omitting a field leaves it unchanged. ' +
        'Sending `null` for a field clears that override and reverts to the entity type default. ' +
        'To change settings after install, use the update endpoint.',
      options: {
        tags: ['oas-tag:Security entity store'],
      },
      security: {
        authz: DEFAULT_ENTITY_STORE_PERMISSIONS,
      },
      enableQueryVersion: true,
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        validate: {
          request: {
            body: buildStrictRouteValidationWithZod(BodySchema),
          },
        },
        options: {
          oasOperationObject: () => path.join(__dirname, '../examples/entity_store_install.yaml'),
        },
      },
      wrapMiddlewares(handleInstall)
    );
}
