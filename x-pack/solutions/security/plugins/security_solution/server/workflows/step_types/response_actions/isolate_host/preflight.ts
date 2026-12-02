/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import type { ProductFeatureKeyType } from '@kbn/security-solution-features';
import type { ExecutionError } from '@kbn/workflows/server';
import type { EndpointAuthz } from '../../../../../common/endpoint/types/authz';
import type { EndpointAppContextService } from '../../../../endpoint/endpoint_app_context_services';
import { toResponseActionExecutionError } from './errors';

export interface ResponseActionRequirements {
  privileges: ReadonlyArray<keyof EndpointAuthz>;
  productFeatures: readonly ProductFeatureKeyType[];
}

const PRIVILEGE_LABELS: Partial<Record<keyof EndpointAuthz, string>> = {
  canReadSecuritySolution: 'Security (Read)',
  canIsolateHost: 'Host Isolation (All)',
  canAccessEndpointActionsLogManagement: 'Response Actions History (Read)',
};

export const runResponseActionPreflight = async (
  endpointAppContextService: Pick<
    EndpointAppContextService,
    'getEndpointAuthz' | 'getLicenseService' | 'getProductFeaturesService'
  >,
  request: KibanaRequest,
  { privileges, productFeatures }: ResponseActionRequirements,
  logger?: Pick<Logger, 'warn'>
): Promise<ExecutionError | undefined> => {
  if (!endpointAppContextService.getLicenseService().isPlatinumPlus()) {
    return toResponseActionExecutionError(
      'LICENSE_INSUFFICIENT',
      'This action requires an active Platinum or higher license. No action was created.'
    );
  }

  if (productFeatures.length > 0) {
    try {
      const service = endpointAppContextService.getProductFeaturesService();
      if (!productFeatures.some((key) => service.isEnabled(key))) {
        return toResponseActionExecutionError(
          'TIER_UNAVAILABLE',
          "Response actions are not included in this deployment's product tier. No action was created."
        );
      }
    } catch (error) {
      // Product features may not have been configured yet; route authorization still applies.
      logger?.warn(
        `Response action pre-flight skipped the product tier check: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }

  // `request` is the workflow run's fake request: it carries the run's API key but no authenticated user, so
  // authz is calculated with no user roles. Only require privileges derived from Fleet package privileges;
  // role-based ones (e.g. hasSuperuserPrivileges, canReadAdminData) would be false for every run.
  const authz = await endpointAppContextService.getEndpointAuthz(request);
  const privilege = privileges.find((key) => !authz[key]);
  if (privilege) {
    return toResponseActionExecutionError(
      'MISSING_PRIVILEGE',
      `The workflow run's user is missing the ${PRIVILEGE_LABELS[privilege] ?? privilege} privilege. No action was created.`,
      { privilege }
    );
  }
};
