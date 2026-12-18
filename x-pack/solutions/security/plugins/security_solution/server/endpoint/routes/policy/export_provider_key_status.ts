/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RequestHandler } from '@kbn/core/server';
import type { GetExportProviderKeyStatusRequestParams } from '../../../../common/api/endpoint';
import { GetExportProviderKeyStatusRequestSchema } from '../../../../common/api/endpoint';
import { EXPORT_PROVIDER_KEY_STATUS_ROUTE } from '../../../../common/endpoint/constants';
import { EndpointError } from '../../../../common/endpoint/errors';
import { getExportProviders } from '../../../../common/endpoint/models/export_providers';
import type { ExportProviderKeyStatusResponse } from '../../../../common/endpoint/types';
import type {
  SecuritySolutionPluginRouter,
  SecuritySolutionRequestHandlerContext,
} from '../../../types';
import type { EndpointAppContextService } from '../../endpoint_app_context_services';
import type { ExportProviderKeyMetadata } from '../../lib/export_provider_keys';
import { getExportProviderKeyStatus } from '../../lib/export_provider_keys';
import type { EndpointAppContext } from '../../types';
import { errorHandler } from '../error_handler';
import { withEndpointAuthz } from '../with_endpoint_authz';
import {
  ensureExportProvidersAllowed,
  getEndpointPackagePolicyInSpace,
} from './export_provider_route_helpers';

/**
 * Reports whether each export provider's stored key can be used. Reads key metadata only, never
 * decrypts a key, and returns no key material.
 */
export const getExportProviderKeyStatusHandler = (
  endpointAppContextServices: EndpointAppContextService
): RequestHandler<
  GetExportProviderKeyStatusRequestParams,
  never,
  never,
  SecuritySolutionRequestHandlerContext
> => {
  const logger = endpointAppContextServices.createLogger('getExportProviderKeyStatusHandler');

  return async (context, request, response) => {
    const { package_policy_id: packagePolicyId } = request.params;

    try {
      ensureExportProvidersAllowed(endpointAppContextServices);

      const spaceId = (await context.securitySolution).getSpaceId();
      const fleetServices = endpointAppContextServices.getInternalFleetServices(spaceId);
      const policy = await getEndpointPackagePolicyInSpace(fleetServices, packagePolicyId);
      const providers = getExportProviders(policy.inputs[0].config.policy.value);

      const keyClient = endpointAppContextServices.getExportProviderKeyClient();
      const keyIds = [
        ...new Set(
          providers.flatMap(({ credentials }) =>
            credentials?.type === 'account_key' ? [credentials.key_id] : []
          )
        ),
      ];
      const isEncryptionAvailable = keyClient.isEncryptionAvailable();
      const keyMetadata: Map<string, ExportProviderKeyMetadata> =
        isEncryptionAvailable && keyIds.length > 0
          ? await keyClient.getKeyMetadata(keyIds).catch((error) => {
              throw new EndpointError(
                `Unable to read the storage account keys of Elastic Defend policy [${packagePolicyId}]`,
                error
              );
            })
          : new Map();

      const body: ExportProviderKeyStatusResponse = {
        items: providers.map((provider) =>
          getExportProviderKeyStatus({
            provider,
            packagePolicyId,
            keyMetadata,
            isEncryptionAvailable,
          })
        ),
      };

      return response.ok({ body });
    } catch (error) {
      return errorHandler(logger, response, error);
    }
  };
};

/** Registers the internal route reporting export provider key status, when the feature flag is on. */
export const registerGetExportProviderKeyStatusRoute = (
  router: SecuritySolutionPluginRouter,
  endpointContext: EndpointAppContext
): void => {
  if (!endpointContext.experimentalFeatures.responseActionsEndpointFileExport) {
    return;
  }

  const logger = endpointContext.logFactory.get('getExportProviderKeyStatusRoute');

  router.versioned
    .get({
      access: 'internal',
      path: EXPORT_PROVIDER_KEY_STATUS_ROUTE,
      security: {
        authz: { requiredPrivileges: ['securitySolution'] },
      },
    })
    .addVersion(
      {
        version: '1',
        validate: {
          request: GetExportProviderKeyStatusRequestSchema,
        },
      },
      withEndpointAuthz(
        { all: ['canReadPolicyManagement'] },
        logger,
        getExportProviderKeyStatusHandler(endpointContext.service)
      )
    );
};
