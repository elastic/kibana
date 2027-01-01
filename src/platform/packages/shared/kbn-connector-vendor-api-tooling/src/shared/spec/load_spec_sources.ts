/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import type { OpenApiDocument } from '../../emulator/schema/types';
import type { HtmlSourceFormat, MarkdownSourceFormat, ProtocolFormat } from '../common/manifest';
import { isProtocolFormat, takesPages } from '../common/manifest';
import type { VendorApiLog } from '../common/vendor_api_files';
import { loadVendorSpec } from './load_vendor_spec';
import type { ProtocolSpec } from './protocol_sources';
import { loadProtocolSpec } from './protocol_sources';

const URL_WITH_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;

/** A `--source` value as a URL: URLs as given, file paths as `file:` URLs, so relative `$ref`s resolve. */
const toSourceUrl = (value: string): string =>
  URL_WITH_SCHEME.test(value) ? value : pathToFileURL(path.resolve(value)).href;

/** Reads `file:` URLs from disk and passes the others to `fetchText`. */
const readingFiles =
  (fetchText: (url: string) => Promise<string>) =>
  (url: string): Promise<string> =>
    url.startsWith('file:') ? fs.readFile(fileURLToPath(url), 'utf8') : fetchText(url);

export interface LoadSpecSourcesOptions {
  /** URL or file path of each spec, by source name. */
  readonly sources: Readonly<Record<string, string>>;
  /** Sources that are Markdown or HTML references, GraphQL, MCP or JSON-RPC, by name. */
  readonly formats?: Readonly<
    Record<string, MarkdownSourceFormat | HtmlSourceFormat | ProtocolFormat>
  >;
  /** Per Markdown reference, the URL prefixes of the pages to fetch. */
  readonly pages?: Readonly<Record<string, readonly string[]>>;
  /** Per GraphQL, MCP or JSON-RPC source, the URLs its server answers on. */
  readonly endpoints?: Readonly<Record<string, readonly string[]>>;
  /** Per MCP source, documents of its tools to read instead of the source. */
  readonly tools?: Readonly<Record<string, readonly string[]>>;
  readonly fetchText: (url: string) => Promise<string>;
  readonly log: VendorApiLog;
}

/**
 * Loads specs given by URL or file, in any format the emulator can serve, without a connector:
 * Google Discovery, Smithy, Swagger 2.0, Markdown and HTML references are converted to OpenAPI 3.
 */
export const loadSpecSources = async ({
  sources,
  formats = {},
  pages = {},
  endpoints = {},
  tools = {},
  fetchText,
  log,
}: LoadSpecSourcesOptions): Promise<Record<string, OpenApiDocument | ProtocolSpec>> => {
  for (const [flag, byName] of Object.entries({
    format: formats,
    pages,
    endpoint: endpoints,
    tool: tools,
  })) {
    const unknown = Object.keys(byName).find((name) => !(name in sources));
    if (unknown !== undefined) {
      throw new Error(`--${flag} names a source, but there is no --source ${unknown}`);
    }
  }
  const read = readingFiles(fetchText);
  const specs: Record<string, OpenApiDocument | ProtocolSpec> = {};
  for (const [name, value] of Object.entries(sources)) {
    const url = toSourceUrl(value);
    const format = formats[name];
    const sourceEndpoints = endpoints[name];
    if (isProtocolFormat(format) !== (sourceEndpoints !== undefined)) {
      throw new Error(
        `${name}: GraphQL, MCP and JSON-RPC sources, and only they, take --endpoint, the URLs their server answers on`
      );
    }
    if (tools[name] !== undefined && format !== 'mcp') {
      throw new Error(`${name}: --tool only applies to MCP sources`);
    }
    if (pages[name] !== undefined && !takesPages(format)) {
      throw new Error(
        `${name}: --pages only applies to Markdown, Tenable.sc, Qualys, Microsoft Learn and JSON-RPC references; pass --format`
      );
    }
    log.info(`Loading ${name} from ${url}`);
    specs[name] =
      isProtocolFormat(format) && sourceEndpoints !== undefined
        ? await loadProtocolSpec({
            url,
            fetchText: read,
            format,
            endpoints: sourceEndpoints,
            tools: tools[name],
            pages: pages[name],
          })
        : (await loadVendorSpec(url, read, { format, pages: pages[name] })).document;
  }
  return specs;
};
