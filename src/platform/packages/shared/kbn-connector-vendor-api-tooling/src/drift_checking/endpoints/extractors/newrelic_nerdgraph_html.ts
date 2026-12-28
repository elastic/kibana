/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { EndpointExtractor, VendorHost } from '../extractors';
import { hostOfUrl } from './host_of_url';

/**
 * The New Relic NerdGraph introduction page: a list with one item per data center region, such as
 * `<li>EU region: <code>https://api.eu.newrelic.com/graphql</code></li>`. Each region is an option
 * named by its lower-case label (us, eu, jp).
 */
export const newrelicNerdgraphHtml: EndpointExtractor = (html) => {
  const hosts: VendorHost[] = [
    ...html.matchAll(
      /<li>\s*([A-Za-z]{2,3})\s+region[^<:]*:\s*<code>\s*(https:\/\/[^<\s]+)\s*<\/code>/gi
    ),
  ].flatMap(([, region, url]) => {
    const host = hostOfUrl(url);
    return host ? [{ key: region.toLowerCase(), host }] : [];
  });
  return hosts.length > 0
    ? { hosts }
    : { error: 'No "<region> region: <code>https://…</code>" list items were found on the page.' };
};
