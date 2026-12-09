/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { SavedObject } from '@kbn/core-saved-objects-common';
import type {
  SavedObjectsFindInternalOptions,
  SavedObjectsFindResponse,
  SavedObjectsFindResult,
} from '@kbn/core-saved-objects-api-server';
import type { StoredAcl } from '@kbn/ols';

/**
 * Whether a `get` or `find` result includes the object's stored ACL for object-level security (OLS)
 * as `acl`. Only the internal `SavedObjectsRepository` class accepts it. The public
 * `ISavedObjectsRepository` and the Saved Objects client do not, so their `get` and `find` results
 * never carry an ACL. Raw `search` and `esql` still return stored ACL values until repository
 * enforcement rejects them for types with an access policy.
 *
 * @internal
 */
interface IncludeAclOption {
  includeAcl?: boolean;
}

/**
 * Internal options for `SavedObjectsRepository.find`.
 *
 * @internal
 */
export type SavedObjectsRepositoryFindInternalOptions = SavedObjectsFindInternalOptions &
  IncludeAclOption;

/**
 * Internal options for `SavedObjectsRepository.get`.
 *
 * @internal
 */
export type SavedObjectsRepositoryGetInternalOptions = IncludeAclOption;

/**
 * A saved object with its stored ACL, as Elasticsearch indexed it, when the caller sets `includeAcl`.
 * An object without an ACL has no `acl`.
 *
 * @internal
 */
export type SavedObjectWithAcl<T = unknown> = SavedObject<T> & { acl?: StoredAcl };

/**
 * A find response whose objects include their stored ACL, when the caller sets `includeAcl`.
 *
 * @internal
 */
export type SavedObjectsFindResponseWithAcl<T = unknown, A = unknown> = Omit<
  SavedObjectsFindResponse<T, A>,
  'saved_objects'
> & { saved_objects: Array<SavedObjectsFindResult<T> & { acl?: StoredAcl }> };
