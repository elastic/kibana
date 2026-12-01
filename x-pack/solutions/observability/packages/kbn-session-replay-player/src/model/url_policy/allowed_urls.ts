/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export interface UrlAllowance {
  /**
   * Whether a URL may be fetched as a subresource that cannot run code (an image, media, a CSS
   * `url()`). Relative and protocol-relative URLs are never allowed: they would resolve against the
   * embedding page, which is Kibana. A `data:` URL is allowed when it holds an image, media or a font.
   */
  isAllowedImageUrl: (url: string) => boolean;
}

/**
 * Media types of `data:` URLs that are images, media or fonts. A `data:` URL of another type, such as
 * `text/html`, is a document, which a nested context would load.
 */
const SAFE_DATA_URL_MEDIA_TYPE =
  /^(?:(?:image|audio|video|font)\/[\w.+-]+|application\/(?:x-)?font-[\w.+-]+|application\/(?:vnd\.ms-fontobject|octet-stream))?$/i;

const isSafeDataUrl = (url: string): boolean => {
  const mediaType = /^data:([^;,]*)/i.exec(url)?.[1] ?? '';
  return SAFE_DATA_URL_MEDIA_TYPE.test(mediaType.trim());
};

const normalizeOrigins = (origins: readonly string[]): Set<string> => {
  const normalized = new Set<string>();
  for (const origin of origins) {
    try {
      normalized.add(new URL(origin).origin);
    } catch {
      // An origin that does not parse allows nothing.
    }
  }
  return normalized;
};

export const createUrlAllowance = (allowedOrigins: readonly string[] = []): UrlAllowance => {
  const origins = normalizeOrigins(allowedOrigins);

  return {
    isAllowedImageUrl: (url) => {
      const trimmed = url.trim();
      if (trimmed === '' || /^blob:/i.test(trimmed)) {
        return true;
      }
      if (/^data:/i.test(trimmed)) {
        return isSafeDataUrl(trimmed);
      }
      try {
        const parsed = new URL(trimmed);
        return (
          (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
          origins.has(parsed.origin)
        );
      } catch {
        return false;
      }
    },
  };
};
