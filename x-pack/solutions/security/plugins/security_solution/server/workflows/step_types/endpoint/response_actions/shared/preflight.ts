/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import type { ProductFeatureKeyType } from '@kbn/security-solution-features';
import type { ExecutionError } from '@kbn/workflows/server';
import type { ResponseActionStepOutputErrorCode } from '../../../../../../common/workflows/step_types/endpoint/response_actions/constants';
import type { EndpointAuthz } from '../../../../../../common/endpoint/types/authz';
import type { EndpointAppContextService } from '../../../../../endpoint/endpoint_app_context_services';
import { toResponseActionExecutionError } from './errors';

export type ResponseActionLicenseRequirement = 'platinum' | 'none';

export interface ResponseActionRequirements {
  license: ResponseActionLicenseRequirement;
  privileges: ReadonlyArray<keyof EndpointAuthz>;
  productFeatures: readonly ProductFeatureKeyType[];
}

export type ResponseActionStatusUnreadableCode = Extract<
  ResponseActionStepOutputErrorCode,
  'STATUS_UNREADABLE_LICENSE' | 'STATUS_UNREADABLE_FORBIDDEN'
>;

export type ResponseActionPreflightResult =
  | { kind: 'refused'; error: ExecutionError }
  | { kind: 'ready'; statusUnreadable?: ResponseActionStatusUnreadableCode };

const PRIVILEGE_LABELS: Partial<Record<keyof EndpointAuthz, string>> = {
  canReadSecuritySolution: 'Security (Read)',
  canIsolateHost: 'Host Isolation (All)',
  canUnIsolateHost: 'Host Isolation (All)',
  canAccessEndpointActionsLogManagement: 'Response Actions History (Read)',
};

export const runResponseActionPreflight = async (
  endpointAppContextService: Pick<
    EndpointAppContextService,
    'getEndpointAuthz' | 'getLicenseService' | 'getProductFeaturesService'
  >,
  request: KibanaRequest,
  { privileges, productFeatures, license }: ResponseActionRequirements
): Promise<ResponseActionPreflightResult> => {
  const isPlatinumPlus = endpointAppContextService.getLicenseService().isPlatinumPlus();
  if (license === 'platinum' && !isPlatinumPlus) {
    return {
      kind: 'refused',
      error: toResponseActionExecutionError(
        'LICENSE_INSUFFICIENT',
        'This action requires an active Platinum or higher license. No action was created.'
      ),
    };
  }

  // Fails closed: if product features cannot be read, the throw reaches the step's pre-dispatch handler,
  // which returns a retryable error before anything is sent.
  if (productFeatures.length > 0) {
    const service = endpointAppContextService.getProductFeaturesService();
    if (!productFeatures.some((key) => service.isEnabled(key))) {
      return {
        kind: 'refused',
        error: toResponseActionExecutionError(
          'TIER_UNAVAILABLE',
          "Response actions are not included in this deployment's product tier. No action was created."
        ),
      };
    }
  }

  // `request` is the workflow run's fake request: it carries the run's API key but no authenticated user, so
  // authz is calculated with no user roles. Only require privileges derived from Fleet package privileges;
  // role-based ones (e.g. hasSuperuserPrivileges, canReadAdminData) would be false for every run.
  const authz = await endpointAppContextService.getEndpointAuthz(request);
  const privilege = privileges.find((key) => !authz[key]);
  if (privilege) {
    return {
      kind: 'refused',
      error: toResponseActionExecutionError(
        'MISSING_PRIVILEGE',
        `The workflow run's user is missing the ${PRIVILEGE_LABELS[privilege] ?? privilege} privilege. No action was created.`,
        { privilege }
      ),
    };
  }
  if (!isPlatinumPlus) {
    return { kind: 'ready', statusUnreadable: 'STATUS_UNREADABLE_LICENSE' };
  }
  if (!authz.canAccessEndpointActionsLogManagement) {
    return { kind: 'ready', statusUnreadable: 'STATUS_UNREADABLE_FORBIDDEN' };
  }
  return { kind: 'ready' };
};
