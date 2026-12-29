/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parse } from 'yaml';
import { isRecord } from '../../../emulator/schema/schema_walk';
import type { EndpointExtractor, VendorHost } from '../extractors';

/**
 * The Datadog sites of its OpenAPI document: the `site` variable's enum of the templated
 * `https://{subdomain}.{site}` server, each as an option named by the site with the host `api.<site>`.
 */
export const datadogSites: EndpointExtractor = (text) => {
  let document: unknown;
  try {
    document = parse(text);
  } catch (error) {
    return { error: `The document didn't parse: ${(error as Error).message}` };
  }
  const servers = isRecord(document) && Array.isArray(document.servers) ? document.servers : [];
  const sites = servers.flatMap((server): string[] => {
    const variables = isRecord(server) && isRecord(server.variables) ? server.variables : {};
    const { site } = variables;
    return isRecord(site) && Array.isArray(site.enum)
      ? site.enum.filter((value): value is string => typeof value === 'string')
      : [];
  });
  const hosts: VendorHost[] = [...new Set(sites)].map((site) => ({
    key: site,
    host: `api.${site}`,
  }));
  return hosts.length > 0 ? { hosts } : { error: 'The document lists no `site` variable values.' };
};
