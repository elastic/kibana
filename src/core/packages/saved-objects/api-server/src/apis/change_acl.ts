/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AclWarning } from '@kbn/ols';
import type { MutatingOperationRefreshSetting, SavedObjectsBaseOptions } from './base';

/**
 * Options for {@link SavedObjectsClientContract.changeAcl}.
 *
 * @public
 */
export interface SavedObjectsChangeAclOptions extends SavedObjectsBaseOptions {
  /**
   * Version of the object the change was prepared against. The change fails with a conflict when
   * the object changed since.
   */
  version: string;
  /** The Elasticsearch refresh setting for this operation. Defaults to `wait_for`. */
  refresh?: MutatingOperationRefreshSetting;
}

/**
 * Result of {@link SavedObjectsClientContract.changeAcl}. It does not include the stored ACL, so
 * plugin code never handles ACL contents.
 *
 * @public
 */
export interface SavedObjectsChangeAclResponse {
  /** The type of the object. */
  type: string;
  /** The ID of the object. */
  id: string;
  /** The new version of the object. A later change is prepared against it. */
  version: string;
  /** Recipients whose grants are stored but limited by their current feature privileges. */
  warnings: AclWarning[];
}
