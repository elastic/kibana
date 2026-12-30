/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  WEB_CRAWL_MAX_PATH_RULES,
  WEB_CRAWL_MAX_PATH_RULE_LENGTH,
  WEB_CRAWL_MAX_URL_LENGTH,
} from '../common/constants';

export const isIntegerInRange = (value: number, min: number, max: number): boolean =>
  Number.isInteger(value) && value >= min && value <= max;

/** Trims the URL and adds https:// when it has no scheme */
export const toCrawlUrl = (value: string): string => {
  const url = value.trim();
  return url === '' || /^[a-z][a-z\d+.-]*:\/\//i.test(url) ? url : `https://${url}`;
};

export const isCrawlableUrl = (value: string): boolean => {
  try {
    const { protocol } = new URL(value);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
};

export const parsePathPrefixes = (text: string): string[] => [
  ...new Set(text.split(/[\s,]+/).filter((path) => path !== '')),
];

export const arePathPrefixesValid = (paths: string[]): boolean =>
  paths.length <= WEB_CRAWL_MAX_PATH_RULES &&
  paths.every((path) => path.startsWith('/') && path.length <= WEB_CRAWL_MAX_PATH_RULE_LENGTH);

export const parseUrlList = (text: string): string[] => [
  ...new Set(
    text
      .split(/\s+/)
      .filter((url) => url !== '')
      .map(toCrawlUrl)
  ),
];

export const areUrlsValid = (urls: string[], maxCount: number): boolean =>
  urls.length <= maxCount &&
  urls.every((url) => url.length <= WEB_CRAWL_MAX_URL_LENGTH && isCrawlableUrl(url));
