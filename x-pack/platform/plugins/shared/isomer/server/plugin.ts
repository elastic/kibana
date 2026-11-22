/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup, Logger, Plugin, PluginInitializerContext } from '@kbn/core/server';
import { schema } from '@kbn/config-schema';
import type { KibanaIsomerRuntime } from '@kbn/isomer';
import type { IsomerPluginConfig } from './config';
import { type ChartsDrawing, createChartsDrawing, type IsomerDrawing } from './charts_drawing';
import { createRuntime } from './create_runtime';

export type IsomerPluginSetup = Record<string, never>;

export interface IsomerPluginStart {
  /**
   * Resolves the runtime that validates and renders compositions built from Kibana's primitive
   * packs. The first call loads the packs and builds it; later calls share it.
   */
  getRuntime: () => Promise<KibanaIsomerRuntime>;
  /**
   * Resolves server drawing: PNG and PDF from the `snapshot` surface, and `html` with charts drawn.
   * The first call builds it. Rejects unless `xpack.isomer.charts.serverDraw` is on.
   */
  getDrawing: () => Promise<IsomerDrawing>;
}

export class IsomerPlugin implements Plugin<IsomerPluginSetup, IsomerPluginStart> {
  private readonly logger: Logger;
  private readonly serverDraw: boolean;
  private runtime?: Promise<KibanaIsomerRuntime>;
  private drawing?: ChartsDrawing;

  constructor(private readonly initializerContext: PluginInitializerContext<IsomerPluginConfig>) {
    this.logger = initializerContext.logger.get();
    this.serverDraw = initializerContext.config.get().charts.serverDraw;
  }

  setup(core: CoreSetup): IsomerPluginSetup {
    if (this.serverDraw && this.initializerContext.env.mode.dev) {
      this.registerDevRenderRoute(core);
    }
    return {};
  }

  start(): IsomerPluginStart {
    return { getRuntime: this.getRuntime, getDrawing: this.getDrawing };
  }

  async stop() {
    const { drawing } = this;
    this.drawing = undefined;
    await drawing?.close().catch(() => undefined);
  }

  /** Dev only: draws a composition with server charts, for comparison with Lens. */
  private registerDevRenderRoute(core: CoreSetup) {
    core.http.createRouter().post(
      {
        path: '/internal/isomer/charts/render',
        security: { authz: { enabled: false, reason: 'A dev-only route that reads no data.' } },
        options: { access: 'internal', body: { maxBytes: 20_000_000 } },
        validate: {
          body: schema.object({
            composition: schema.any(),
            surface: schema.oneOf([schema.literal('html'), schema.literal('snapshot')]),
          }),
        },
      },
      async (_context, request, response) => {
        const { composition, surface } = request.body;
        this.drawing ??= createChartsDrawing();
        const { output, timings } = await this.drawing.render(composition, surface);
        return response.ok({ body: { output, timings, memory: process.memoryUsage() } });
      }
    );
  }

  private readonly getDrawing = async (): Promise<IsomerDrawing> => {
    if (!this.serverDraw) {
      throw new Error('Server drawing is off: set xpack.isomer.charts.serverDraw');
    }
    this.drawing ??= createChartsDrawing();
    return this.drawing;
  };

  private readonly getRuntime = (): Promise<KibanaIsomerRuntime> => {
    this.runtime ??= createRuntime().then(
      (runtime) => {
        this.logger.debug('Built the Isomer runtime with the components, Vega, charts, and maps packs.');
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
