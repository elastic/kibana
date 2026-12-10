/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { KibanaRequest } from '@kbn/core-http-server';
import type { InternalStaticAssets } from '@kbn/core-http-server-internal';
import type { InjectedMetadataCdn } from '@kbn/core-injected-metadata-common-internal';
import { getHeader, readCookie } from './resolve_locale';

/**
 * Session cookie the browser sets when it fails to load a static asset from the CDN.
 * While present, Kibana renders pages with the static assets it serves itself.
 */
export const CDN_FALLBACK_COOKIE_NAME = 'kbnCdnFallback';

export type CdnStaticAssets = Pick<
  InternalStaticAssets,
  'getHrefBase' | 'getKibanaHrefBase' | 'isUsingCdn'
>;

/** Returns the CDN state for the request, or `undefined` when no CDN is configured. */
export const getCdnState = ({
  staticAssets,
  serverBasePath,
  request,
}: {
  staticAssets: CdnStaticAssets;
  serverBasePath: string;
  request: KibanaRequest;
}): InjectedMetadataCdn | undefined => {
  if (!staticAssets.isUsingCdn()) {
    return undefined;
  }
  return {
    hrefBase: staticAssets.getHrefBase(),
    fallbackHrefBase: staticAssets.getKibanaHrefBase(),
    fallbackCookie: { name: CDN_FALLBACK_COOKIE_NAME, path: serverBasePath || '/' },
    fallbackActive: readCookie(getHeader(request, 'cookie'), CDN_FALLBACK_COOKIE_NAME) === '1',
  };
};

/** Returns the href base the page should load its static assets from. */
export const getAssetsHrefBase = (
  staticAssets: CdnStaticAssets,
  cdn: InjectedMetadataCdn | undefined
): string => {
  if (!cdn) {
    return staticAssets.getHrefBase();
  }
  return cdn.fallbackActive ? cdn.fallbackHrefBase : cdn.hrefBase;
};
