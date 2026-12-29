/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { EndpointExtractor } from '../extractors';
import { hostOfUrl } from './host_of_url';

const BASE_URL = /base\s+url[^<]{0,80}<code>\s*(https:\/\/[^<\s]+?)\s*<\/code>/gi;

/** The URL a docs page gives as its base URL, in a sentence like "The base URL ... is `https://...`". */
export const htmlBaseUrl: EndpointExtractor = (html) => {
  const hosts = [...html.matchAll(BASE_URL)].flatMap(([, url]) => {
    const host = hostOfUrl(url);
    return host ? [host] : [];
  });
  const unique = [...new Set(hosts)];
  return unique.length > 0
    ? { hosts: unique.map((host) => ({ key: host, host })) }
    : { error: 'No "base URL" with a <code> URL was found on the page.' };
};
