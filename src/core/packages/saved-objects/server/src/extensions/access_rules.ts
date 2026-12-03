/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { KueryNode } from '@kbn/es-query';
import type { SavedObject } from '@kbn/core-saved-objects-common';
import type { SavedObjectsAccessRuleWriteOperation } from '../saved_objects_access_rules';

/**
 * Result of evaluating the read filter rule of a single type.
 * - `unrestricted`: the rule returned no filter
 * - `restricted`: only objects matching `filter` may be read
 * - `denied`: the rule failed; nothing of this type may be read
 *
 * @public
 */
export type SavedObjectsAccessRulesReadFilter =
  | { status: 'unrestricted' }
  | { status: 'restricted'; filter: KueryNode }
  | { status: 'denied' };

/**
 * The access rules extension evaluates the per-object {@link SavedObjectsTypeAccessRules} of
 * saved object types for the current request. It is provided by Core for scoped clients only.
 *
 * All methods are fail-closed: rule errors are logged and reported as denied.
 * While a rule is being evaluated, all methods report unrestricted access, so saved objects calls
 * made from within a rule do not recurse into rules.
 *
 * @public
 */
export interface ISavedObjectsAccessRulesExtension {
  /** Whether the type declares read rules (`getReadFilter` and `canRead`). */
  hasReadRules: (type: string) => boolean;
  /** Whether the type declares a write rule (`canWrite`). */
  hasWriteRules: (type: string) => boolean;
  /**
   * Evaluates the read filter of each given type that declares one. Types without read rules are
   * not included in the returned map.
   */
  getReadFilters: (params: {
    types: string[];
    namespace: string | undefined;
  }) => Promise<Map<string, SavedObjectsAccessRulesReadFilter>>;
  /** Checks which of the given loaded objects may be read. Returns one boolean per object, in order. */
  canRead: (params: {
    objects: SavedObject[];
    namespace: string | undefined;
  }) => Promise<boolean[]>;
  /** Checks which of the given stored objects may be written. Returns one boolean per object, in order. */
  canWrite: (params: {
    operation: SavedObjectsAccessRuleWriteOperation;
    objects: SavedObject[];
    namespace: string | undefined;
  }) => Promise<boolean[]>;
}
