/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { OperationRef } from './stored_responses';

/** How a cursor-paginated response says there are no more pages. */
export type PaginationEnd = 'empty_string' | 'null' | 'missing';

/** Where a request carries its pagination parameters; body parameters are paths into it. */
export type PaginationParameterLocation = 'query' | 'body' | 'header';

export interface CursorRequest {
  readonly cursorParam: string;
  readonly sizeParam?: string;
}

export interface OffsetRequest {
  readonly offsetParam: string;
  readonly sizeParam?: string;
}

export interface PageNumberRequest {
  readonly pageParam: string;
  readonly sizeParam?: string;
  /** The number of the first page; defaults to 1. */
  readonly firstPage?: number;
}

/** The query parameter a next-page URL sets to select the page. */
export type NextUrlRequest = CursorRequest | OffsetRequest | PageNumberRequest;

export interface Located {
  /** Defaults to `query`. */
  readonly in?: PaginationParameterLocation;
}

/**
 * How a vendor operation pages, as declared in the connector's manifest. Paths into bodies use
 * lodash syntax; keys containing dots are quoted, e.g. `["@odata.nextLink"]`. An empty
 * `itemsPath` means the body is the collection itself, which leaves no room in it for a next
 * cursor, URL or total: such operations page by offset, page number, `Link` header, or a cursor
 * in a header or in the last item.
 */
export type PaginationDescriptor =
  | {
      readonly style: 'cursor';
      readonly request: CursorRequest & Located;
      readonly response: {
        /**
         * Where the next cursor goes; defaults to `body`. With `header`, `nextPath` is a header
         * name. With `last_item`, `nextPath` is a path within the page's last item, whose value,
         * an array's elements joined with commas, is the next cursor, as with urlscan's `sort`.
         */
        readonly in?: 'body' | 'header' | 'last_item';
        readonly itemsPath: string;
        readonly nextPath: string;
        /** A boolean body field that is `true` while more pages follow, e.g. Stripe's `has_more`. */
        readonly hasMorePath?: string;
      };
      readonly end?: PaginationEnd;
      readonly defaultSize?: number;
    }
  | {
      readonly style: 'offset';
      readonly request: OffsetRequest & Located;
      readonly response: { readonly itemsPath: string; readonly totalPath?: string };
      readonly defaultSize?: number;
    }
  | {
      readonly style: 'page';
      readonly request: PageNumberRequest & Located;
      readonly response: { readonly itemsPath: string; readonly totalPath?: string };
      readonly defaultSize?: number;
    }
  | {
      /** The next page's URL is in a `Link: <url>; rel="next"` header, as on GitHub. */
      readonly style: 'link';
      readonly request: NextUrlRequest;
      readonly response: { readonly itemsPath: string };
      readonly defaultSize?: number;
    }
  | {
      /** The next page's URL is in the body, e.g. Microsoft Graph's `@odata.nextLink`. */
      readonly style: 'next_url';
      /**
       * Omitted when the URL is opaque, as Azure's `nextLink` is: clients follow it as given, so
       * the emulator selects the page with a query parameter of its own, `contract-emulator-page`.
       */
      readonly request?: NextUrlRequest;
      readonly response: { readonly itemsPath: string; readonly nextPath: string };
      readonly end?: 'null' | 'missing';
      readonly defaultSize?: number;
    };

export interface PaginatedOperation {
  readonly operation: OperationRef;
  readonly pagination: PaginationDescriptor;
}

export interface PaginationOptions {
  readonly pagination?: readonly PaginatedOperation[];
  /**
   * The number of items in every paginated operation's virtual collection. Defaults to the
   * number of recorded items, or 3 without recordings.
   */
  readonly collectionSize?: number;
}
