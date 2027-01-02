/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** The service rejected the request. `errorCodes` holds the codes of its error body, such as `render.not_covered`. */
export class IacProvisionerRequestError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
    public readonly errorCodes: string[] = []
  ) {
    super(`IaC Provisioner rejected the request, ${message}`);
    this.name = 'IacProvisionerRequestError';
  }
}
