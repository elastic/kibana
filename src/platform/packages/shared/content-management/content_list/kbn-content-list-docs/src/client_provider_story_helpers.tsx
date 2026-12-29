/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { EMPTY, of } from 'rxjs';
import type {
  ContentListClientProviderProps,
  TableListViewFindItemsFn,
} from '@kbn/content-list-provider-client';
import { MOCK_DASHBOARDS, mockFindDashboards } from '@kbn/content-list-mock-data';

export const clientStoryCore: ContentListClientProviderProps['core'] = {
  analytics: { reportEvent: () => undefined },
  i18n: { Context: ({ children }) => <>{children}</> },
  theme: { theme$: of({ name: 'storybook', darkMode: false }) },
  userProfile: {
    getUserProfile$: () => of(null),
    getEnabled$: () => of(false),
    getDataUpdates$: () => EMPTY,
    getCurrent: async () => {
      throw new Error('The story has no current user.');
    },
    bulkGet: async () => [],
    suggest: async () => [],
    update: async () => undefined,
    partialUpdate: async () => undefined,
  },
  overlays: {
    openSystemFlyout: () => ({
      onClose: Promise.resolve(),
      close: async () => undefined,
    }),
  },
  notifications: { toasts: { addDanger: () => undefined } },
  rendering: { addContext: (element) => <>{element}</> },
  uiSettings: {
    get: <T,>(key: string): T => (key === 'savedObjects:listingLimit' ? 1000 : 20) as T,
  },
};

export const findDashboardsForClient: TableListViewFindItemsFn = async (
  searchQuery,
  options,
  signal
) => {
  signal?.throwIfAborted();
  const { items, total } = await mockFindDashboards({
    searchQuery: searchQuery.trim(),
    filters: {
      tag: {
        include: options?.references?.map(({ id }) => id),
        exclude: options?.referencesToExclude?.map(({ id }) => id),
      },
    },
    sort: { field: 'title', direction: 'asc' },
    page: { index: 0, size: options?.listingLimit ?? MOCK_DASHBOARDS.length },
  });
  signal?.throwIfAborted();
  return { hits: items, total };
};
