/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  AclChangeError,
  failClosed,
  ObjectAccessError,
  type AccessPolicy,
  type AclObjectDecision,
} from '@kbn/ols';
import type { CoreOlsService, OlsObjectAccessParams } from '@kbn/core-security-server';

/**
 * Where the fail-closed object-level security (OLS) reads access policies: the Saved Objects type
 * registry.
 */
export interface AccessPolicyRegistry {
  /**
   * Returns the access policy of a type.
   *
   * @param type The object type.
   * @returns The access policy, or `undefined` when the type has none.
   */
  getAccessPolicy(type: string): AccessPolicy | undefined;
}

/**
 * Creates the object-level security (OLS) that Core uses when no security delegate is registered,
 * and for a request that the delegate can't enforce OLS for, for example while Kibana has no
 * license from Elasticsearch yet.
 *
 * It is fail closed: it knows no principal and no recovery authority, and it can't check feature
 * privileges. So only the general access of an object applies. A restricted object stays hidden,
 * and nobody can restrict an object or own one. It reports `enabled: true`: a missing delegate is
 * never read as deliberately disabled OLS, which only the security delegate can report.
 *
 * A type without an access policy has no ACLs, so its objects are allowed, as they are in the
 * Security runtime.
 *
 * @param typeRegistry Where to read the access policy of a type.
 * @returns The fail-closed service.
 */
export const createFailClosedOls = (typeRegistry: AccessPolicyRegistry): CoreOlsService => {
  const requirePolicy = (type: string) => {
    const policy = typeRegistry.getAccessPolicy(type);
    if (!policy) {
      throw new AclChangeError(
        'bad_request',
        `Type ${type} does not support object-level security (OLS).`
      );
    }
    return policy;
  };

  const authorizeObjectAccess = async ({ type, operation, objects }: OlsObjectAccessParams) => {
    const policy = typeRegistry.getAccessPolicy(type);
    return new Map<string, AclObjectDecision>(
      objects.map(({ id, acl }) => [
        id,
        policy ? failClosed.decide(policy, acl, operation) : { status: 'allowed' },
      ])
    );
  };

  return {
    asScoped: () => ({
      enabled: true,

      getPrincipal: async () => undefined,

      getPermissions: async ({ type, acl }) => failClosed.evaluate(requirePolicy(type), acl),

      authorizeObjectAccess,

      ensureObjectAccess: async (params) => {
        const decisions = await authorizeObjectAccess(params);
        for (const { id } of params.objects) {
          const status = decisions.get(id)?.status;
          if (status === 'not_found' || status === 'forbidden') {
            throw new ObjectAccessError(status, params.type, id, params.operation);
          }
        }
      },

      filterVisible: async ({ type, objects }) => {
        const policy = typeRegistry.getAccessPolicy(type);
        return policy
          ? objects.filter(({ acl }) => failClosed.evaluate(policy, acl).operations.has('view'))
          : objects;
      },

      getReadFilter: async ({ type, spaceIds }) => {
        const policy = typeRegistry.getAccessPolicy(type);
        return policy ? failClosed.getReadFilter(policy, spaceIds) : undefined;
      },

      // Without a principal, nobody can own the new object. So it gets no ACL and the default
      // general access of the type applies, and a request for other access is refused.
      validateInitialAcl: async ({ type, requested }) => {
        failClosed.prepareInitialAcl(requirePolicy(type), requested);
      },
    }),
  };
};
