/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { KueryNode } from '@kbn/es-query';
import type { KibanaRequest } from '@kbn/core-http-server';
import type { AuthenticatedUser } from '@kbn/core-security-common';
import type { SavedObject } from '@kbn/core-saved-objects-common';

/**
 * Context passed to every {@link SavedObjectsTypeAccessRules | access rule} function.
 *
 * @public
 */
export interface SavedObjectsAccessRuleContext {
  /** The request the scoped saved objects client was created for. */
  readonly request: KibanaRequest;
  /** The user authenticated for the request, or `null` when there is none (e.g. security disabled). */
  readonly user: AuthenticatedUser | null;
  /** The namespace (space) the operation runs in. `undefined` is the default space. */
  readonly namespace: string | undefined;
}

/**
 * The write operations that are checked against {@link SavedObjectsTypeAccessRules.canWrite}.
 *
 * - `update`: `update`, `bulkUpdate`
 * - `delete`: `delete`, `bulkDelete`
 * - `overwrite`: `create` / `bulkCreate` with `overwrite: true` replacing an existing object
 * - `update_spaces`: `updateObjectsSpaces`
 * - `change_access_control`: `changeOwnership`, `changeAccessMode`
 *
 * @public
 */
export type SavedObjectsAccessRuleWriteOperation =
  | 'update'
  | 'delete'
  | 'overwrite'
  | 'update_spaces'
  | 'change_access_control';

/**
 * Per-object access rules for a saved object type. Rules can only narrow what type and space
 * authorization already allow; they never grant access. They run only for scoped clients, only
 * for objects of the type that declares them, and never recursively: saved objects calls made
 * while a rule is being evaluated are not subject to access rules.
 *
 * A rule that throws or rejects fails closed: reads return nothing for the type and writes are denied.
 *
 * Rules are plain async functions, so they may close over services the owning plugin only gets at
 * start (e.g. by awaiting `core.getStartServices()`).
 *
 * `getReadFilter` and `canRead` must be declared together, so that search-style reads and object
 * reads are always restricted consistently.
 *
 * Objects passed to `canRead` and `canWrite` are migrated to the latest model version. Encrypted
 * attributes are not guaranteed to be decrypted, so rules must not depend on them.
 *
 * @public
 */
export interface SavedObjectsTypeAccessRules<Attributes = unknown> {
  /**
   * Returns a KQL filter restricting search-style reads (find, search, ES|QL, aggregations, counts)
   * of this type. Field names use the saved objects filter syntax (`<type>.attributes.<field>`) and
   * may only reference this type. Returning `undefined` means no restriction.
   * Called once per type per operation.
   */
  getReadFilter?: (context: SavedObjectsAccessRuleContext) => Promise<KueryNode | undefined>;
  /**
   * Checks object reads (get, bulkGet, resolve, bulkResolve). Must return one boolean per object,
   * in order. Objects for which `false` is returned are reported as not found.
   */
  canRead?: (
    context: SavedObjectsAccessRuleContext,
    objects: Array<SavedObject<Attributes>>
  ) => Promise<boolean[]>;
  /**
   * Checks writes against the objects as currently stored (never the incoming ones). Must return one
   * boolean per object, in order. Objects for which `false` is returned are reported as not found.
   * Plain creates of objects that do not exist yet are not subject to this rule.
   */
  canWrite?: (
    context: SavedObjectsAccessRuleContext,
    operation: SavedObjectsAccessRuleWriteOperation,
    storedObjects: Array<SavedObject<Attributes>>
  ) => Promise<boolean[]>;
}
