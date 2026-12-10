/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { firstValueFrom, type Observable } from 'rxjs';
import { analyticsServiceMock } from '@kbn/core-analytics-browser-mocks';
import { loggerMock } from '@kbn/logging-mocks';
import type { InjectedMetadataCdn } from '@kbn/core-injected-metadata-common-internal';
import { CdnFallback } from './cdn_fallback';
import type { ChunkLoader, WebpackRuntime } from './webpack_runtime';

const CDN = 'https://cdn.example.com/sha';
const KIBANA = '/base-path/sha';

const createCdn = (parts: Partial<InjectedMetadataCdn> = {}): InjectedMetadataCdn => ({
  hrefBase: CDN,
  fallbackHrefBase: KIBANA,
  // jsdom only exposes the cookies of its `http://localhost/` page
  fallbackCookie: { name: 'kbnCdnFallback', path: '/' },
  fallbackActive: false,
  ...parts,
});

const createChunkLoadError = (url: string) =>
  Object.assign(new Error(`Loading chunk failed. (${url})`), {
    name: 'ChunkLoadError',
    request: url,
  });

/** Mimics the bundler runtime: chunks load from the public path, and fail on the CDN when `cdnIsDown`. */
const createWebpackRuntime = ({ cdnIsDown }: { cdnIsDown: boolean }) => {
  let publicPath = `${CDN}/bundles/`;
  const requestedUrls: string[] = [];
  let chunkLoader: ChunkLoader = async (chunkId) => {
    const url = `${publicPath}chunks/${chunkId}.js`;
    requestedUrls.push(url);
    if (cdnIsDown && url.startsWith(CDN)) {
      throw createChunkLoadError(url);
    }
  };
  const runtime: WebpackRuntime = {
    getChunkLoader: () => chunkLoader,
    setChunkLoader: (loader) => {
      chunkLoader = loader;
    },
    getPublicPath: () => publicPath,
    setPublicPath: (path) => {
      publicPath = path;
    },
  };
  return { runtime, requestedUrls, loadChunk: (chunkId: string) => chunkLoader(chunkId) };
};

const getStaticAssetsSource = async (
  analytics: ReturnType<typeof analyticsServiceMock.createAnalyticsServiceSetup>
) => {
  const [[{ context$ }]] = analytics.registerContextProvider.mock.calls;
  return firstValueFrom(context$ as Observable<{ static_assets_source: string }>);
};

describe('CdnFallback', () => {
  beforeEach(() => {
    document.cookie = 'kbnCdnFallback=; Path=/; Max-Age=0';
  });

  describe('#retryChunksFromKibana', () => {
    it('retries the chunks that fail to load from the CDN from Kibana', async () => {
      const { runtime, requestedUrls, loadChunk } = createWebpackRuntime({ cdnIsDown: true });
      const cdnFallback = new CdnFallback(createCdn(), runtime);
      cdnFallback.retryChunksFromKibana();

      await loadChunk('lazy');
      await loadChunk('other');

      expect(requestedUrls).toEqual([
        `${CDN}/bundles/chunks/lazy.js`,
        `${KIBANA}/bundles/chunks/lazy.js`,
        `${KIBANA}/bundles/chunks/other.js`,
      ]);
      expect(runtime.getPublicPath()).toBe(`${KIBANA}/bundles/`);
    });

    it('remembers the fallback in a session cookie', async () => {
      const { runtime, loadChunk } = createWebpackRuntime({ cdnIsDown: true });
      const cdnFallback = new CdnFallback(createCdn(), runtime);
      cdnFallback.retryChunksFromKibana();

      await loadChunk('lazy');

      expect(document.cookie).toContain('kbnCdnFallback=1');
    });

    it('does not retry the chunks that load from the CDN', async () => {
      const { runtime, requestedUrls, loadChunk } = createWebpackRuntime({ cdnIsDown: false });
      const cdnFallback = new CdnFallback(createCdn(), runtime);
      cdnFallback.retryChunksFromKibana();

      await loadChunk('lazy');

      expect(requestedUrls).toEqual([`${CDN}/bundles/chunks/lazy.js`]);
      expect(document.cookie).not.toContain('kbnCdnFallback');
    });

    it('rethrows errors that are not about loading from the CDN', async () => {
      const { runtime } = createWebpackRuntime({ cdnIsDown: false });
      const error = createChunkLoadError(`${KIBANA}/bundles/chunks/lazy.js`);
      runtime.setChunkLoader(jest.fn().mockRejectedValue(error));
      const cdnFallback = new CdnFallback(createCdn(), runtime);
      cdnFallback.retryChunksFromKibana();

      await expect(runtime.getChunkLoader()('lazy')).rejects.toBe(error);
      expect(runtime.getPublicPath()).toBe(`${CDN}/bundles/`);
    });

    it('does not wrap the chunk loader when no CDN is configured', () => {
      const { runtime } = createWebpackRuntime({ cdnIsDown: false });
      const chunkLoader = runtime.getChunkLoader();
      new CdnFallback(undefined, runtime).retryChunksFromKibana();

      expect(runtime.getChunkLoader()).toBe(chunkLoader);
    });

    it('does not wrap the chunk loader when the page already loads from Kibana', () => {
      const { runtime } = createWebpackRuntime({ cdnIsDown: false });
      const chunkLoader = runtime.getChunkLoader();
      new CdnFallback(createCdn({ fallbackActive: true }), runtime).retryChunksFromKibana();

      expect(runtime.getChunkLoader()).toBe(chunkLoader);
    });

    it('does nothing when the module is not bundled', () => {
      expect(() => new CdnFallback(createCdn(), undefined).retryChunksFromKibana()).not.toThrow();
    });
  });

  describe('#load', () => {
    it('retries with the fallback URL when the asset fails to load from the CDN', async () => {
      const cdnFallback = new CdnFallback(createCdn(), undefined);
      const loader = jest
        .fn()
        .mockRejectedValueOnce(new Error('Translations request failed with status code: 404'))
        .mockResolvedValueOnce('translations');

      await expect(
        cdnFallback.load(`${CDN}/translations/fr-FR.json`, '/translations/fr-FR.json', loader)
      ).resolves.toBe('translations');
      expect(loader.mock.calls).toEqual([
        [`${CDN}/translations/fr-FR.json`],
        ['/translations/fr-FR.json'],
      ]);
      expect(document.cookie).toContain('kbnCdnFallback=1');
    });

    it('does not retry assets that are not loaded from the CDN', async () => {
      const cdnFallback = new CdnFallback(createCdn(), undefined);
      const error = new Error('failed');
      const loader = jest.fn().mockRejectedValue(error);

      await expect(
        cdnFallback.load('/translations/fr-FR.json', '/translations/fr-FR.json', loader)
      ).rejects.toBe(error);
      expect(loader).toHaveBeenCalledTimes(1);
    });

    it('does not retry when there is no fallback URL', async () => {
      const cdnFallback = new CdnFallback(createCdn(), undefined);
      const error = new Error('failed');
      const loader = jest.fn().mockRejectedValue(error);

      await expect(
        cdnFallback.load(`${CDN}/translations/fr-FR.json`, undefined, loader)
      ).rejects.toBe(error);
      expect(loader).toHaveBeenCalledTimes(1);
    });
  });

  describe('#setup', () => {
    it.each([
      ['kibana', undefined],
      ['cdn', createCdn()],
      ['cdn_fallback', createCdn({ fallbackActive: true })],
    ])('reports the static assets source as `%s`', async (source, cdn) => {
      const analytics = analyticsServiceMock.createAnalyticsServiceSetup();
      new CdnFallback(cdn, undefined).setup({ analytics, logger: loggerMock.create() });

      await expect(getStaticAssetsSource(analytics)).resolves.toEqual({
        static_assets_source: source,
      });
    });

    it('reports and logs the fallback that happened before setup', async () => {
      const analytics = analyticsServiceMock.createAnalyticsServiceSetup();
      const logger = loggerMock.create();
      const cdnFallback = new CdnFallback(createCdn(), undefined);
      await cdnFallback.load(
        `${CDN}/translations/fr-FR.json`,
        '/translations/fr-FR.json',
        jest.fn().mockRejectedValueOnce(new Error('failed')).mockResolvedValueOnce(undefined)
      );

      cdnFallback.setup({ analytics, logger });

      await expect(getStaticAssetsSource(analytics)).resolves.toEqual({
        static_assets_source: 'cdn_fallback',
      });
      expect(logger.warn).toHaveBeenCalledWith(
        `Failed to load ${CDN}/translations/fr-FR.json from the CDN. Loading the static assets from Kibana for the rest of the session.`
      );
    });

    it('logs the fallback that happens after setup', async () => {
      const logger = loggerMock.create();
      const { runtime, loadChunk } = createWebpackRuntime({ cdnIsDown: true });
      const cdnFallback = new CdnFallback(createCdn(), runtime);
      cdnFallback.retryChunksFromKibana();
      cdnFallback.setup({ analytics: analyticsServiceMock.createAnalyticsServiceSetup(), logger });
      expect(logger.warn).not.toHaveBeenCalled();

      await loadChunk('lazy');
      await loadChunk('other');

      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(
        `Failed to load ${CDN}/bundles/chunks/lazy.js from the CDN. Loading the static assets from Kibana for the rest of the session.`
      );
    });
  });
});
