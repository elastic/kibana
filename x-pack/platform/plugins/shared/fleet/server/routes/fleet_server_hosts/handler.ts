/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TypeOf } from '@kbn/config-schema';
import type {
  RequestHandler,
  RequestHandlerContext,
  SavedObjectsClientContract,
} from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { isEqual } from 'lodash';
import Boom from '@hapi/boom';

import { throwIfSslPathInvalid } from '../utils/ssl_utils';
import { sanitizeFleetServerHost } from '../utils/sanitize_settings_objects';
import {
  SERVERLESS_DEFAULT_FLEET_SERVER_HOST_ID,
  SERVERLESS_PRIVATE_FLEET_SERVER_HOST_ID,
} from '../../constants';

import { FleetServerHostUnauthorizedError } from '../../errors';
import { agentPolicyService, appContextService, fleetServerHostService } from '../../services';
import { isServerlessSelfManagedFleetServerEnabled } from '../../services/utils/serverless_self_managed_fleet_server';

import type {
  FleetRequestHandler,
  FleetServerHost,
  GetOneFleetServerHostRequestSchema,
  PostFleetServerHostRequestSchema,
  PutFleetServerHostRequestSchema,
} from '../../types';

function validateFleetServerHostSsl(fleetServerHost: Partial<FleetServerHost>) {
  throwIfSslPathInvalid([
    ...(fleetServerHost.ssl?.certificate_authorities ?? []),
    fleetServerHost.ssl?.certificate,
    fleetServerHost.ssl?.key,
    ...(fleetServerHost.ssl?.es_certificate_authorities ?? []),
    fleetServerHost.ssl?.es_certificate,
    fleetServerHost.ssl?.es_key,
    ...(fleetServerHost.ssl?.agent_certificate_authorities ?? []),
    fleetServerHost.ssl?.agent_certificate,
    fleetServerHost.ssl?.agent_key,
    fleetServerHost.secrets?.ssl?.key,
    fleetServerHost.secrets?.ssl?.es_key,
    fleetServerHost.secrets?.ssl?.agent_key,
  ]);
}

function ensureNoDuplicateSecrets(fleetServerHost: Partial<FleetServerHost>) {
  if (fleetServerHost.ssl?.key && fleetServerHost.secrets?.ssl?.key) {
    throw Boom.badRequest('Cannot specify both ssl.key and secrets.ssl.key');
  }
  if (fleetServerHost.ssl?.es_key && fleetServerHost.secrets?.ssl?.es_key) {
    throw Boom.badRequest('Cannot specify both ssl.es_key and secrets.ssl.es_key');
  }
  if (fleetServerHost.ssl?.agent_key && fleetServerHost.secrets?.ssl?.agent_key) {
    throw Boom.badRequest('Cannot specify both ssl.agent_key and secrets.ssl.agent_key');
  }
}

async function checkFleetServerHostsWriteAPIsAllowed(
  context: Pick<RequestHandlerContext, 'core'>,
  soClient: SavedObjectsClientContract,
  hostUrls: string[]
) {
  const cloudSetup = appContextService.getCloud();
  if (!cloudSetup?.isServerlessEnabled) {
    return;
  }

  // Self-managed Fleet Servers can use any host URL when the feature flag is enabled.
  if (await isServerlessSelfManagedFleetServerEnabled(context)) {
    return;
  }

  // Fleet Server hosts must have either the default or the private endpoint URL in serverless.
  const serverlessDefaultFleetServerHost = await fleetServerHostService.get(
    SERVERLESS_DEFAULT_FLEET_SERVER_HOST_ID
  );
  if (isEqual(hostUrls, serverlessDefaultFleetServerHost.host_urls)) {
    return;
  }

  try {
    const privateFleetServerHost = await fleetServerHostService.get(
      SERVERLESS_PRIVATE_FLEET_SERVER_HOST_ID
    );
    if (isEqual(hostUrls, privateFleetServerHost.host_urls)) {
      return;
    }
  } catch (e) {
    if (!SavedObjectsErrorHelpers.isNotFoundError(e)) {
      throw e;
    }
    appContextService
      .getLogger()
      .debug(`Could not fetch private Fleet Server host SO: ${e?.message ?? e}`);
  }

  throw new FleetServerHostUnauthorizedError(
    `Fleet server host must have default URL in serverless: ${serverlessDefaultFleetServerHost.host_urls}`
  );
}

export const postFleetServerHost: RequestHandler<
  undefined,
  undefined,
  TypeOf<typeof PostFleetServerHostRequestSchema.body>
> = async (context, request, response) => {
  const coreContext = await context.core;
  const soClient = coreContext.savedObjects.client;
  const esClient = coreContext.elasticsearch.client.asInternalUser;

  // In serverless, allow create fleet server host if host url is same as default.
  await checkFleetServerHostsWriteAPIsAllowed(context, soClient, request.body.host_urls);

  const { id, ...data } = request.body;
  validateFleetServerHostSsl(data);
  ensureNoDuplicateSecrets(data);

  const FleetServerHost = await fleetServerHostService.create(
    soClient,
    esClient,
    { ...data, is_preconfigured: false },
    { id, request }
  );
  await agentPolicyService.bumpAllAgentPoliciesForFleetServerHosts(esClient, FleetServerHost.id, {
    isDefault: FleetServerHost.is_default,
  });

  const body = {
    item: FleetServerHost,
  };

  return response.ok({ body });
};

export const getFleetServerHostHandler: RequestHandler<
  TypeOf<typeof GetOneFleetServerHostRequestSchema.params>
> = async (context, request, response) => {
  try {
    const item = await fleetServerHostService.get(request.params.itemId);
    const body = {
      item,
    };

    return response.ok({ body });
  } catch (error) {
    if (SavedObjectsErrorHelpers.isNotFoundError(error)) {
      return response.notFound({
        body: { message: `Fleet server ${request.params.itemId} not found` },
      });
    }

    throw error;
  }
};

export const deleteFleetServerHostHandler: RequestHandler<
  TypeOf<typeof GetOneFleetServerHostRequestSchema.params>
> = async (context, request, response) => {
  try {
    const coreContext = await context.core;
    const esClient = coreContext.elasticsearch.client.asInternalUser;

    await fleetServerHostService.delete(esClient, request.params.itemId, { request });
    const body = {
      id: request.params.itemId,
    };

    return response.ok({ body });
  } catch (error) {
    if (SavedObjectsErrorHelpers.isNotFoundError(error)) {
      return response.notFound({
        body: { message: `Fleet server ${request.params.itemId} not found` },
      });
    }

    throw error;
  }
};

export const putFleetServerHostHandler: RequestHandler<
  TypeOf<typeof PutFleetServerHostRequestSchema.params>,
  undefined,
  TypeOf<typeof PutFleetServerHostRequestSchema.body>
> = async (context, request, response) => {
  try {
    const coreContext = await context.core;
    const esClient = coreContext.elasticsearch.client.asInternalUser;
    const soClient = coreContext.savedObjects.client;

    // In serverless, allow update fleet server host if host url is same as default.
    if (request.body.host_urls) {
      await checkFleetServerHostsWriteAPIsAllowed(context, soClient, request.body.host_urls);
    }
    validateFleetServerHostSsl(request.body);
    ensureNoDuplicateSecrets(request.body);

    const item = await fleetServerHostService.update(
      soClient,
      esClient,
      request.params.itemId,
      request.body,
      { request }
    );
    const body = {
      item,
    };

    await agentPolicyService.bumpAllAgentPoliciesForFleetServerHosts(esClient, item.id, {
      isDefault: item.is_default,
    });

    return response.ok({ body });
  } catch (error) {
    if (SavedObjectsErrorHelpers.isNotFoundError(error)) {
      return response.notFound({
        body: { message: `Fleet server ${request.params.itemId} not found` },
      });
    }

    throw error;
  }
};

export const getAllFleetServerHostsHandler: FleetRequestHandler = async (
  context,
  request,
  response
) => {
  const fleetContext = await context.fleet;
  const res = await fleetServerHostService.list();
  const items = fleetContext.authz.fleet.readSettings
    ? res.items
    : res.items.map(sanitizeFleetServerHost);
  const body = {
    items,
    page: res.page,
    perPage: res.perPage,
    total: res.total,
  };

  return response.ok({ body });
};
