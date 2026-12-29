/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RouteConfigOptionsBody } from '@kbn/core-http-server';
import type { StreamsUnit } from '@kbn/streams-schema';
import {
  DISCARD_DESTINATION_ID,
  MAX_STREAMS_UNIT_DESTINATIONS,
  getDiscardState,
  streamsUnitIdentifierSchema,
  withDiscardDestination,
} from '@kbn/streams-schema';
import { z, lazySchema } from '@kbn/zod/v4';
import { STREAMS_V2_API_PRIVILEGES } from '../../../../common/constants';
import { StreamsUnitService } from '../../../lib/saved_objects/streams_unit_service';
import { StatusError } from '../../../lib/streams/errors/status_error';
import type { RemoteDestinationUnverified } from '../../../lib/unit_config/types';
import { createServerRoute } from '../../create_server_route';
import {
  assertCanCreateDestinationApiKey,
  createDestinationApiKey,
} from '../../internal/streams/destinations/destination_api_key';
import { getRequestAbortSignal } from '../../utils/get_request_abort_signal';
import { assertStreamsCanvasEnabled } from './assert_streams_canvas_enabled';
import { indexMetadataRoute } from './index_metadata';
import { assertUnitPutEnvelope, parseUnitPutBody } from './parse_unit_put_body';
import { unitPreviewRoutes } from './preview_route';
import { unitHealthRoutes } from './health_route';
import { resolveUnitIndicesRoute } from './resolve_indices';
import { unitStatsRoutes } from './stats_route';

const UNIT_PUT_MAX_BYTES = 1_048_576;

const unitBodyOptions = {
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
} satisfies RouteConfigOptionsBody;

const unitBodyParamsSchema = lazySchema(() =>
  z.object({
    path: z.object({
      id: streamsUnitIdentifierSchema.describe('The unit id.'),
    }),
    // parse:false yields a Buffer. The check always succeeds so the route
    // framework does not schema-validate the unit; the config distributor does.
    // The generic keeps repository-client PUTs typed as StreamsUnit.UpsertRequest.
    body: z.custom<StreamsUnit.UpsertRequest | Buffer>(() => true),
  })
);

const unitPathSchema = lazySchema(() =>
  z.object({
    path: z.object({
      id: streamsUnitIdentifierSchema.describe('The unit id.'),
    }),
  })
);

/**
 * The submitted unit with the built-in Discard destination. A unit that sends records to it without
 * declaring it is left for the distributor to refuse: declaring it here would drop those records.
 */
const toUnitWithDiscard = (unit: StreamsUnit.Configuration): StreamsUnit.Configuration => {
  const state = getDiscardState(unit);
  if (state === 'conflict') {
    throw new StatusError(
      `Invalid Streams unit: the ID [${DISCARD_DESTINATION_ID}] is reserved for the built-in Discard destination. Use another ID for your component. To declare the built-in destination, add it once to destinations with type nop, no config and supported_telemetry [logs, metrics, traces, docs, profiles].`,
      400
    );
  }
  if (state === 'full') {
    throw new StatusError(
      `Invalid Streams unit: a unit can have at most ${MAX_STREAMS_UNIT_DESTINATIONS} destinations, including the built-in Discard destination [${DISCARD_DESTINATION_ID}]. Remove a destination to make room for it.`,
      400
    );
  }
  return withDiscardDestination(unit);
};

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
    const { unitSoClient, uiSettingsClient } = await getScopedClients({
      request,
    });

    await assertStreamsCanvasEnabled(uiSettingsClient);

    const streamsUnitService = new StreamsUnitService({
      soClient: unitSoClient,
      logger,
    });

    const { unit, ui_metadata: uiMetadata } = await streamsUnitService.getUnit(params.path.id);

    return { unit: withDiscardDestination(unit), ui_metadata: uiMetadata };
  },
});

export const putStreamsUnitRoute = createServerRoute({
  endpoint: 'PUT /internal/streams/unit/{id}',
  options: {
    access: 'internal',
    body: unitBodyOptions,
  },
  security: {
    authz: {
      requiredPrivileges: [STREAMS_V2_API_PRIVILEGES.manage],
    },
  },
  params: unitBodyParamsSchema,
  handler: async ({
    params,
    request,
    getScopedClients,
    logger,
    unitConfigHooks,
  }): Promise<{
    acknowledged: true;
    compiled_config?: string;
    api_keys_may_remain?: true;
    ui_metadata_not_persisted?: true;
    remote_destinations_unverified?: RemoteDestinationUnverified[];
  }> => {
    const clients = await getScopedClients({ request });
    const {
      unitSoClient,
      uiSettingsClient,
      encryptedSavedObjectsClient,
      canEncrypt,
      invalidateApiKeysAsInternalUser,
    } = clients;

    await assertStreamsCanvasEnabled(uiSettingsClient);

    const parsed = parseUnitPutBody({
      body: params.body,
      contentType: request.headers['content-type'],
    });

    const { ui_metadata: uiMetadata, secrets } = assertUnitPutEnvelope(parsed);
    const unit = toUnitWithDiscard(parsed.unit);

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
      mintDestinationApiKey: (mintParams) =>
        createDestinationApiKey({ clients, logger, ...mintParams }),
    });

    const {
      compiled_config: compiledConfig,
      api_keys_may_remain: apiKeysMayRemain,
      ui_metadata_not_persisted: uiMetadataNotPersisted,
      remote_destinations_unverified: remoteDestinationsUnverified,
    } = await streamsUnitService.upsertUnit({
      unitId: params.path.id,
      unit,
      ui_metadata: uiMetadata,
      secrets,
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
});

export const validateStreamsUnitRoute = createServerRoute({
  endpoint: 'POST /internal/streams/unit/{id}/_validate',
  options: {
    access: 'internal',
    summary: 'Validate a Streams unit',
    description:
      'Runs the checks and the config-distributor validation of PUT /internal/streams/unit/{id} on the same body, without storing or publishing anything.',
    body: unitBodyOptions,
  },
  security: {
    authz: {
      requiredPrivileges: [STREAMS_V2_API_PRIVILEGES.manage],
    },
  },
  params: unitBodyParamsSchema,
  handler: async ({
    params,
    request,
    getScopedClients,
    logger,
    unitConfigHooks,
  }): Promise<StreamsUnit.ValidateResponse> => {
    const {
      unitSoClient,
      uiSettingsClient,
      encryptedSavedObjectsClient,
      canEncrypt,
      scopedClusterClient,
      isSecurityEnabled,
    } = await getScopedClients({ request });

    await assertStreamsCanvasEnabled(uiSettingsClient);

    const parsed = parseUnitPutBody({
      body: params.body,
      contentType: request.headers['content-type'],
    });

    // ui_metadata is checked as in the PUT, then ignored.
    const { secrets } = assertUnitPutEnvelope(parsed);
    const unit = toUnitWithDiscard(parsed.unit);

    // No publish, revoke or mint hooks: the dry run must not reach them. It only checks that the
    // user may create the destination keys the save would mint.
    const streamsUnitService = new StreamsUnitService({
      soClient: unitSoClient,
      logger,
      validateUnit: unitConfigHooks.validate,
      prepareCredentials: unitConfigHooks.prepareCredentials,
      encryptedSavedObjectsClient,
      canEncrypt,
      probeRemoteDestination: unitConfigHooks.probeRemoteDestination,
      assertCanMintDestinationApiKeys: async (keys) => {
        for (const { patterns } of keys) {
          await assertCanCreateDestinationApiKey({
            scopedClusterClient,
            isSecurityEnabled,
            patterns,
          });
        }
      },
    });

    return await streamsUnitService.validateUpsert({
      unitId: params.path.id,
      unit,
      secrets,
      signal: getRequestAbortSignal(request),
    });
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

    return {
      acknowledged: true,
      ...(apiKeysMayRemain ? { api_keys_may_remain: true } : {}),
    };
  },
});

export const unitRoutes = {
  ...getStreamsUnitRoute,
  ...putStreamsUnitRoute,
  ...validateStreamsUnitRoute,
  ...resetStreamsUnitRoute,
  ...resolveUnitIndicesRoute,
  ...indexMetadataRoute,
  ...unitStatsRoutes,
  ...unitPreviewRoutes,
  ...unitHealthRoutes,
};
