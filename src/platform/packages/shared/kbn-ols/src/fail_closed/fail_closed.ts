/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { estypes } from '@elastic/elasticsearch';
import type { Acl, StoredAcl } from '../acl';
import { prepareInitialAcl, type InitialAccess } from '../changes';
import {
  evaluateAcl,
  toObjectDecision,
  type AclDecision,
  type AclObjectDecision,
} from '../evaluation';
import type { AccessPolicy } from '../policy';
import { buildAclReadFilter } from '../read_filter';

/**
 * The object-level security (OLS) rules for a request that OLS can't enforce in full, for example
 * when no security provider is registered or Kibana has no license from Elasticsearch yet. Such a
 * request has no principal and no recovery authority, so only general access applies: a restricted
 * object stays hidden, nobody can own a new object, and a request for access other than the type's
 * default is refused. Each service that fails closed uses these rules, so that they never drift.
 */
export const failClosed = {
  /**
   * Decides what the request can do with one object: what general access allows, and nothing else.
   *
   * @param policy The access policy of the object's type.
   * @param acl The object's stored ACL, or `undefined` when it has none.
   * @returns The decision, with no owner and no recovery.
   */
  evaluate: (policy: AccessPolicy, acl: StoredAcl | undefined): AclDecision =>
    evaluateAcl({ policy, acl }),

  /**
   * Decides one operation on one object, as {@link toObjectDecision} does for
   * {@link failClosed.evaluate}.
   *
   * @param policy The access policy of the object's type.
   * @param acl The object's stored ACL, or `undefined` when it has none.
   * @param operation The operation the request asks for.
   * @returns `allowed`, `forbidden`, or `not_found`.
   */
  decide: (
    policy: AccessPolicy,
    acl: StoredAcl | undefined,
    operation: string
  ): AclObjectDecision => toObjectDecision(evaluateAcl({ policy, acl }), operation),

  /**
   * Builds the clause that keeps the objects that general access lets anyone view.
   *
   * @param policy The access policy of the type.
   * @param spaceIds The spaces the search covers. None of them has recovery.
   * @returns The query clause.
   */
  getReadFilter: (policy: AccessPolicy, spaceIds: string[]): estypes.QueryDslQueryContainer =>
    buildAclReadFilter({ policy, access: 'view', recoverySpaces: [], ordinarySpaces: spaceIds }),

  /**
   * Builds the ACL of a new object. Nobody can own it, so it gets no ACL and the type's default
   * general access applies.
   *
   * @param policy The access policy of the new object's type.
   * @param requested The access the request asks for, if any.
   * @returns `undefined`: the object is created without an ACL.
   * @throws {AclChangeError} `bad_request` when the request asks for access other than the type's
   *   default.
   */
  prepareInitialAcl: (policy: AccessPolicy, requested?: InitialAccess): Acl | undefined =>
    prepareInitialAcl({ policy, requested, enabled: true, now: new Date().toISOString() })?.next,
};
