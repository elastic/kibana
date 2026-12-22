/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRole } from '@kbn/scout-security';
import { RULES_FEATURE_ID, SECURITY_FEATURE_ID } from '../../../../../common/constants';
import {
  getEndpointSecurityPolicyManagerArtifactRole,
  getT1Analyst,
} from '../../../../../scripts/endpoint/common/roles_users';

const toKibanaRole = (
  role: ReturnType<typeof getEndpointSecurityPolicyManagerArtifactRole>
): KibanaRole => ({
  elasticsearch: {
    cluster: [...(role.elasticsearch.cluster ?? [])],
    indices: role.elasticsearch.indices?.map((index) => ({
      names: [...index.names],
      privileges: [...index.privileges],
    })),
  },
  kibana: role.kibana.map((entry) => ({
    base: [...entry.base],
    feature: Object.fromEntries(
      Object.entries(entry.feature).map(([key, privileges]) => [key, [...privileges]])
    ),
    spaces: [...entry.spaces],
  })),
});

export const getArtifactRole = (privilegePrefix: string, access: 'read' | 'none'): KibanaRole =>
  toKibanaRole(getEndpointSecurityPolicyManagerArtifactRole(privilegePrefix, access));

const withFeaturePrivilegesOnly = (feature: Record<string, string[]>): KibanaRole => {
  const role = toKibanaRole(getT1Analyst());
  const [entry] = role.kibana;

  return { ...role, kibana: [{ ...entry, feature }] };
};

/** Security `read` plus `<privilegePrefix>all` only, as the Cypress ESS WRITE role. */
export const getArtifactMinimalWriteRole = (privilegePrefix: string): KibanaRole =>
  withFeaturePrivilegesOnly({ [SECURITY_FEATURE_ID]: ['read', `${privilegePrefix}all`] });

/** Security `read` plus `<privilegePrefix>read` only, as the Cypress ESS READ role. */
export const getArtifactMinimalReadRole = (privilegePrefix: string): KibanaRole =>
  withFeaturePrivilegesOnly({ [SECURITY_FEATURE_ID]: ['read', `${privilegePrefix}read`] });

/**
 * Read-only access to one artifact: Security `read` plus `<privilegePrefix>read`,
 * and Rules `read`. No privilege in it grants `lists-all`, unlike
 * `getArtifactRole(prefix, 'read')`, which keeps the policy manager's Security
 * `all`, every other artifact's `all` and Rules `all`.
 *
 * Rules `read` is there for `lists-read`: most artifact `read` sub-features
 * grant no API privilege (only `endpoint_exceptions_read` does), so without it
 * the exception list routes the artifact pages call answer 403.
 */
export const getArtifactReadOnlyRole = (privilegePrefix: string): KibanaRole =>
  withFeaturePrivilegesOnly({
    [SECURITY_FEATURE_ID]: ['read', `${privilegePrefix}read`],
    [RULES_FEATURE_ID]: ['read'],
  });
