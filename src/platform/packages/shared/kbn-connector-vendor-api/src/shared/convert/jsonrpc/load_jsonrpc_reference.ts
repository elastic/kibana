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
import type { ZabbixReferencePage } from './zabbix/convert_zabbix_reference';
import { convertZabbixReference } from './zabbix/convert_zabbix_reference';

export interface LoadJsonRpcReferenceOptions {
  readonly format: JsonRpcReferenceFormat;
  /** The reference the pages are relative to. */
  readonly url: string;
  /** The pages of the methods to convert, such as `host/get`. */
  readonly pages: readonly string[];
  readonly fetchText: (url: string) => Promise<string>;
}

/**
 * Fetches a JSON-RPC reference's method pages, and for Zabbix the object page of each method's
 * API, such as `host/object` for `host/get`, and converts them to OpenRPC.
 */
export const loadJsonRpcReference = async ({
  url,
  pages,
  fetchText,
}: LoadJsonRpcReferenceOptions): Promise<OpenRpcDocument> => {
  const base = url.endsWith('/') ? url : `${url}/`;
  const fetchPages = async (urls: readonly string[]): Promise<ZabbixReferencePage[]> => {
    const fetched: ZabbixReferencePage[] = [];
    // One page at a time, as a reader would fetch them.
    for (const page of urls) {
      fetched.push({ url: page, html: await fetchText(page) });
    }
    return fetched;
  };
  const methodUrls = pages.map((page) => new URL(page, base).href);
  // `object` beside `get`, as in `.../reference/host/object`.
  const objectUrls = [...new Set(methodUrls.map((page) => new URL('object', page).href))];
  return convertZabbixReference({
    methods: await fetchPages(methodUrls),
    objects: await fetchPages(objectUrls),
  });
};
