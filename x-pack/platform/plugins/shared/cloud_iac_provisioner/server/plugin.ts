/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Plugin, PluginInitializerContext } from '@kbn/core/server';

import type { IacProvisionerRenderRequest, IacProvisionerRenderResponse } from '../common';
import { IacProvisionerClient } from './client';
import type { CloudIacProvisionerConfig } from './config';
import { IacProvisionerConfigError } from './errors';
import type { CloudIacProvisionerPluginSetup, CloudIacProvisionerPluginStart } from './types';

export class CloudIacProvisionerPlugin implements Plugin<
  CloudIacProvisionerPluginSetup,
  CloudIacProvisionerPluginStart
> {
  private readonly client?: IacProvisionerClient;

  constructor(context: PluginInitializerContext) {
    const { url, tls } = context.config.get<CloudIacProvisionerConfig>();
    if (url) {
      this.client = new IacProvisionerClient({ url, tls, logger: context.logger.get() });
    }
  }

  public setup(): CloudIacProvisionerPluginSetup {
    return { isConfigured: () => this.client !== undefined };
  }

  public start(): CloudIacProvisionerPluginStart {
    return {
      isConfigured: () => this.client !== undefined,
      renderTemplate: (request) => this.renderTemplate(request),
    };
  }

  public stop(): void {
    this.client?.close().catch(() => {});
  }

  private renderTemplate(
    request: IacProvisionerRenderRequest
  ): Promise<IacProvisionerRenderResponse> {
    if (!this.client) {
      return Promise.reject(
        new IacProvisionerConfigError('xpack.cloudIacProvisioner.url is not set')
      );
    }
    return this.client.renderTemplate(request);
  }
}
