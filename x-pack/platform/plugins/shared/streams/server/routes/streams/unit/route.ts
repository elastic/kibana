/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StreamsUnit } from '@kbn/streams-schema';
import { streamsUnitIdentifierSchema } from '@kbn/streams-schema';
import { z, lazySchema } from '@kbn/zod/v4';
import { STREAMS_V2_API_PRIVILEGES } from '../../../../common/constants';
import { StreamsUnitService } from '../../../lib/saved_objects/streams_unit_service';
import { isApiKeyOfRemovedComponent } from '../../../lib/unit_config/unit_api_keys';
import type { RemoteDestinationUnverified } from '../../../lib/unit_config/types';
import { createServerRoute } from '../../create_server_route';
import { assertStreamsCanvasEnabled } from './assert_streams_canvas_enabled';
import { indexMetadataRoute } from './index_metadata';
import {
  assertUnitPutEnvelope,
  draftApiKeyIdsSchema,
  parseUnitPutBody,
} from './parse_unit_put_body';
import { resolveUnitIndicesRoute } from './resolve_indices';
import { unitStatsRoutes } from './stats_route';

const UNIT_PUT_MAX_BYTES = 1_048_576;

const unitPathSchema = lazySchema(() =>
  z.object({
    path: z.object({
      id: streamsUnitIdentifierSchema.describe('The unit id.'),
    }),
  })
);

export const getStreamsUnitRoute = createServerRoute({
  endpoint: 'GET /internal/streams/unit/{id}',
  options: {
    access: 'internal',
  },
  security: {
    authz: {
      requiredPrivileges: [STREAMS_V2_API_PRIVILEGES.read],
    },
  },
  params: unitPathSchema,
  handler: async ({
    params,
    request,
    getScopedClients,
    logger,
  }): Promise<StreamsUnit.GetResponse> => {
    const { unitSoClient, uiSettingsClient } = await getScopedClients({ request });

    await assertStreamsCanvasEnabled(uiSettingsClient);

    const streamsUnitService = new StreamsUnitService({
      soClient: unitSoClient,
      logger,
    });

    return await streamsUnitService.getUnit(params.path.id);
  },
});

const unitPutParams = lazySchema(() =>
  z.object({
    path: z.object({
      id: streamsUnitIdentifierSchema.describe('The unit id.'),
    }),
    // parse:false yields a Buffer. The check always succeeds so the route
    // framework does not schema-validate the unit; the config distributor does.
    // The generic keeps repository-client PUTs typed as StreamsUnit.UpsertRequest.
    body: z.custom<(StreamsUnit.UpsertRequest & { draft_api_key_ids?: string[] }) | Buffer>(
      () => true
    ),
  })
);

export interface UnitPutResponse {
  acknowledged: true;
  compiled_config?: string;
  api_keys_may_remain?: true;
  ui_metadata_not_persisted?: true;
  remote_destinations_unverified?: RemoteDestinationUnverified[];
}

const unitPutRouteConfig = {
  options: {
    access: 'internal',
    body: {
      accepts: [
        'application/json',
        'application/*+json',
        'application/yaml',
        'application/x-yaml',
        'text/yaml',
        'text/x-yaml',
        'text/*',
        'application/octet-stream',
        'application/x-www-form-urlencoded',
      ],
      parse: false,
      output: 'data',
      maxBytes: UNIT_PUT_MAX_BYTES,
    },
  },
  security: {
    authz: {
      requiredPrivileges: [STREAMS_V2_API_PRIVILEGES.manage],
    },
  },
  params: unitPutParams,
  handler: async ({
    params,
    request,
    getScopedClients,
    logger,
    unitConfigHooks,
  }): Promise<UnitPutResponse> => {
    const {
      unitSoClient,
      uiSettingsClient,
      encryptedSavedObjectsClient,
      canEncrypt,
      invalidateApiKeysAsInternalUser,
    } = await getScopedClients({ request });

    await assertStreamsCanvasEnabled(uiSettingsClient);

    const parsed = parseUnitPutBody({
      body: params.body,
      contentType: request.headers['content-type'],
    });

    const {
      ui_metadata: uiMetadata,
      secrets,
      draft_api_key_ids: draftApiKeyIds,
    } = assertUnitPutEnvelope(parsed);

    const streamsUnitService = new StreamsUnitService({
      soClient: unitSoClient,
      logger,
      validateUnit: unitConfigHooks.validate,
      publishUnit: unitConfigHooks.publish,
      prepareCredentials: unitConfigHooks.prepareCredentials,
      encryptedSavedObjectsClient,
      canEncrypt,
      invalidateApiKeys: invalidateApiKeysAsInternalUser,
      probeRemoteDestination: unitConfigHooks.probeRemoteDestination,
    });

    let apiKeysMayRemain = false;
    const {
      compiled_config: compiledConfig,
      ui_metadata_not_persisted: uiMetadataNotPersisted,
      remote_destinations_unverified: remoteDestinationsUnverified,
    } = await streamsUnitService.upsertUnit({
      unitId: params.path.id,
      unit: parsed.unit,
      ui_metadata: uiMetadata,
      secrets,
      draftApiKeyIds,
      onPublished: async (previousUnit, writtenApiKeys) => {
        // A later concurrent save may already have promoted another editor's draft keys.
        const removedKeyIds = new Set(
          writtenApiKeys
            .filter(isApiKeyOfRemovedComponent(parsed.unit, { previousUnit }))
            .map(({ key_id: id }) => id)
        );
        if (removedKeyIds.size === 0) {
          return;
        }
        try {
          ({ apiKeysMayRemain } = await streamsUnitService.revokeApiKeys(
            params.path.id,
            ({ key_id: id }) => removedKeyIds.has(id)
          ));
        } catch (error) {
          // The unit is already published; report the leftover keys instead of failing the PUT.
          logger.error(`Failed to revoke API keys of removed Streams components: ${error}`);
          apiKeysMayRemain = true;
        }
      },
    });

    return {
      acknowledged: true,
      ...(compiledConfig !== undefined ? { compiled_config: compiledConfig } : {}),
      ...(apiKeysMayRemain ? { api_keys_may_remain: true } : {}),
      ...(uiMetadataNotPersisted ? { ui_metadata_not_persisted: true } : {}),
      ...(remoteDestinationsUnverified
        ? { remote_destinations_unverified: remoteDestinationsUnverified }
        : {}),
    };
  },
} satisfies Omit<
  Parameters<
    typeof createServerRoute<
      'PUT /internal/streams/unit/{id}',
      UnitPutResponse,
      typeof unitPutParams,
      'internal'
    >
  >[0],
  'endpoint'
>;

export const putStreamsUnitRoute = createServerRoute({
  endpoint: 'PUT /internal/streams/unit/{id}',
  ...unitPutRouteConfig,
});
// Older nodes ignore draft_api_key_ids on the regular PUT, leaving published keys leased.
const putDraftStreamsUnitRoute = createServerRoute({
  endpoint: 'PUT /internal/streams/unit/{id}/draft',
  ...unitPutRouteConfig,
});

const draftApiKeyIdsParams = lazySchema(() =>
  unitPathSchema.extend({
    body: z.object({ apiKeyIds: draftApiKeyIdsSchema }),
  })
);

const renewDraftApiKeysRoute = createServerRoute({
  endpoint: 'POST /internal/streams/unit/{id}/draft_api_keys/heartbeat',
  options: {
    access: 'internal',
  },
  security: {
    authz: {
      requiredPrivileges: [STREAMS_V2_API_PRIVILEGES.manage],
    },
  },
  params: draftApiKeyIdsParams,
  handler: async ({ params, request, getScopedClients, logger }) => {
    const { unitSoClient, uiSettingsClient } = await getScopedClients({
      request,
    });
    await assertStreamsCanvasEnabled(uiSettingsClient);

    const service = new StreamsUnitService({ soClient: unitSoClient, logger });
    return {
      renewed: await service.renewDraftApiKeys(params.path.id, params.body.apiKeyIds),
    };
  },
});

const releaseDraftApiKeysRoute = createServerRoute({
  endpoint: 'POST /internal/streams/unit/{id}/draft_api_keys/release',
  options: { access: 'internal' },
  security: {
    authz: { requiredPrivileges: [STREAMS_V2_API_PRIVILEGES.manage] },
  },
  params: draftApiKeyIdsParams,
  handler: async ({
    params,
    request,
    getScopedClients,
    logger,
  }): Promise<{ acknowledged: true }> => {
    const { unitSoClient, uiSettingsClient, invalidateApiKeysAsInternalUser } =
      await getScopedClients({ request });
    await assertStreamsCanvasEnabled(uiSettingsClient);

    const service = new StreamsUnitService({
      soClient: unitSoClient,
      logger,
      invalidateApiKeys: invalidateApiKeysAsInternalUser,
    });
    await service.releaseDraftApiKeys(params.path.id, params.body.apiKeyIds);
    return { acknowledged: true };
  },
});

export const resetStreamsUnitRoute = createServerRoute({
  endpoint: 'POST /internal/streams/unit/{id}/_reset',
  options: {
    access: 'internal',
    summary: 'Reset a Streams unit',
    description:
      'Deletes the stored unit configuration and UI metadata so the next GET is empty. Dev/WIP helper; does not notify config-distributor.',
  },
  security: {
    authz: {
      requiredPrivileges: [STREAMS_V2_API_PRIVILEGES.manage],
    },
  },
  params: unitPathSchema,
  handler: async ({
    params,
    request,
    getScopedClients,
    logger,
  }): Promise<{ acknowledged: true; api_keys_may_remain?: true }> => {
    const { unitSoClient, uiSettingsClient, invalidateApiKeysAsInternalUser } =
      await getScopedClients({ request });

    await assertStreamsCanvasEnabled(uiSettingsClient);

    const streamsUnitService = new StreamsUnitService({
      soClient: unitSoClient,
      logger,
      invalidateApiKeys: invalidateApiKeysAsInternalUser,
    });

    const { apiKeysMayRemain } = await streamsUnitService.revokeApiKeys(params.path.id, () => true);

    await streamsUnitService.resetUnit(params.path.id);

    return { acknowledged: true, ...(apiKeysMayRemain ? { api_keys_may_remain: true } : {}) };
  },
});

export const unitRoutes = {
  ...getStreamsUnitRoute,
  ...putStreamsUnitRoute,
  ...putDraftStreamsUnitRoute,
  ...renewDraftApiKeysRoute,
  ...releaseDraftApiKeysRoute,
  ...resetStreamsUnitRoute,
  ...resolveUnitIndicesRoute,
  ...indexMetadataRoute,
  ...unitStatsRoutes,
};
