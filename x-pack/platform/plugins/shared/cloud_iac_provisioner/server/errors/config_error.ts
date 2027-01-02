/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export class IacProvisionerConfigError extends Error {
  constructor(message: string) {
    super(`IaC Provisioner is not configured, ${message}`);
    this.name = 'IacProvisionerConfigError';
  }
}
