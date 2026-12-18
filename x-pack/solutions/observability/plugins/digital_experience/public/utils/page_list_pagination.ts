/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

interface TablePagination {
  initialPageSize: number;
  pageSizeOptions: number[];
}

const PAGE_SIZE = 10;

const PAGE_SIZE_OPTIONS = [PAGE_SIZE, 25, 50];

/**
 * The paging of a list of pages, ten at a time; none while the rows fit on the first page, so a
 * short list has no footer to read past.
 */
export const pageListPagination = (rows: number): TablePagination | false =>
  rows > PAGE_SIZE ? { initialPageSize: PAGE_SIZE, pageSizeOptions: PAGE_SIZE_OPTIONS } : false;

/** The page of a list of pages an `EuiBasicTable` shows: the index and size it was set to. */
export interface PageListPage {
  pageIndex: number;
  pageSize: number;
}

export const FIRST_PAGE_LIST_PAGE: PageListPage = { pageIndex: 0, pageSize: PAGE_SIZE };

/**
 * The paging of a list of pages an `EuiBasicTable` shows, as `pageListPagination`, on `page` or the
 * last page when the list got shorter, with the rows of that page.
 */
export const pageListBasicPagination = <T>(
  rows: readonly T[],
  { pageIndex, pageSize }: PageListPage
) => {
  if (rows.length <= PAGE_SIZE) {
    return { pagination: undefined, pageRows: [...rows] };
  }
  const index = Math.min(pageIndex, Math.ceil(rows.length / pageSize) - 1);
  return {
    pagination: {
      pageIndex: index,
      pageSize,
      totalItemCount: rows.length,
      pageSizeOptions: PAGE_SIZE_OPTIONS,
    },
    pageRows: rows.slice(index * pageSize, (index + 1) * pageSize),
  };
};
