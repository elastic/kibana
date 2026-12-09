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
