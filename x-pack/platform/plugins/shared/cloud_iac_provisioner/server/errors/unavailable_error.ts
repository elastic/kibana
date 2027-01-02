/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** The service could not be reached, answered 5xx or returned an unexpected body. */
export class IacProvisionerUnavailableError extends Error {
  constructor(
    message: string,
    public readonly statusCode?: number
  ) {
    super(`IaC Provisioner unavailable, ${message}`);
    this.name = 'IacProvisionerUnavailableError';
  }
}
