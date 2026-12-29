/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { OpenApiDocument } from '../../emulator/schema/types';
import type { QualysReferencePage } from '../convert/html/qualys/convert_qualys_reference';
import {
  convertQualysReference,
  operationsOfPage,
  pageNameOf,
  parameterPageLinksOf,
} from '../convert/html/qualys/convert_qualys_reference';
import { mapConcurrently } from './map_concurrently';

// Reference pages are small; a few at a time keeps the fetches quick without hammering the docs host.
const CONCURRENCY = 8;

export interface LoadQualysReferenceOptions {
  /** The folder of the reference's pages, which `pages` are relative to. */
  readonly url: string;
  /** The pages of the operations the connector calls, such as `qapi-scan/vm_scans/list_vm_scans.htm`. */
  readonly pages: readonly string[] | undefined;
  readonly fetchText: (url: string) => Promise<string>;
}

const fetchPages = (
  urls: readonly string[],
  fetchText: (url: string) => Promise<string>
): Promise<QualysReferencePage[]> =>
  mapConcurrently(urls, async (url) => ({ url, html: await fetchText(url) }), CONCURRENCY);

/**
 * Fetches the pages of the Qualys VM and PA API reference that document the operations a connector
 * calls, and the pages of parameters they link to, and converts them to OpenAPI. Fails for a page
 * that documents no operation `QUALYS_OPERATIONS` lists, as it would be converted to nothing.
 */
export const loadQualysReference = async ({
  url,
  pages,
  fetchText,
}: LoadQualysReferenceOptions): Promise<OpenApiDocument> => {
  if (pages === undefined || pages.length === 0) {
    throw new Error(
      `${url}: a qualys-reference-html source needs "pages", the reference pages of the operations the connector calls`
    );
  }
  const pageUrls = [...new Set(pages.map((page) => new URL(page, url).href))];
  const unknown = pageUrls.filter((pageUrl) => operationsOfPage(pageNameOf(pageUrl)).length === 0);
  if (unknown.length > 0) {
    throw new Error(
      `${unknown.join(', ')} documents no operation that QUALYS_OPERATIONS lists; add its operations there`
    );
  }
  const operationPages = await fetchPages(pageUrls, fetchText);
  const parameterUrls = [
    ...new Set(
      operationPages.flatMap(({ url: pageUrl, html }) =>
        parameterPageLinksOf(html).flatMap((href) => {
          // A link in a fetched page is not trusted to leave the reference: another origin, or
          // `file:`, is not followed.
          const link = new URL(href, pageUrl);
          return link.origin === new URL(pageUrl).origin && /param[^/]*\.htm$/i.test(link.pathname)
            ? [link.href]
            : [];
        })
      )
    ),
  ].filter((parameterUrl) => !pageUrls.includes(parameterUrl));
  return convertQualysReference({
    pages: [...operationPages, ...(await fetchPages(parameterUrls, fetchText))],
  });
};
