/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parseSpecText } from '../../shared/spec/parse_spec_text';
import { isRecord } from '../../emulator/schema/schema_walk';
import { awsRegions } from './extractors/aws_regions';
import { datadogSites } from './extractors/datadog_sites';
import { googleDiscoveryRoot } from './extractors/google_discovery_root';
import { htmlBaseUrl } from './extractors/html_base_url';
import { microsoftDefenderHtml } from './extractors/microsoft_defender_html';
import { microsoftGraphDeploymentsHtml } from './extractors/microsoft_graph_deployments_html';
import { newrelicNerdgraphHtml } from './extractors/newrelic_nerdgraph_html';
import { openapiServersDescribed } from './extractors/openapi_servers_described';
import { swagger2Host } from './extractors/swagger2_host';

/** A host a vendor publishes, with the name it gives it (a platform id) when it has one. */
export interface VendorHost {
  readonly key: string;
  readonly host: string;
}

/** Values the vendor publishes for a variable of the file, such as the regions of a cloud. */
export interface VendorValues {
  readonly variable: string;
  readonly values: readonly string[];
}

export type Extraction =
  | { readonly hosts: readonly VendorHost[]; readonly values?: readonly VendorValues[] }
  | { readonly error: string };

/** Reads the hosts out of the page or document a connector's `endpoints.json` names as its source. */
export type EndpointExtractor = (text: string) => Extraction;

const textOf = (html: string): string =>
  html
    .replace(/<[^>]*>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .trim();

const cellsOf = (row: string, tag: 'td' | 'th'): string[] =>
  [...row.matchAll(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'gi'))].map(([, cell]) =>
    textOf(cell)
  );

const hostOfUrl = (value: string): string | undefined => {
  try {
    // A placeholder such as qualysapi.<customer_base_url> is not a host.
    const { hostname } = new URL(value);
    return /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i.test(hostname) ? hostname.toLowerCase() : undefined;
  } catch {
    return undefined;
  }
};

/**
 * The Qualys platform identification page: a table with the platform in its first column and
 * the API server URL in the column headed "API Server URL".
 */
const qualysHtml: EndpointExtractor = (html) => {
  const tables = [...html.matchAll(/<table\b[\s\S]*?<\/table>/gi)].map(([table]) => table);
  for (const table of tables) {
    const rows = [...table.matchAll(/<tr\b[\s\S]*?<\/tr>/gi)].map(([row]) => row);
    const column = cellsOf(rows[0] ?? '', 'th').findIndex((cell) => /api server url/i.test(cell));
    if (column < 0) continue;
    const hosts = rows.slice(1).flatMap((row) => {
      const cells = cellsOf(row, 'td');
      const host = hostOfUrl(cells[column] ?? '');
      return cells[0] && host ? [{ key: cells[0], host }] : [];
    });
    if (hosts.length > 0) return { hosts };
  }
  return { error: 'No table with an "API Server URL" column and rows was found on the page.' };
};

/** The `servers` of an OpenAPI document, as hosts; a templated server URL is skipped. */
const openapiServers: EndpointExtractor = (text) => {
  let document: unknown;
  try {
    document = parseSpecText(text);
  } catch (error) {
    return { error: `The document didn't parse: ${(error as Error).message}` };
  }
  const servers = isRecord(document) && Array.isArray(document.servers) ? document.servers : [];
  const hosts = servers.flatMap((server): VendorHost[] => {
    const url = isRecord(server) && typeof server.url === 'string' ? server.url : undefined;
    const host = url && !url.includes('{') ? hostOfUrl(url) : undefined;
    return host ? [{ key: host, host }] : [];
  });
  return hosts.length > 0
    ? { hosts }
    : { error: 'The document names no server with a fixed host.' };
};

export const ENDPOINT_EXTRACTORS: Readonly<Record<string, EndpointExtractor>> = {
  'qualys-html': qualysHtml,
  'openapi-servers': openapiServers,
  'aws-regions': awsRegions,
  'datadog-sites': datadogSites,
  'google-discovery-root': googleDiscoveryRoot,
  'html-base-url': htmlBaseUrl,
  'microsoft-defender-html': microsoftDefenderHtml,
  'microsoft-graph-deployments-html': microsoftGraphDeploymentsHtml,
  'newrelic-nerdgraph-html': newrelicNerdgraphHtml,
  'openapi-servers-described': openapiServersDescribed,
  'swagger2-host': swagger2Host,
};
