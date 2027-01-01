/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { OpenApiDocument } from '../../emulator/schema/types';
import type { ForescoutReferencePage } from '../convert/html/forescout/convert_forescout_reference';
import {
  convertForescoutReference,
  operationsOfPage,
  pageNameOf,
} from '../convert/html/forescout/convert_forescout_reference';
import { FORESCOUT_ERROR_PAGE } from '../convert/html/forescout/forescout_operations';
import { mapConcurrently } from './map_concurrently';

// Reference pages are small; a few at a time keeps the fetches quick without hammering the docs host.
const CONCURRENCY = 8;

export interface LoadForescoutReferenceOptions {
  /** The folder of the guide's pages, which `pages` are relative to. */
  readonly url: string;
  /** The pages of the operations the connector calls, such as `endpoints.htm`. */
  readonly pages: readonly string[] | undefined;
  readonly fetchText: (url: string) => Promise<string>;
}

/**
 * Fetches the pages of the Forescout Web API plugin guide that document the operations a connector
 * calls, and the error table every operation takes its errors from, and converts them to OpenAPI.
 * Fails for a page that documents no operation `FORESCOUT_OPERATIONS` lists, as it would be
 * converted to nothing.
 */
export const loadForescoutReference = async ({
  url,
  pages,
  fetchText,
}: LoadForescoutReferenceOptions): Promise<OpenApiDocument> => {
  if (pages === undefined || pages.length === 0) {
    throw new Error(
      `${url}: a forescout-webapi-html source needs "pages", the guide's pages of the operations the connector calls`
    );
  }
  const pageUrls = [...new Set(pages.map((page) => new URL(page, url).href))];
  const unknown = pageUrls.filter(
    (pageUrl) =>
      pageNameOf(pageUrl) !== FORESCOUT_ERROR_PAGE &&
      operationsOfPage(pageNameOf(pageUrl)).length === 0
  );
  if (unknown.length > 0) {
    throw new Error(
      `${unknown.join(', ')} documents no operation that FORESCOUT_OPERATIONS lists; add its operations there`
    );
  }
  const errorPageUrl = new URL(FORESCOUT_ERROR_PAGE, url).href;
  const fetched: ForescoutReferencePage[] = await mapConcurrently(
    [...new Set([...pageUrls, errorPageUrl])],
    async (pageUrl) => ({ url: pageUrl, html: await fetchText(pageUrl) }),
    CONCURRENCY
  );
  return convertForescoutReference({ pages: fetched });
};
