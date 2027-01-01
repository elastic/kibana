/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { OpenApiDocument } from '../../emulator/schema/types';
import type { TenableScReferencePage } from '../convert/html/tenable_sc/convert_tenable_sc_reference';
import {
  convertTenableScReference,
  operationsOfPage,
  pageNameOf,
} from '../convert/html/tenable_sc/convert_tenable_sc_reference';
import { mapConcurrently } from './map_concurrently';

// Reference pages are small; a few at a time keeps the fetches quick without hammering the docs host.
const CONCURRENCY = 8;

export interface LoadTenableScReferenceOptions {
  /** The folder of the reference's pages, which `pages` are relative to. */
  readonly url: string;
  /** The pages of the resources the connector calls, such as `Scan.htm`. */
  readonly pages: readonly string[] | undefined;
  readonly fetchText: (url: string) => Promise<string>;
}

/**
 * Fetches the pages of the Tenable Security Center API reference that document the operations a
 * connector calls, and converts them to OpenAPI. Fails for a page that documents no operation
 * `TENABLE_SC_OPERATIONS` lists, as it would be converted to nothing.
 */
export const loadTenableScReference = async ({
  url,
  pages,
  fetchText,
}: LoadTenableScReferenceOptions): Promise<OpenApiDocument> => {
  if (pages === undefined || pages.length === 0) {
    throw new Error(
      `${url}: a tenable-sc-html source needs "pages", the reference pages of the resources the connector calls`
    );
  }
  const pageUrls = [...new Set(pages.map((page) => new URL(page, url).href))];
  const unknown = pageUrls.filter((pageUrl) => operationsOfPage(pageNameOf(pageUrl)).length === 0);
  if (unknown.length > 0) {
    throw new Error(
      `${unknown.join(', ')} documents no operation that TENABLE_SC_OPERATIONS lists; add its operations there`
    );
  }
  const fetched: TenableScReferencePage[] = await mapConcurrently(
    pageUrls,
    async (pageUrl) => ({ url: pageUrl, html: await fetchText(pageUrl) }),
    CONCURRENCY
  );
  return convertTenableScReference({ pages: fetched });
};
