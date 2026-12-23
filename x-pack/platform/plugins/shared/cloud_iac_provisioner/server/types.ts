/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IacProvisionerRenderRequest, IacProvisionerRenderResponse } from '../common';

export interface CloudIacProvisionerPluginSetup {
  /** Whether `xpack.cloudIacProvisioner.url` is set. */
  isConfigured: () => boolean;
}

export interface CloudIacProvisionerPluginStart {
  /** Whether `xpack.cloudIacProvisioner.url` is set. */
  isConfigured: () => boolean;
  /** Renders the template for the request. Rejects with `IacProvisionerConfigError` when the service is not configured. */
  renderTemplate: (request: IacProvisionerRenderRequest) => Promise<IacProvisionerRenderResponse>;
}
