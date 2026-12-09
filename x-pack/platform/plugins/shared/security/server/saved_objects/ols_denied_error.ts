/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AclObjectDecision } from '@kbn/ols';

/**
 * The reason on a Saved Objects audit event for an object that object-level security (OLS) denied.
 * The audit event records the error's name as `error.code`, so `OlsDeniedError` tells such a
 * failure apart from an RBAC denial. The OLS stream logs the details in its `ols_denied` event.
 */
export class OlsDeniedError extends Error {
  /**
   * @param status How OLS denied the object: `not_found` when the caller cannot view it, and
   *   `forbidden` when the caller can view it but cannot perform the operation.
   */
  constructor(status: AclObjectDecision['status']) {
    super(`Object-level security denied access to the object (${status})`);
    this.name = 'OlsDeniedError';
  }
}
