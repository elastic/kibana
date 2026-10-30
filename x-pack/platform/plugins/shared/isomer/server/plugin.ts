/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup, Logger, Plugin, PluginInitializerContext } from '@kbn/core/server';
import type { KibanaIsomerRuntime } from '@kbn/isomer';
import { existsSync, readFileSync } from 'node:fs';
import { fromRoot } from '@kbn/repo-info';
import type { MapGeometry } from '@kbn/isomer-primitives-maps';
import type { MapsEmsPluginServerSetup } from '@kbn/maps-ems-plugin/server';
import { createRuntime } from './create_runtime';
import type { Drawer, IsomerDrawing } from './drawing';
import type { IsomerPluginConfig } from './config';
import { createIsomerEms, type IsomerEms } from './ems';
import { createRenderHost, type RenderHost } from './render_host/client';
import { createRemoteDrawer, withLocalFallback } from './render_host/remote';
import { describeVocabulary } from './vocabulary';

export type IsomerPluginSetup = Record<string, never>;

export interface IsomerPluginStart {
  /**
   * Resolves the runtime that validates and renders compositions built from Kibana's primitive
   * packs. The first call loads the packs and builds it; later calls share it.
   */
  getRuntime: () => Promise<KibanaIsomerRuntime>;
  /**
   * Resolves server drawing: PNG and PDF from the `snapshot` surface, and `html` with charts drawn. With
   * `xpack.isomer.renderService.url` the Isomer render service draws; with `xpack.isomer.charts.serverDraw` the
   * forked render process does, or stands in when the service is unavailable. Rejects when neither is set.
   */
  getDrawing: () => Promise<IsomerDrawing>;
  /**
   * Elastic Maps Service for server drawing: boundary files loaded into the drawing's maps, and raster basemaps.
   * `undefined` when EMS is off (`map.includeElasticMapsService: false`, or no `mapsEms` plugin).
   */
  getEms: () => IsomerEms | undefined;
}

interface IsomerSetupDependencies {
  mapsEms?: MapsEmsPluginServerSetup;
}

// Offline, the maps pack's world outlines come from the Maps test fixture; with EMS, from EMS.
const WORLD_COUNTRIES = fromRoot(
  'x-pack/platform/plugins/shared/maps/test/scout/ui/fixtures/files/world_countries_v7.geo.json'
);

export class IsomerPlugin implements Plugin<IsomerPluginSetup, IsomerPluginStart> {
  private readonly logger: Logger;
  private readonly serverDraw: boolean;
  private readonly renderService: IsomerPluginConfig['renderService'];
  private runtime?: Promise<KibanaIsomerRuntime>;
  private drawing?: Promise<IsomerDrawing>;
  private renderHost?: RenderHost;
  // The drawing's boundary files: EMS loads into it, so every render sees what any request loaded.
  private readonly geometry: MapGeometry = {};
  private ems?: IsomerEms;

  constructor(private readonly initializerContext: PluginInitializerContext<IsomerPluginConfig>) {
    this.logger = initializerContext.logger.get();
    const { charts, renderService } = initializerContext.config.get();
    this.serverDraw = charts.serverDraw;
    this.renderService = renderService;
  }

  setup(_core: CoreSetup, { mapsEms }: IsomerSetupDependencies = {}): IsomerPluginSetup {
    const settings = mapsEms?.createEMSSettings();
    if (settings?.isEMSEnabled()) {
      this.ems = createIsomerEms({
        endpoints: {
          fileApiUrl: settings.getEMSFileApiUrl(),
          tileApiUrl: settings.getEMSTileApiUrl(),
          landingPageUrl: settings.getEMSLandingPageUrl(),
        },
        kibanaVersion: this.initializerContext.env.packageInfo.version,
        geometry: this.geometry,
      });
    }
    return {};
  }

  start(): IsomerPluginStart {
    if (this.serverDraw) {
      const fallback = Boolean(this.renderService.url);
      this.renderHost = createRenderHost({ geometry: this.geometry, keepAlive: !fallback });
      if (!fallback) {
        // Forked now, so the first drawing does not wait for the engines to load.
        this.renderHost.start();
      }
    }
    return { getRuntime: this.getRuntime, getDrawing: this.getDrawing, getEms: () => this.ems };
  }

  async stop() {
    await this.renderHost?.close();
  }

  private readonly getDrawing = async (): Promise<IsomerDrawing> => {
    const { renderHost } = this;
    if (!renderHost && !this.renderService.url) {
      throw new Error(
        'Server drawing is off: set xpack.isomer.charts.serverDraw or xpack.isomer.renderService.url'
      );
    }
    this.drawing ??= Promise.all([this.getRuntime(), renderHost && this.loadWorld()]).then(
      ([runtime]) => {
        const { drawHtml, drawPng, drawPdf } = this.createDrawer(runtime, renderHost);
        return { runtime, drawHtml, drawPng, drawPdf };
      },
      (error) => {
        this.drawing = undefined;
        throw error;
      }
    );
    return this.drawing;
  };

  /** The render service when one is configured, with `local` behind it; else `local`. */
  private createDrawer(runtime: KibanaIsomerRuntime, local?: Drawer): Drawer {
    const { logger } = this;
    const { url, timeoutMs } = this.renderService;
    if (!url) {
      if (!local) {
        throw new Error('Server drawing is off');
      }
      return local;
    }
    const { vocabulary } = describeVocabulary(runtime);
    const remote = createRemoteDrawer({ url, vocabulary, timeoutMs, logger });
    return local ? withLocalFallback(remote, local, logger) : remote;
  }

  /** The world outlines the maps pack draws under every map without a basemap: EMS's, else the Maps fixture's. */
  private async loadWorld() {
    if (
      (await this.ems?.loadBoundary('world_countries').catch(() => false)) ||
      this.geometry.world_countries
    ) {
      return;
    }
    if (existsSync(WORLD_COUNTRIES)) {
      this.geometry.world_countries = JSON.parse(readFileSync(WORLD_COUNTRIES, 'utf8'));
    }
  }

  private readonly getRuntime = (): Promise<KibanaIsomerRuntime> => {
    this.runtime ??= createRuntime().then(
      (runtime) => {
        this.logger.debug(
          'Built the Isomer runtime with the components, Vega, charts, and maps packs.'
        );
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
