/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parseSpecText } from '../../../shared/spec/parse_spec_text';
import { isRecord } from '../../../emulator/schema/schema_walk';
import type { EndpointExtractor, VendorHost } from '../extractors';
import { hostOfUrl } from './host_of_url';

/**
 * The `servers` of an OpenAPI document, named by their lower-case `description` (such as `us` or
 * `eu`), for files that list the vendor's regions as options under those names. Servers without a
 * description or with a templated URL are skipped.
 */
export const openapiServersDescribed: EndpointExtractor = (text) => {
  let document: unknown;
  try {
    document = parseSpecText(text);
  } catch (error) {
    return { error: `The document didn't parse: ${(error as Error).message}` };
  }
  const servers = isRecord(document) && Array.isArray(document.servers) ? document.servers : [];
  const hosts = servers.flatMap((server): VendorHost[] => {
    if (!isRecord(server) || typeof server.url !== 'string' || server.url.includes('{')) return [];
    const host = hostOfUrl(server.url);
    const key =
      typeof server.description === 'string' ? server.description.trim().toLowerCase() : '';
    return host && key ? [{ key, host }] : [];
  });
  return hosts.length > 0
    ? { hosts }
    : { error: 'The document names no described server with a fixed host.' };
};
