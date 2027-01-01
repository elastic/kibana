/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEqual, omit } from 'lodash';
import type { UserActivityParams } from './types';

const PAGING_KEYS = ['showAll', 'perPage', 'page'];

/**
 * True when type, author, search, or source is applied. Uses committed params.
 */
export const hasActiveUserActivityFilter = (params: UserActivityParams): boolean =>
  Boolean(
    params.type !== 'all' || params.authors?.length || params.search || params.sources?.length
  );

/**
 * True when search, authors, or sources are set. Excludes type so stats can still page.
 */
export const hasNonTypeActivityFilter = (
  params: Pick<UserActivityParams, 'search' | 'authors' | 'sources'>
): boolean => Boolean(params.search || params.authors?.length || params.sources?.length);

/**
 * True when one infinite query loads the whole feed, with no separately fetched last page.
 */
export const isSingleActivityList = (
  params: Pick<UserActivityParams, 'showAll' | 'search' | 'authors' | 'sources'>
): boolean => Boolean(params.showAll) || hasNonTypeActivityFilter(params);

/**
 * True when `next` only turns on show all, with the same filters and sort as `prev`.
 */
export const isShowAllSwitch = <T extends { showAll?: boolean }>(prev: T, next: T): boolean =>
  !prev.showAll &&
  Boolean(next.showAll) &&
  isEqual(omit(prev, PAGING_KEYS), omit(next, PAGING_KEYS));
