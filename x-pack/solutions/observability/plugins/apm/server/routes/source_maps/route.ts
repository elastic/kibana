/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import Boom from '@hapi/boom';
import {
  routeDefinitions,
  sourceMapSchema,
  type ListSourceMapArtifactsResponse,
} from '@kbn/apm-api-shared';
import type { SavedObjectsClientContract } from '@kbn/core/server';
import { ALL_SPACES_ID } from '@kbn/core-spaces-common';
import type { Artifact } from '@kbn/fleet-plugin/server';
import { z, lazySchema } from '@kbn/zod/v4';
import type { ApmFeatureFlags } from '../../../common/apm_feature_flags';
import { getInternalSavedObjectsClient } from '../../lib/helpers/get_internal_saved_objects_client';
import { createApmServerRoute } from '../apm_routes/create_apm_server_route';
import {
  createFleetSourceMapArtifact,
  deleteFleetSourcemapArtifact,
  deleteReplacedSourceMapArtifact,
  deleteUnreferencedSourceMapArtifact,
  getCleanedBundleFilePath,
  getSourceMapArtifactSpaceId,
  listSourceMapArtifacts,
  updateSourceMapsOnFleetPolicies,
} from '../fleet/source_maps';
import { createApmSourceMap, getExistingApmSourceMap } from './create_apm_source_map';
import { deleteApmSourceMap } from './delete_apm_sourcemap';
import { throwMappedSourceMapRouteError } from './map_source_map_route_error';
import {
  canDeleteSourceMap,
  canListAllSpacesSourceMaps,
  canReplaceSourceMap,
} from './source_map_privileges';
import { runFleetSourcemapArtifactsMigration } from './schedule_source_map_migration';

function throwNotImplementedIfSourceMapNotAvailable(featureFlags: ApmFeatureFlags): void {
  if (!featureFlags.sourcemapApiAvailable) {
    throw Boom.notImplemented();
  }
}

const listSourceMapRoute = createApmServerRoute({
  endpoint: routeDefinitions.sourceMaps.list.endpoint,
  options: { spaceIsolated: false },
  params: routeDefinitions.sourceMaps.list.params,
  security: { authz: { requiredPrivileges: ['apm'] } },
  async handler({
    params,
    plugins,
    request,
    featureFlags,
  }): Promise<ListSourceMapArtifactsResponse | undefined> {
    throwNotImplementedIfSourceMapNotAvailable(featureFlags);

    const { page, perPage } = params.query;

    try {
      const fleetPluginStart = await plugins.fleet?.start();
      if (fleetPluginStart) {
        const { artifacts, total } = await listSourceMapArtifacts({
          fleetPluginStart,
          spaceId: request.spaceId,
          includeAllSpacesSourceMaps: await canListAllSpacesSourceMaps({
            authz: (await plugins.security?.start())?.authz,
            request,
          }),
          page,
          perPage,
        });

        return { artifacts, total };
      }
    } catch (e) {
      throwMappedSourceMapRouteError(
        e,
        'Something went wrong while fetching artifacts source maps'
      );
    }
  },
});

const MAX_LENGTH_1024 = 1024;
// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export const uploadSourceMapParams = lazySchema(() =>
  z.object({
    body: z.object({
      service_name: z.string().max(MAX_LENGTH_1024),
      service_version: z.string().max(MAX_LENGTH_1024),
      bundle_filepath: z.string().max(MAX_LENGTH_1024),
      sourcemap: z
        .union([z.string(), z.instanceof(Buffer).transform((buf): string => buf.toString('utf-8'))])
        .pipe(
          z.string().transform((value, ctx): unknown => {
            try {
              return JSON.parse(value);
            } catch (err) {
              ctx.addIssue({ code: 'custom', message: err.message });
              return z.NEVER;
            }
          })
        )
        .pipe(sourceMapSchema),
    }),
  })
);
// Can not migrate to apm-api-shared, it depends on Fleet
const uploadSourceMapRoute = createApmServerRoute({
  endpoint: 'POST /api/apm/sourcemaps 2023-10-31',
  params: uploadSourceMapParams,
  options: {
    spaceIsolated: false,
    body: { accepts: ['multipart/form-data'] },
  },
  security: {
    authz: {
      requiredPrivileges: ['apm', 'apm_write'],
    },
  },
  handler: async ({
    params,
    plugins,
    core,
    logger,
    request,
    featureFlags,
  }): Promise<Artifact | undefined> => {
    throwNotImplementedIfSourceMapNotAvailable(featureFlags);

    const {
      service_name: serviceName,
      service_version: serviceVersion,
      bundle_filepath: bundleFilepath,
      sourcemap: sourceMapContent,
    } = params.body;
    const cleanedBundleFilepath = getCleanedBundleFilePath(bundleFilepath);
    const fleetPluginStart = await plugins.fleet?.start();
    const coreStart = await core.start();
    const internalESClient = coreStart.elasticsearch.client.asInternalUser;
    const savedObjectsClient = await getInternalSavedObjectsClient(coreStart);
    try {
      if (fleetPluginStart) {
        const { spaceId } = request;
        const sourceMapIdParams = {
          bundleFilepath: cleanedBundleFilepath,
          serviceName,
          serviceVersion,
        };
        const existing = await getExistingApmSourceMap({ internalESClient, ...sourceMapIdParams });
        // the index holds one document per id, so a document of another tuple with the same id cannot be replaced
        if (existing.exists && existing.fleetId === undefined) {
          throw Boom.conflict(
            'A source map for a different service name, service version or bundle filepath is stored under the same id. Delete that source map before uploading this one.'
          );
        }
        const existingFleetId = existing.exists ? existing.fleetId : undefined;
        const existingSpaceId = existingFleetId
          ? await getSourceMapArtifactSpaceId({ id: existingFleetId, fleetPluginStart })
          : undefined;
        const canReplace = await canReplaceSourceMap({
          authz: (await plugins.security?.start())?.authz,
          request,
          sourceMapSpaceId: existingSpaceId,
        });
        if (!canReplace) {
          throw Boom.conflict(
            existingSpaceId === ALL_SPACES_ID
              ? 'A source map for this service name, service version and bundle filepath was uploaded before source maps were scoped to a space. Delete or upload it with a user who can upload source maps in all spaces.'
              : 'A source map for this service name, service version and bundle filepath exists in another space. Delete it in that space, or upload with a user who can upload source maps in that space.'
          );
        }

        // create source map as fleet artifact
        const artifact = await createFleetSourceMapArtifact({
          fleetPluginStart,
          spaceId,
          apmArtifactBody: {
            serviceName,
            serviceVersion,
            bundleFilepath: cleanedBundleFilepath,
            sourceMap: sourceMapContent,
          },
        });

        // sync source map to APM managed index, unless a concurrent upload changed it since it was read
        await createApmSourceMap({
          internalESClient,
          logger,
          fleetId: artifact.id,
          created: artifact.created,
          sourceMapContent,
          ...sourceMapIdParams,
          existing,
        }).catch(async (error: unknown): Promise<never> => {
          // the cleanup must not hide the error of the upload: when the index cannot be read the artifact is kept
          const current = await getExistingApmSourceMap({
            internalESClient,
            ...sourceMapIdParams,
          }).catch((readError: unknown): undefined => {
            logger.warn(
              `Could not check whether the index references the source map artifact ${artifact.id} after a failed upload, so it is kept: ${readError}`
            );
            return undefined;
          });
          if (current) {
            await deleteUnreferencedSourceMapArtifact({
              artifactId: artifact.id,
              referencedArtifactId: current.exists ? current.fleetId : undefined,
              fleetPluginStart,
              logger,
            });
          }
          throw error;
        });

        // the replaced artifact is no longer referenced by the index, so remove it before it is applied next to the new one
        await deleteReplacedSourceMapArtifact({
          existingFleetId,
          existingSpaceId,
          newFleetId: artifact.id,
          fleetPluginStart,
          logger,
        });

        // sync source map to fleet policy
        await updateSourceMapsOnFleetPolicies({
          coreStart,
          fleetPluginStart,
          savedObjectsClient: savedObjectsClient as unknown as SavedObjectsClientContract,
          internalESClient,
        });

        return artifact;
      }
    } catch (e) {
      // Fleet policy/artifact failures are often FleetError (not Boom). Map those
      // to the correct <500 status so register_apm_server_routes does not log them
      // as unexpected ERROR-level 500s.
      throwMappedSourceMapRouteError(e, 'Something went wrong while creating a new source map');
    }
  },
});

const deleteSourceMapRoute = createApmServerRoute({
  endpoint: routeDefinitions.sourceMaps.delete.endpoint,
  options: { spaceIsolated: false },
  params: routeDefinitions.sourceMaps.delete.params,
  security: {
    authz: {
      requiredPrivileges: ['apm', 'apm_write'],
    },
  },
  handler: async ({ params, plugins, core, request, featureFlags }): Promise<void> => {
    throwNotImplementedIfSourceMapNotAvailable(featureFlags);

    const fleetPluginStart = await plugins.fleet?.start();
    const { id } = params.path;
    const coreStart = await core.start();
    const internalESClient = coreStart.elasticsearch.client.asInternalUser;
    const savedObjectsClient = await getInternalSavedObjectsClient(coreStart);
    try {
      if (fleetPluginStart) {
        const canDelete = await canDeleteSourceMap({
          authz: (await plugins.security?.start())?.authz,
          request,
          sourceMapSpaceId: await getSourceMapArtifactSpaceId({ id, fleetPluginStart }),
        });
        if (!canDelete) {
          throw Boom.notFound('Source map not found');
        }
        await deleteFleetSourcemapArtifact({ id, fleetPluginStart });
        await deleteApmSourceMap({ internalESClient, fleetId: id });
        await updateSourceMapsOnFleetPolicies({
          coreStart,
          fleetPluginStart,
          savedObjectsClient: savedObjectsClient as unknown as SavedObjectsClientContract,
          internalESClient,
        });
      }
    } catch (e) {
      throwMappedSourceMapRouteError(
        e,
        `Something went wrong while deleting source map. id: ${id}`
      );
    }
  },
});

const migrateFleetArtifactsSourceMapRoute = createApmServerRoute({
  endpoint: routeDefinitions.sourceMaps.migrateFleetArtifacts.endpoint,
  security: {
    authz: {
      requiredPrivileges: ['apm', 'apm_write'],
    },
  },
  handler: async ({ plugins, core, logger, featureFlags }): Promise<void> => {
    throwNotImplementedIfSourceMapNotAvailable(featureFlags);

    const fleet = await plugins.fleet?.start();
    const coreStart = await core.start();
    const internalESClient = coreStart.elasticsearch.client.asInternalUser;

    if (fleet) {
      return runFleetSourcemapArtifactsMigration({
        fleet,
        internalESClient,
        logger,
      });
    }
  },
});

export const sourceMapsRouteRepository = {
  ...listSourceMapRoute,
  ...uploadSourceMapRoute,
  ...deleteSourceMapRoute,
  ...migrateFleetArtifactsSourceMapRoute,
};
