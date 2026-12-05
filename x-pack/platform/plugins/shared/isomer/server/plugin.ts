/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger, Plugin, PluginInitializerContext } from '@kbn/core/server';
import type { KibanaIsomerRuntime } from '@kbn/isomer';
import type { IsomerPluginConfig } from './config';
import type { IsomerDrawing } from './drawing';
import { createRenderHost, type RenderHost } from './render_host/client';

export type IsomerPluginSetup = Record<string, never>;

export interface IsomerPluginStart {
  /** Loads the shared runtime and primitive packs on first use. */
  getRuntime: () => Promise<KibanaIsomerRuntime>;
  /**
   * Resolves server drawing, in a forked render process. Rejects unless `xpack.isomer.charts.serverDraw` is on.
   */
  getDrawing: () => Promise<IsomerDrawing>;
}

const createRuntime = async (): Promise<KibanaIsomerRuntime> => {
  const [{ createKibanaIsomerRuntime }, { componentsPack }, { chartsPack }, { INPUT_BUDGET }] =
    await Promise.all([
      import('@kbn/isomer'),
      import('@kbn/isomer-components'),
      import('@elastic/isomer-primitives-charts'),
      import('./input_budget'),
    ]);
  return createKibanaIsomerRuntime({
    packs: [componentsPack, chartsPack],
    inputBudget: INPUT_BUDGET,
  });
};

export class IsomerPlugin implements Plugin<IsomerPluginSetup, IsomerPluginStart> {
  private readonly logger: Logger;
  private readonly renderHost?: RenderHost;
  private runtime?: Promise<KibanaIsomerRuntime>;

  constructor(initializerContext: PluginInitializerContext<IsomerPluginConfig>) {
    this.logger = initializerContext.logger.get();
    if (initializerContext.config.get().charts.serverDraw) {
      this.renderHost = createRenderHost();
    }
  }

  setup(): IsomerPluginSetup {
    return {};
  }

  start(): IsomerPluginStart {
    return { getRuntime: this.getRuntime, getDrawing: this.getDrawing };
  }

  async stop() {
    await this.renderHost?.close();
  }

  private readonly getDrawing = async (): Promise<IsomerDrawing> => {
    const { renderHost } = this;
    if (!renderHost) {
      throw new Error('Server drawing is off: set xpack.isomer.charts.serverDraw');
    }
    return { runtime: await this.getRuntime(), drawHtml: renderHost.drawHtml };
  };

  private readonly getRuntime = (): Promise<KibanaIsomerRuntime> => {
    this.runtime ??= createRuntime().then(
      (runtime) => {
        this.logger.debug('Built the Isomer runtime with the components and charts packs.');
        return runtime;
      },
      (error) => {
        this.runtime = undefined;
        throw error;
      }
    );
    return this.runtime;
  };
}
