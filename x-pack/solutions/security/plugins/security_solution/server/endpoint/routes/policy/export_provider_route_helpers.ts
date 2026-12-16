/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { capitalize } from 'lodash';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import type { PackagePolicy } from '@kbn/fleet-plugin/common';
import { ProductFeatureSecurityKey } from '@kbn/security-solution-features/keys';
import type { PolicyData } from '../../../../common/endpoint/types';
import { CustomHttpRequestError } from '../../../utils/custom_http_request_error';
import type { EndpointAppContextService } from '../../endpoint_app_context_services';
import { NotFoundError } from '../../errors';
import type { EndpointInternalFleetServicesInterface } from '../../services/fleet';

/** Builds the 404 error the export provider routes return for a policy they can't use. */
export const createPolicyNotFoundError = (packagePolicyId: string): NotFoundError =>
  new NotFoundError(`Elastic Defend policy [${packagePolicyId}] not found`);

/** Throws a 403 when the license or the product features don't allow export providers. */
export const ensureExportProvidersAllowed = (
  endpointAppContextServices: EndpointAppContextService
): void => {
  const licenseService = endpointAppContextServices.getLicenseService();

  if (!licenseService.isAtLeast('enterprise')) {
    throw new CustomHttpRequestError(
      `${capitalize(
        licenseService.getLicenseInformation()?.type || 'current'
      )} license does not support this action. Please upgrade your license.`,
      403
    );
  }

  if (
    !endpointAppContextServices
      .getProductFeaturesService()
      .isEnabled(ProductFeatureSecurityKey.endpointResponseActions)
  ) {
    throw new CustomHttpRequestError(
      'To configure export providers, you must add Endpoint Complete to your project.',
      403
    );
  }
};

/** Loads an Elastic Defend package policy of the current space, or throws a 404. */
export const getEndpointPackagePolicyInSpace = async (
  fleetServices: EndpointInternalFleetServicesInterface,
  packagePolicyId: string
): Promise<PolicyData> => {
  let packagePolicy: PackagePolicy | null;

  try {
    packagePolicy = await fleetServices.packagePolicy.get(
      fleetServices.getSoClient(),
      packagePolicyId
    );
  } catch (error) {
    if (SavedObjectsErrorHelpers.isNotFoundError(error)) {
      throw createPolicyNotFoundError(packagePolicyId);
    }

    throw error;
  }

  if (!packagePolicy || packagePolicy.package?.name !== 'endpoint') {
    throw createPolicyNotFoundError(packagePolicyId);
  }

  try {
    // With Fleet space awareness on, package policies belong to spaces and this rejects one
    // outside the request's space. With it off, the legacy package policy type is
    // space-agnostic: there are no per-space policies, so there is nothing to filter.
    await fleetServices.ensureInCurrentSpace({ integrationPolicyIds: [packagePolicyId] });
  } catch (error) {
    if (error instanceof NotFoundError) {
      throw createPolicyNotFoundError(packagePolicyId);
    }

    throw error;
  }

  return packagePolicy as PolicyData;
};
