/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TypeOf } from '@kbn/config-schema';
import type { KibanaResponseFactory, SavedObjectsClientContract } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import type { Logger } from '@kbn/logging';
import {
  IacProvisionerRequestError,
  IacProvisionerUnavailableError,
} from '@kbn/cloud-iac-provisioner-plugin/server';

import { provisioningCallbackService } from '../../services/provisioning_callback';
import {
  buildIacProvisionerIntegrations,
  isBuildError,
} from '../../services/iac_provisioner_integrations';
import { appContextService } from '../../services/app_context';
import { isIacProvisionerEnabled } from '../../services/utils/iac_provisioner';
import { isAwsIdentityFederationEnabled } from '../../services/utils/aws_identity_federation';
import { getProvisioningCallbackAvailability } from '../../services/utils/provisioning_callback_availability';
import {
  reportIacProvisionerCallbackUnavailable,
  reportIacProvisionerRenderCompleted,
  reportIacProvisionerRenderRequested,
} from '../../services/telemetry/iac_provisioner_telemetry';
import { PackageNotFoundError } from '../../errors';
import { getErrorMessage } from '../../errors/utils';
import type { FleetRequestHandler } from '../../types';
import type { RenderIacTemplateRequestSchema } from '../../types/rest_spec/iac_provisioner';
import type {
  CreateProvisioningCallbackRequestSchema,
  DeleteProvisioningCallbackRequestSchema,
  GetProvisioningCallbackRequestSchema,
  ReceiveProvisioningCallbackRequestSchema,
} from '../../types/rest_spec/provisioning_callback';
import type { CloudConnectorCallback } from '../../../common/types/models/provisioning_callback';
import {
  CLOUD_CONNECTOR_SAVED_OBJECT_TYPE,
  PROVISIONING_CALLBACK_TOKEN_HEADER,
} from '../../../common/constants';
import type { IacProvisionerRenderFlow } from '../../../common/telemetry/iac_provisioner_events';

export const renderIacTemplateHandler: FleetRequestHandler<
  undefined,
  undefined,
  TypeOf<typeof RenderIacTemplateRequestSchema.body>
> = async (context, request, response) => {
  const fleetContext = await context.fleet;
  const { internalSoClient } = fleetContext;
  const logger = appContextService.getLogger().get('IacProvisioner renderIacTemplateHandler');
  const {
    provider,
    flow,
    workflow,
    templateSha,
    integrations: requestedIntegrations,
  } = request.body;

  const iacProvisionerEnabled = await isIacProvisionerEnabled();
  if (!iacProvisionerEnabled) {
    return response.notFound({
      body: { message: 'IaC Provisioner is not enabled' },
    });
  }

  const startTime = Date.now();
  try {
    const built = await buildIacProvisionerIntegrations({
      savedObjectsClient: internalSoClient,
      requestedIntegrations,
    });
    if (isBuildError(built)) {
      return response.badRequest({ body: { message: built.errorMessage } });
    }
    const { integrations } = built;

    reportIacProvisionerRenderRequested({
      flow,
      integrationCount: integrations.length,
    });

    const rendered = await appContextService.getCloudIacProvisioner().renderTemplate({
      provider,
      workflow,
      integrations,
      ...(templateSha ? { templateSha } : {}),
    });

    reportIacProvisionerRenderCompleted({
      flow,
      success: true,
      httpStatus: 200,
      errorCodes: [],
      latencyMs: Date.now() - startTime,
    });
    return response.ok({ body: rendered });
  } catch (error) {
    return mapIacProvisionerRouteError({
      error,
      flow,
      startTime,
      logger,
      response,
      unexpectedMessage: 'An unexpected error occurred while rendering the IaC template',
    });
  }
};

const mapIacProvisionerRouteError = ({
  error,
  flow,
  startTime,
  logger,
  response,
  unexpectedMessage,
}: {
  error: unknown;
  flow: IacProvisionerRenderFlow;
  startTime: number;
  logger: Logger;
  response: KibanaResponseFactory;
  unexpectedMessage: string;
}) => {
  const latencyMs = Date.now() - startTime;

  if (error instanceof IacProvisionerRequestError) {
    reportIacProvisionerRenderCompleted({
      flow,
      success: false,
      httpStatus: error.statusCode,
      errorCodes: error.errorCodes,
      latencyMs,
    });
    // 422 (package not renderable) passes through for the client's fallback
    // decision. Any other provider 4xx means the broker built a bad request
    // — surfaced as 502 so e.g. a provider 401/403 can't reach the browser
    // and trip Kibana's session-expiry handling.
    return response.customError({
      statusCode: error.statusCode === 422 ? 422 : 502,
      body: { message: error.message, attributes: { errorCodes: error.errorCodes } },
    });
  }

  if (error instanceof IacProvisionerUnavailableError) {
    reportIacProvisionerRenderCompleted({
      flow,
      success: false,
      httpStatus: error.statusCode ?? 0,
      errorCodes: [],
      latencyMs,
    });
    return response.customError({
      statusCode: 502,
      body: { message: error.message },
    });
  }

  // A requested package doesn't exist (getPackageInfo throws
  // PackageNotFoundError) — a caller mistake, not a server failure, so no
  // error-level log.
  if (error instanceof PackageNotFoundError) {
    reportIacProvisionerRenderCompleted({
      flow,
      success: false,
      httpStatus: 404,
      errorCodes: [],
      latencyMs,
    });
    return response.notFound({
      body: { message: error.message },
    });
  }

  logger.error(`Failed IaC Provisioner request: ${getErrorMessage(error)}`);
  reportIacProvisionerRenderCompleted({
    flow,
    success: false,
    httpStatus: 500,
    errorCodes: [],
    latencyMs,
  });
  // The raw error may carry internal details (hostnames, stack context) or
  // be undefined for non-Error throws — keep it in the log and return a
  // stable, generic message to the client.
  return response.customError({
    statusCode: 500,
    body: { message: unexpectedMessage },
  });
};

const CALLBACK_NOT_FOUND = { body: { message: 'Callback not found' } };

/**
 * Records are space-agnostic because the stack calls Kibana without a space. The browser routes
 * only return records from the space the launch happened in; others read as missing.
 */
const getCallbackInSpace = async (
  id: string,
  spaceId: string
): Promise<CloudConnectorCallback | undefined> => {
  const item = await provisioningCallbackService.get(
    appContextService.getInternalUserSOClientWithoutSpaceExtension(),
    id
  );
  return item && item.space_id === spaceId ? item : undefined;
};

const isCloudConnectorInSpace = async (
  spaceSoClient: SavedObjectsClientContract,
  cloudConnectorId: string
): Promise<boolean> => {
  try {
    await spaceSoClient.get(CLOUD_CONNECTOR_SAVED_OBJECT_TYPE, cloudConnectorId);
    return true;
  } catch (error) {
    if (SavedObjectsErrorHelpers.isNotFoundError(error)) {
      return false;
    }
    throw error;
  }
};

const AWS_IDENTITY_FEDERATION_DISABLED = {
  body: { message: 'AWS identity federation is not enabled' },
};

/**
 * Tells the browser whether a launched stack could report back to this Kibana, so it can refuse
 * the launch with the reason instead of waiting for a report that cannot arrive.
 */
export const getProvisioningCallbackAvailabilityHandler: FleetRequestHandler = async (
  context,
  request,
  response
) => {
  if (!(await isAwsIdentityFederationEnabled(context))) {
    return response.notFound(AWS_IDENTITY_FEDERATION_DISABLED);
  }
  const { available, kibanaUrl, reasonCode, reason } = getProvisioningCallbackAvailability();
  if (!available && reasonCode) {
    reportIacProvisionerCallbackUnavailable({ reason: reasonCode });
  }
  return response.ok({
    body: {
      available,
      ...(kibanaUrl ? { kibana_url: kibanaUrl } : {}),
      ...(reason ? { reason } : {}),
    },
  });
};

export const createProvisioningCallbackHandler: FleetRequestHandler<
  undefined,
  undefined,
  TypeOf<typeof CreateProvisioningCallbackRequestSchema.body>
> = async (context, request, response) => {
  if (!(await isAwsIdentityFederationEnabled(context))) {
    return response.notFound(AWS_IDENTITY_FEDERATION_DISABLED);
  }
  // A public URL the stack cannot be given (not https) is refused, so no token is minted for a
  // report that cannot arrive. Without a configured public URL there is nothing to check; the
  // caller supplies the URL to the stack and is responsible for it.
  const availability = getProvisioningCallbackAvailability();
  if (!availability.available && availability.kibanaUrl) {
    return response.customError({
      statusCode: 412,
      body: { message: availability.reason ?? 'Kibana cannot be reached at its public URL' },
    });
  }
  const { spaceId, internalSoClient } = await context.fleet;
  const user = appContextService.getSecurityCore().authc.getCurrentUser(request) || undefined;
  const { provider, surface, cloud_connector_id: cloudConnectorId, ...identity } = request.body;

  // A stack update reports to an identity that must exist in the space the update is launched
  // from; a record for an identity of another space would let its report write that identity.
  if (cloudConnectorId && !(await isCloudConnectorInSpace(internalSoClient, cloudConnectorId))) {
    return response.notFound({ body: { message: 'Cloud connector not found' } });
  }

  // The type is space-agnostic, hence the internal saved objects client.
  const { item, token } = await provisioningCallbackService.create(
    appContextService.getInternalUserSOClientWithoutSpaceExtension(),
    {
      provider,
      createdBy: user?.username,
      spaceId,
      ...(cloudConnectorId ? { cloudConnectorId } : {}),
      identity,
      ...(surface ? { surface } : {}),
    }
  );

  return response.ok({ body: { item, token } });
};

export const getProvisioningCallbackHandler: FleetRequestHandler<
  TypeOf<typeof GetProvisioningCallbackRequestSchema.params>
> = async (context, request, response) => {
  const { spaceId } = await context.fleet;
  // The poll may apply a report the record holds, which creates the identity; the route
  // therefore requires the privileges identity creation does.
  const item = await provisioningCallbackService.poll(
    appContextService.getInternalUserSOClientWithoutSpaceExtension(),
    request.params.callbackId,
    spaceId
  );
  if (!item) {
    return response.notFound(CALLBACK_NOT_FOUND);
  }
  return response.ok({ body: { item } });
};

/**
 * Retires a record the browser no longer waits on, for example because the identity is being
 * created by hand. Answers with the record as the stack left it when it had already reported.
 */
export const deleteProvisioningCallbackHandler: FleetRequestHandler<
  TypeOf<typeof DeleteProvisioningCallbackRequestSchema.params>
> = async (context, request, response) => {
  const { spaceId } = await context.fleet;
  const existing = await getCallbackInSpace(request.params.callbackId, spaceId);
  if (!existing) {
    return response.notFound(CALLBACK_NOT_FOUND);
  }
  const item = await provisioningCallbackService.cancel(
    appContextService.getInternalUserSOClientWithoutSpaceExtension(),
    existing.id
  );
  if (!item) {
    return response.notFound(CALLBACK_NOT_FOUND);
  }
  return response.ok({ body: { item } });
};

/**
 * Called by the stack's Lambda. The route is not authenticated: the only thing that admits the
 * report is the record's own token, presented in a header and checked by the service. The report
 * then has to prove, through STS, that it was signed from the account of the role it names.
 *
 * The flag is a runtime one, read per request, so the route cannot be left unregistered while
 * it is off; it answers as a missing route does instead, before any record is looked up.
 */
export const receiveProvisioningCallbackHandler: FleetRequestHandler<
  TypeOf<typeof ReceiveProvisioningCallbackRequestSchema.params>,
  undefined,
  TypeOf<typeof ReceiveProvisioningCallbackRequestSchema.body>
> = async (context, request, response) => {
  if (!(await isAwsIdentityFederationEnabled(context))) {
    return response.notFound(AWS_IDENTITY_FEDERATION_DISABLED);
  }
  const logger = appContextService
    .getLogger()
    .get('IacProvisioner receiveProvisioningCallbackHandler');
  const header = request.headers[PROVISIONING_CALLBACK_TOKEN_HEADER];
  const token = typeof header === 'string' ? header : undefined;

  const result = await provisioningCallbackService.receive(
    appContextService.getInternalUserSOClientWithoutSpaceExtension(),
    request.params.callbackId,
    { token, payload: request.body }
  );
  // Never log the token or the proof.
  logger.info(
    `Provisioning callback report [id=${request.params.callbackId}] outcome=${result.outcome}${
      result.outcome === 'unverified' ? ` reason=${result.reason}` : ''
    }`
  );

  switch (result.outcome) {
    case 'received':
    case 'receiving':
      // Either way the report is in Kibana's hands; the stack has nothing more to send.
      return response.ok({ body: { status: result.item.status } });
    case 'not_found':
      return response.notFound(CALLBACK_NOT_FOUND);
    case 'conflict':
      return response.conflict({
        body: { message: 'Callback already received with different values' },
      });
    case 'gone':
      return response.customError({
        statusCode: 410,
        body: { message: 'Callback is no longer accepting values' },
      });
    case 'invalid':
      return response.badRequest({ body: { message: result.message } });
    case 'unverified':
      // The reason stays in the log: the caller learns only that its proof was not accepted.
      return response.unauthorized({
        body: { message: 'The report was not signed from the account of what it reports' },
      });
  }
};
