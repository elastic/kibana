/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { OpenApiDocument } from '../../emulator/schema/types';
import type { LearnReferencePage } from '../convert/markdown/learn/convert_learn_reference';
import {
  convertLearnReference,
  entityPagesOf,
  learnReferenceOf,
  operationsOfPage,
} from '../convert/markdown/learn/convert_learn_reference';
import { mapConcurrently } from './map_concurrently';

// Reference pages are small; a few at a time keeps the fetches quick without hammering the docs host.
const CONCURRENCY = 8;

export interface LoadLearnReferenceOptions {
  /** The folder of the reference's pages, such as `https://learn.microsoft.com/en-us/defender-endpoint/api/`. */
  readonly url: string;
  /** The pages of the operations the connector calls, relative to `url`, such as `get-machines`. */
  readonly pages: readonly string[] | undefined;
  readonly fetchText: (url: string) => Promise<string>;
}

/**
 * The URL that serves a page as Markdown. Learn answers `Accept: text/markdown` with the page's
 * Markdown, and the `accept` query parameter the same way, which keeps every fetch a plain GET of a
 * URL, cached and reported by that URL.
 */
export const learnMarkdownUrlOf = (folder: string, page: string): string => {
  const url = new URL(page, folder);
  url.searchParams.set('accept', 'text/markdown');
  return url.href;
};

/** A page's path relative to the reference's folder; fails for one outside it. */
const pageNameOf = (folder: string, page: string): string => {
  const base = new URL(folder);
  const { origin, pathname } = new URL(page, base);
  if (origin !== base.origin || !pathname.startsWith(base.pathname)) {
    throw new Error(`${page} is not a page of the reference at ${folder}`);
  }
  return decodeURIComponent(pathname.slice(base.pathname.length));
};

/**
 * Fetches the pages of a Microsoft Learn API reference that document the operations a connector
 * calls, and the entity pages they use, as Markdown, and converts them to OpenAPI. Fails for a page
 * that documents no operation `LEARN_REFERENCES` lists, as it would be converted to nothing.
 */
export const loadLearnReference = async ({
  url,
  pages,
  fetchText,
}: LoadLearnReferenceOptions): Promise<OpenApiDocument> => {
  if (pages === undefined || pages.length === 0) {
    throw new Error(
      `${url}: a learn-markdown source needs "pages", the reference pages of the operations the connector calls`
    );
  }
  const reference = learnReferenceOf(url);
  const names = [...new Set(pages.map((page) => pageNameOf(url, page)))];
  const unknown = names.filter((name) => operationsOfPage(reference, name).length === 0);
  if (unknown.length > 0) {
    throw new Error(
      `${unknown.join(', ')} documents no operation that LEARN_REFERENCES lists for ${
        reference.folder
      }; add its operations there`
    );
  }
  const fetchPages = (pageNames: readonly string[]): Promise<LearnReferencePage[]> =>
    mapConcurrently(
      pageNames,
      async (name) => ({ name, markdown: await fetchText(learnMarkdownUrlOf(url, name)) }),
      CONCURRENCY
    );
  const operationPages = await fetchPages(names);
  const entityPages = await fetchPages(
    entityPagesOf(reference, operationPages).filter((name) => !names.includes(name))
  );
  return convertLearnReference({ reference, pages: [...operationPages, ...entityPages] });
};
