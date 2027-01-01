/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isHtmlFormat, isMarkdownFormat, isMultiPageHtmlFormat } from '../common/manifest';
import type { LoadedVendorSpec, VendorSpecSource } from './load_vendor_spec';
import { loadVendorSpec } from './load_vendor_spec';
import type { LoadProtocolSpecOptions, ProtocolSpec } from './protocol_sources';
import { loadProtocolSpec } from './protocol_sources';

/** How vendor specs are loaded: fetched, parsed, bundled and converted to OpenAPI 3. */
export interface SpecLoaders {
  readonly vendor: (
    url: string,
    fetchText: (url: string) => Promise<string>,
    source?: VendorSpecSource
  ) => Promise<LoadedVendorSpec>;
  readonly protocol: (options: LoadProtocolSpecOptions) => Promise<ProtocolSpec>;
}

/** Loads every spec it is asked for. */
export const defaultSpecLoaders: SpecLoaders = {
  vendor: loadVendorSpec,
  protocol: loadProtocolSpec,
};

/**
 * Loads each spec once, by its URL and how it is read, and hands out a copy of it on every use, so
 * a caller that changes a document doesn't change it for the next one. For one run against one set
 * of documents: the `fetchText` of the first load of a spec is the one used.
 */
export const createSpecLoadersOnce = (): SpecLoaders => {
  const vendorSpecs = new Map<string, Promise<LoadedVendorSpec>>();
  const protocolSpecs = new Map<string, Promise<ProtocolSpec>>();
  return {
    vendor: async (url, fetchText, source = {}) => {
      // Only Markdown and HTML references are read by their format, and only those that fetch
      // pages (Markdown, Tenable.sc, Qualys and Microsoft Learn) by their pages; other formats are told from the document, so a load that names one shares the
      // entry of a load that doesn't.
      const { format, pages } = source;
      const readAs = isMarkdownFormat(format) || isHtmlFormat(format) ? format : null;
      const key = JSON.stringify([
        url,
        readAs,
        isMarkdownFormat(format) || isMultiPageHtmlFormat(format) ? (pages ?? null) : null,
      ]);
      const loaded = vendorSpecs.get(key) ?? loadVendorSpec(url, fetchText, source);
      vendorSpecs.set(key, loaded);
      return structuredClone(await loaded);
    },
    protocol: async (options) => {
      const { url, format, endpoints, tools, pages } = options;
      const key = JSON.stringify([url, format, endpoints, tools ?? null, pages ?? null]);
      const loaded = protocolSpecs.get(key) ?? loadProtocolSpec(options);
      protocolSpecs.set(key, loaded);
      return structuredClone(await loaded);
    },
  };
};
