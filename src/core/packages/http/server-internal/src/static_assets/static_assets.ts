/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { BasePath } from '../base_path_service';
import type { CdnConfig } from '../cdn_config';
import {
  suffixPathnameToPathname,
  suffixPathnameToURLPathname,
  removeSurroundingSlashes,
} from './util';

export interface InternalStaticAssets {
  getHrefBase(): string;
  /**
   * Returns true if a CDN has been configured and should be used to serve static assets.
   * Should only be used in scenarios where different behavior has to be used when CDN is enabled or not.
   *
   * @note The value may change at runtime, so avoid caching it.
   */
  isUsingCdn(): boolean;
  /**
   * Intended for use by server code rendering UI or generating links to static assets
   * that will ultimately be called from the browser and must respect settings like
   * serverBasePath
   */
  getPluginAssetHref(pluginName: string, assetPath: string): string;
  /**
   * Intended for use by server code wanting to register static assets against Kibana
   * as server paths
   */
  getPluginServerPath(pluginName: string, assetPath: string): string;
  /**
   * Similar to getPluginServerPath, but not plugin-scoped
   */
  prependServerPath(pathname: string): string;

  /**
   * Will append the given path segment to the configured public path.
   *
   * @note This could return a path or full URL depending on whether a CDN is configured.
   */
  prependPublicUrl(pathname: string): string;

  /**
   * Enables or disables serving the static assets from the configured CDN.
   * It has no effect when no CDN is configured.
   */
  setCdnEnabled(enabled: boolean): void;
}

/** @internal */
export interface StaticAssetsParams {
  basePath: BasePath;
  cdnConfig: CdnConfig;
  shaDigest: string;
}

/**
 * Convention is for trailing slashes in pathnames are stripped.
 */
export class StaticAssets implements InternalStaticAssets {
  private readonly serverHrefBase: string;
  private readonly cdnHrefBase?: string;
  private readonly assetsServerPathBase: string;
  /**
   * Whether the configured CDN should be used. Until it's explicitly enabled, assets are served
   * from the Kibana server, which can always serve them.
   */
  private cdnEnabled = false;

  constructor({ basePath, cdnConfig, shaDigest }: StaticAssetsParams) {
    const cdnBaseHref = cdnConfig.baseHref;
    if (cdnBaseHref) {
      this.cdnHrefBase = suffixPathnameToURLPathname(cdnBaseHref, shaDigest);
    }
    this.serverHrefBase = suffixPathnameToPathname(basePath.serverBasePath, shaDigest);
    this.assetsServerPathBase = `/${shaDigest}`;
  }

  public setCdnEnabled(enabled: boolean) {
    this.cdnEnabled = enabled;
  }

  public isUsingCdn() {
    return this.cdnEnabled && this.cdnHrefBase !== undefined;
  }

  /**
   * Returns a href (hypertext reference) intended to be used as the base for constructing
   * other hrefs to static assets.
   */
  public getHrefBase(): string {
    const { cdnEnabled, cdnHrefBase, serverHrefBase } = this;
    return cdnEnabled && cdnHrefBase !== undefined ? cdnHrefBase : serverHrefBase;
  }

  public getPluginAssetHref(pluginName: string, assetPath: string): string {
    if (assetPath.startsWith('/')) {
      assetPath = assetPath.slice(1);
    }
    return `${this.getHrefBase()}/plugins/${pluginName}/assets/${removeSurroundingSlashes(
      assetPath
    )}`;
  }

  public prependServerPath(path: string): string {
    return `${this.assetsServerPathBase}/${removeSurroundingSlashes(path)}`;
  }

  public prependPublicUrl(pathname: string): string {
    if (this.isUsingCdn()) {
      return suffixPathnameToURLPathname(this.getHrefBase(), pathname);
    }
    return suffixPathnameToPathname(this.getHrefBase(), pathname);
  }

  public getPluginServerPath(pluginName: string, assetPath: string): string {
    return `${this.assetsServerPathBase}/plugins/${pluginName}/assets/${removeSurroundingSlashes(
      assetPath
    )}`;
  }
}
