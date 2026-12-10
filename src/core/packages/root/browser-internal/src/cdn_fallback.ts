/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { BehaviorSubject, map } from 'rxjs';
import type { Logger } from '@kbn/logging';
import type { AnalyticsServiceSetup } from '@kbn/core-analytics-browser';
import type { InjectedMetadataCdn } from '@kbn/core-injected-metadata-common-internal';
import { getWebpackRuntime, type WebpackRuntime } from './webpack_runtime';

/**
 * Where the page loads its static assets from:
 * - `kibana`: no CDN is configured.
 * - `cdn`: from the CDN.
 * - `cdn_fallback`: a CDN is configured, but Kibana serves them because the browser failed to load one from the CDN.
 */
export type StaticAssetsSource = 'kibana' | 'cdn' | 'cdn_fallback';

interface ChunkLoadError extends Error {
  request?: string;
}

/**
 * Falls back to the static assets served by Kibana when the browser fails to load one from the CDN.
 * Failures while bootstrapping are handled by the bootstrap script, which reloads the page.
 * @internal
 */
export class CdnFallback {
  private readonly source$: BehaviorSubject<StaticAssetsSource>;
  private logger?: Logger;
  private failedUrl?: string;

  constructor(
    private readonly cdn: InjectedMetadataCdn | undefined,
    private readonly webpackRuntime: WebpackRuntime | undefined = getWebpackRuntime()
  ) {
    this.source$ = new BehaviorSubject<StaticAssetsSource>(
      !cdn ? 'kibana' : cdn.fallbackActive ? 'cdn_fallback' : 'cdn'
    );
  }

  /** Retries the chunks that fail to load from the CDN with the ones served by Kibana. */
  public retryChunksFromKibana() {
    const { webpackRuntime } = this;
    if (!webpackRuntime || this.source$.getValue() !== 'cdn') {
      return;
    }
    const loadChunk = webpackRuntime.getChunkLoader();
    webpackRuntime.setChunkLoader(async (chunkId) => {
      try {
        return await loadChunk(chunkId);
      } catch (error) {
        const { request } = error as ChunkLoadError;
        if (!request || !this.isCdnUrl(request)) {
          throw error;
        }
        this.fallBackToKibana(request);
        return loadChunk(chunkId);
      }
    });
  }

  /** Loads the asset at `url`, retrying with `fallbackUrl` when it fails to load from the CDN. */
  public async load<T>(
    url: string,
    fallbackUrl: string | undefined,
    loader: (assetUrl: string) => Promise<T>
  ): Promise<T> {
    try {
      return await loader(url);
    } catch (error) {
      if (!fallbackUrl || !this.isCdnUrl(url)) {
        throw error;
      }
      this.fallBackToKibana(url);
      return loader(fallbackUrl);
    }
  }

  public setup({ analytics, logger }: { analytics: AnalyticsServiceSetup; logger: Logger }) {
    this.logger = logger;
    this.logFallback();

    analytics.registerContextProvider({
      name: 'static assets',
      context$: this.source$.pipe(map((source) => ({ static_assets_source: source }))),
      schema: {
        static_assets_source: {
          type: 'keyword',
          _meta: {
            description:
              'Where the page loads its static assets from: `kibana` (no CDN is configured), `cdn`, or `cdn_fallback` (a CDN is configured, but Kibana serves them because the browser failed to load one from the CDN).',
          },
        },
      },
    });
  }

  private isCdnUrl(url: string): boolean {
    return this.cdn !== undefined && url.startsWith(`${this.cdn.hrefBase}/`);
  }

  private fallBackToKibana(failedUrl: string) {
    const { cdn, webpackRuntime } = this;
    if (!cdn || this.source$.getValue() !== 'cdn') {
      return;
    }

    if (webpackRuntime) {
      const publicPath = webpackRuntime.getPublicPath();
      if (publicPath.startsWith(`${cdn.hrefBase}/`)) {
        webpackRuntime.setPublicPath(
          `${cdn.fallbackHrefBase}${publicPath.slice(cdn.hrefBase.length)}`
        );
      }
    }

    const { name, path } = cdn.fallbackCookie;
    const secure = window.location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${name}=1; Path=${path}; SameSite=Lax${secure}`;

    this.failedUrl = failedUrl;
    this.source$.next('cdn_fallback');
    this.logFallback();
  }

  private logFallback() {
    if (this.logger && this.failedUrl) {
      this.logger.warn(
        `Failed to load ${this.failedUrl} from the CDN. Loading the static assets from Kibana for the rest of the session.`
      );
    }
  }
}
