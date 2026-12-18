/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { WebCrawlFileExtension } from '../../common/constants';
import { WEB_CRAWL_FILE_EXTENSIONS } from '../../common/constants';

const MAX_URL_LENGTH = 2048;
// Deeper paths and longer queries are mostly URL traps like calendars and faceted listings
const MAX_URL_SEGMENTS = 16;
const MAX_URL_PARAMS = 10;
export const MAX_LINKS_PER_PAGE = 2000;
const LINK_TARGET_OPEN = '](';

const SKIPPED_EXTENSIONS = new Set([
  '7z',
  'avi',
  'bmp',
  'css',
  'csv',
  'dmg',
  'doc',
  'docx',
  'exe',
  'gif',
  'gz',
  'ico',
  'jpeg',
  'jpg',
  'js',
  'json',
  'mov',
  'mp3',
  'mp4',
  'pdf',
  'png',
  'ppt',
  'pptx',
  'rss',
  'svg',
  'tar',
  'tgz',
  'webm',
  'webp',
  'woff',
  'woff2',
  'xls',
  'xlsx',
  'xml',
  'zip',
]);

const getPathSegments = (pathname: string): string[] =>
  pathname.split('/').filter((segment) => segment !== '');

const parseUrl = (
  rawUrl: string,
  baseUrl: string | undefined,
  isDiscovered: boolean
): URL | null => {
  if (rawUrl.length > MAX_URL_LENGTH) {
    return null;
  }

  let url: URL;
  try {
    url = new URL(rawUrl, baseUrl);
  } catch {
    return null;
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return null;
  }

  if (
    isDiscovered &&
    (getPathSegments(url.pathname).length > MAX_URL_SEGMENTS ||
      (url.search !== '' && url.searchParams.size > MAX_URL_PARAMS))
  ) {
    return null;
  }

  // Each of these assignments serializes the URL again, so skip the ones that change nothing
  if (url.hash !== '' || url.href.endsWith('#')) {
    url.hash = '';
  }
  if (url.username !== '' || url.password !== '') {
    url.username = '';
    url.password = '';
  }

  return url.href.length > MAX_URL_LENGTH ? null : url;
};

/**
 * Returns an absolute http(s) URL without fragment or credentials, or `null` if we can't crawl it.
 * Discovered links also have to pass the URL trap limits; URLs the user entered don't.
 */
export const normalizeUrl = (
  rawUrl: string,
  baseUrl?: string,
  { isDiscovered = true }: { isDiscovered?: boolean } = {}
): string | null => parseUrl(rawUrl, baseUrl, isDiscovered)?.href ?? null;

const toSiteKey = (hostname: string): string => hostname.replace(/^www\./, '');

/** `www.example.com` and `example.com` are the same site */
export const getSiteKey = (url: string): string => toSiteKey(new URL(url).hostname);

/** The http/https and trailing-slash variants of a URL are the same page */
export const getPageKey = (url: string): string => {
  const { host, pathname, search } = new URL(url);
  return `${host}${pathname.endsWith('/') ? pathname.slice(0, -1) : pathname}${search}`;
};

export interface UrlFields {
  url_scheme: string;
  url_host: string;
  url_port: number;
  url_path: string;
  url_path_dir1?: string;
  url_path_dir2?: string;
  url_path_dir3?: string;
}

const DEFAULT_PORTS: Record<string, number> = { 'http:': 80, 'https:': 443 };

export const getUrlFields = (url: string): UrlFields => {
  const { protocol, hostname, port, pathname } = new URL(url);
  const [dir1, dir2, dir3] = getPathSegments(pathname);
  return {
    url_scheme: protocol.slice(0, -1),
    url_host: hostname,
    url_port: port === '' ? (DEFAULT_PORTS[protocol] ?? 0) : Number(port),
    url_path: pathname,
    url_path_dir1: dir1,
    url_path_dir2: dir2,
    url_path_dir3: dir3,
  };
};

const SUPPORTED_FILE_EXTENSIONS: ReadonlySet<string> = new Set(WEB_CRAWL_FILE_EXTENSIONS);
const isSupportedFileExtension = (extension: string): extension is WebCrawlFileExtension =>
  SUPPORTED_FILE_EXTENSIONS.has(extension);

/** Returns `null` if any extension isn't supported */
export const normalizeFileExtensions = (
  extensions: string[] = []
): WebCrawlFileExtension[] | null => {
  const normalized = new Set<WebCrawlFileExtension>();
  for (const rawExtension of extensions) {
    const extension = rawExtension.trim().toLowerCase().replace(/^\./, '');
    if (!isSupportedFileExtension(extension)) {
      return null;
    }
    normalized.add(extension);
  }
  return [...normalized];
};

const hasSkippedExtension = (pathname: string, fileExtensions: readonly string[]): boolean => {
  const lastSegment = pathname.slice(pathname.lastIndexOf('/') + 1);
  const dotIndex = lastSegment.lastIndexOf('.');
  if (dotIndex === -1) {
    return false;
  }
  const extension = lastSegment.slice(dotIndex + 1).toLowerCase();
  return SKIPPED_EXTENSIONS.has(extension) && !fileExtensions.includes(extension);
};

const isWhitespace = (char: string): boolean =>
  char === ' ' || char === '\n' || char === '\t' || char === '\r';

const isLinkTargetEnd = (char: string, openParentheses: number): boolean =>
  isWhitespace(char) || (char === ')' && openParentheses === 0);

const MAX_LINK_LABEL_LENGTH = 1000;

/** Whether the `](` at `closeIndex` ends the label of an image, `![label](target)` */
const isImageLabel = (markdown: string, closeIndex: number): boolean => {
  let nestedBrackets = 0;
  const scanLimit = Math.max(0, closeIndex - MAX_LINK_LABEL_LENGTH);
  for (let index = closeIndex - 1; index >= scanLimit; index--) {
    const char = markdown[index];
    if (char === ']') {
      nestedBrackets++;
    } else if (char === '[') {
      if (nestedBrackets === 0) {
        return markdown[index - 1] === '!';
      }
      nestedBrackets--;
    }
  }
  return false;
};

/**
 * Yields the raw target of every markdown link, and of every image unless `skipImages` is set.
 *
 * Uses a forward-only cursor so it stays linear on any input. Handles balanced parentheses and
 * `<angle bracket>` targets.
 */
export function* iterateLinkTargets(
  markdown: string,
  { skipImages = false }: { skipImages?: boolean } = {}
): Generator<string> {
  let cursor = 0;

  while (true) {
    const openIndex = markdown.indexOf(LINK_TARGET_OPEN, cursor);
    if (openIndex === -1) {
      return;
    }

    const isBracketed = markdown[openIndex + LINK_TARGET_OPEN.length] === '<';
    const targetStart = openIndex + LINK_TARGET_OPEN.length + (isBracketed ? 1 : 0);
    const scanLimit = Math.min(markdown.length, targetStart + MAX_URL_LENGTH);
    let targetEnd = targetStart;
    let openParentheses = 0;
    for (; targetEnd < scanLimit; targetEnd++) {
      const char = markdown[targetEnd];
      if (isBracketed ? char === '>' || char === '\n' : isLinkTargetEnd(char, openParentheses)) {
        break;
      }
      if (char === '(') {
        openParentheses++;
      } else if (char === ')') {
        openParentheses--;
      }
    }
    cursor = targetEnd;

    const isClosed = !isBracketed || markdown[targetEnd] === '>';
    if (
      isClosed &&
      targetEnd !== scanLimit &&
      targetEnd !== targetStart &&
      !(skipImages && isImageLabel(markdown, openIndex))
    ) {
      yield markdown.slice(targetStart, targetEnd);
    }
  }
}

/**
 * Whether a URL is a page of this site. Files only count if their extension is in `fileExtensions`.
 */
const isSameSitePageUrl = (
  { hostname, pathname }: URL,
  siteKey: string,
  fileExtensions: readonly string[]
): boolean => toSiteKey(hostname) === siteKey && !hasSkippedExtension(pathname, fileExtensions);

export const isSameSitePage = (
  url: string,
  siteKey: string,
  fileExtensions: readonly string[] = []
): boolean => isSameSitePageUrl(new URL(url), siteKey, fileExtensions);

/**
 * Yields the same-site page links among the targets, each once and at most `MAX_LINKS_PER_PAGE`.
 * Lazy, so a caller that stops early doesn't pay for parsing the rest.
 */
export function* iterateLinks(
  targets: Iterable<string>,
  pageUrl: string,
  fileExtensions: readonly string[] = []
): Generator<string> {
  const siteKey = getSiteKey(pageUrl);
  const links = new Set<string>();

  for (const target of targets) {
    if (links.size >= MAX_LINKS_PER_PAGE) {
      return;
    }
    const url = parseUrl(target, pageUrl, true);
    if (url && !links.has(url.href) && isSameSitePageUrl(url, siteKey, fileExtensions)) {
      links.add(url.href);
      yield url.href;
    }
  }
}

/** Collects the same-site page links of a markdown document. */
export const extractLinks = (
  markdown: string,
  pageUrl: string,
  fileExtensions: readonly string[] = []
): string[] => [...iterateLinks(iterateLinkTargets(markdown), pageUrl, fileExtensions)];
