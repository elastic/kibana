/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { OpenRpcDocument } from '../../../emulator/protocols/jsonrpc/openrpc';
import type { JsonRpcReferenceFormat } from '../../common/manifest';
import { convertBitdefenderReference } from './bitdefender/convert_bitdefender_reference';
import { convertZabbixReference } from './zabbix/convert_zabbix_reference';

export interface LoadJsonRpcReferenceOptions {
  readonly format: JsonRpcReferenceFormat;
  /** The reference the pages are relative to. */
  readonly url: string;
  /** The pages of the methods to convert, such as `host/get`. */
  readonly pages: readonly string[];
  /** The URLs the methods are called at, which name the API version for Bitdefender. */
  readonly endpoints: readonly string[];
  readonly fetchText: (url: string) => Promise<string>;
}

interface FetchedPage {
  readonly url: string;
  readonly html: string;
}

// One page at a time, as a reader would fetch them.
const fetchPages = async (
  urls: readonly string[],
  fetchText: (url: string) => Promise<string>
): Promise<FetchedPage[]> => {
  const fetched: FetchedPage[] = [];
  for (const url of urls) {
    fetched.push({ url, html: await fetchText(url) });
  }
  return fetched;
};

// The version in a JSON-RPC endpoint such as `/api/v1.0/jsonrpc/network`.
const versionOf = (endpoints: readonly string[]): string => {
  const versions = new Set(endpoints.map((endpoint) => /\/v(\d+\.\d+)\//.exec(endpoint)?.[1]));
  const [version] = versions;
  if (versions.size !== 1 || version === undefined) {
    throw new Error(
      `A Bitdefender source's endpoints need one API version between them, as /v1.0/: ${endpoints.join(', ')}`
    );
  }
  return version;
};

/**
 * Fetches a JSON-RPC reference's method pages and converts them to OpenRPC. Zabbix's also needs
 * the object page of each method's API, such as `host/object` for `host/get`; Bitdefender's
 * documents a method's versions on its page, and the version is read from the endpoints.
 */
export const loadJsonRpcReference = async ({
  format,
  url,
  pages,
  endpoints,
  fetchText,
}: LoadJsonRpcReferenceOptions): Promise<OpenRpcDocument> => {
  const methodUrls = pages.map((page) => new URL(page, url).href);
  if (format === 'bitdefender-html') {
    return convertBitdefenderReference({
      pages: await fetchPages(methodUrls, fetchText),
      version: versionOf(endpoints),
    });
  }
  // `object` beside `get`, as in `.../reference/host/object`.
  const objectUrls = [...new Set(methodUrls.map((page) => new URL('object', page).href))];
  return convertZabbixReference({
    methods: await fetchPages(methodUrls, fetchText),
    objects: await fetchPages(objectUrls, fetchText),
  });
};
