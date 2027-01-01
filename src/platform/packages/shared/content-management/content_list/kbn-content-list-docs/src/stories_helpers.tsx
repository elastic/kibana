/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useCallback, useMemo, useRef, useState } from 'react';
import type { ReactElement, ReactNode } from 'react';
import reactElementToJSXString from 'react-element-to-jsx-string';
import {
  EuiBadge,
  EuiDescriptionList,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiTitle,
  useGeneratedHtmlId,
} from '@elastic/eui';
import {
  ContentList,
  ContentListEmptyState,
  ContentListFooter,
  ContentListProvider,
  ContentListTable,
  ContentListToolbar,
} from '@kbn/content-list';
import {
  MANAGED_USER_FILTER,
  MANAGED_USER_LABEL,
  NO_CREATOR_USER_FILTER,
  NO_CREATOR_USER_LABEL,
} from '@kbn/content-list-provider';
import type {
  ContentListItem,
  ContentListProviderProps,
  FindItemsParams,
  FindItemsResult,
  FilterFacetConfig,
  UserProfileEntry,
} from '@kbn/content-list-provider';
import type { Tag } from '@kbn/content-management-tags';
import type { FavoritesClientPublic } from '@kbn/content-management-favorites-public';
import type { UserContentCommonSchema } from '@kbn/content-management-table-list-view-common';
import {
  type DashboardMockItem,
  MOCK_DASHBOARDS,
  createMockFindItems,
  createMockFavoritesClient,
  extractTagIds,
  mockTagsService,
  mockContentListUserProfilesServices,
  MOCK_USER_PROFILES_MAP,
} from '@kbn/content-list-mock-data';

export { mockTagsService, createMockFavoritesClient, mockContentListUserProfilesServices };

// =============================================================================
// Content Editor Flyout (mock)
// =============================================================================

/**
 * Lightweight stand-in for `@kbn/content-management-content-editor`'s flyout
 * — that one needs Kibana core services that Storybook doesn't provide.
 */
const ContentEditorFlyout = ({ item, onClose }: { item: ContentListItem; onClose: () => void }) => {
  const titleId = useGeneratedHtmlId({ prefix: 'contentListContentEditorFlyoutTitle' });

  return (
    <EuiFlyout aria-labelledby={titleId} onClose={onClose} size="s" ownFocus>
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="m">
          <h2 id={titleId}>{item.title}</h2>
        </EuiTitle>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        <EuiDescriptionList
          type="column"
          compressed
          listItems={[
            { title: 'ID', description: item.id },
            { title: 'Description', description: item.description || '—' },
            { title: 'Type', description: item.type || '—' },
            {
              title: 'Updated',
              description: item.updatedAt ? new Date(item.updatedAt).toLocaleString() : '—',
            },
            { title: 'Tags', description: item.tags?.join(', ') || '—' },
          ]}
        />
      </EuiFlyoutBody>
    </EuiFlyout>
  );
};

/**
 * Returns `open` (suitable for `features.contentEditor.open`) and a
 * `flyout` element to render alongside the list.
 *
 * @example
 * ```tsx
 * const { open, flyout } = useContentEditorFlyout();
 * ```
 */
export const useContentEditorFlyout = (): {
  open: (item: ContentListItem) => void;
  flyout: ReactNode;
} => {
  const [openItem, setOpenItem] = useState<ContentListItem | null>(null);
  const open = useCallback((item: ContentListItem) => setOpenItem(item), []);
  const flyout = openItem ? (
    <ContentEditorFlyout item={openItem} onClose={() => setOpenItem(null)} />
  ) : null;

  return { open, flyout };
};

export const TimeBehaviorBadge = ({ restoresTime }: { restoresTime: boolean }) => (
  <EuiBadge color={restoresTime ? 'primary' : 'hollow'}>
    {restoresTime ? 'Restores time range' : 'Uses global time'}
  </EuiBadge>
);

export const DASHBOARD_LABELS = {
  entity: 'dashboard',
  entityPlural: 'dashboards',
} as const;

const STARRED_DASHBOARD_IDS = ['dashboard-001', 'dashboard-003', 'dashboard-007'];

const MANAGED_DASHBOARD_IDS = new Set(['dashboard-002', 'dashboard-005']);

export const withManagedDashboards = (items: DashboardMockItem[]): DashboardMockItem[] =>
  items.map((dashboard) =>
    MANAGED_DASHBOARD_IDS.has(dashboard.id) ? { ...dashboard, managed: true } : dashboard
  );

export const useMockDashboardProviderProps = ({
  items: initialItems = MOCK_DASHBOARDS,
  initialPageSize = 10,
}: { items?: DashboardMockItem[]; initialPageSize?: number } = {}): {
  providerProps: Required<
    Pick<ContentListProviderProps, 'labels' | 'dataSource' | 'features' | 'services'>
  >;
  deleteItems: (items: ContentListItem[]) => Promise<void>;
} => {
  const currentItems = useRef(initialItems);
  const [items, setItems] = useState(initialItems);
  const favoritesClient = useMemo(() => createMockFavoritesClient(STARRED_DASHBOARD_IDS), []);

  const dataSource = useMemo(
    () => ({
      debounceMs: 0,
      findItems: (params: FindItemsParams) =>
        createMockStoryFindItems({ items: currentItems.current, favoritesClient })(params),
    }),
    [favoritesClient]
  );

  const deleteItems = useCallback(async (toDelete: ContentListItem[]) => {
    const ids = new Set(toDelete.map(({ id }) => id));
    // The confirmation refetches immediately, before React commits the facet update.
    currentItems.current = currentItems.current.filter(({ id }) => !ids.has(id));
    setItems(currentItems.current);
  }, []);

  const features = useMemo(
    () => ({
      sorting: {
        initialSort: { field: 'updatedAt', direction: 'desc' as const },
        fields: [
          { field: 'title', name: 'Name' },
          { field: 'updatedAt', name: 'Last updated' },
        ],
      },
      pagination: { initialPageSize, pageSizeOptions: [5, 10, 20] },
      tags: createMockTagFacetProvider(items),
      starred: true as const,
      userProfiles: createMockUserProfileFacetProvider(items),
    }),
    [items, initialPageSize]
  );

  const services = useMemo(
    () => ({
      favorites: favoritesClient,
      tags: mockTagsService,
      userProfiles: mockContentListUserProfilesServices,
    }),
    [favoritesClient]
  );

  return {
    providerProps: { labels: DASHBOARD_LABELS, dataSource, features, services },
    deleteItems,
  };
};

// =============================================================================
// Mock Data
// =============================================================================

export type StoryMockItem = UserContentCommonSchema & {
  attributes: {
    title?: string;
    description?: string;
  };
};

export const toContentListItem = <T extends StoryMockItem>(
  item: T,
  extraFields?: (item: T) => Record<string, unknown>
): ContentListItem => ({
  id: item.id,
  title: item.attributes.title ?? '',
  description: item.attributes.description,
  type: item.type,
  updatedAt: item.updatedAt ? new Date(item.updatedAt) : undefined,
  createdAt: item.createdAt,
  createdBy: item.createdBy,
  updatedBy: item.updatedBy,
  managed: item.managed,
  tags: extractTagIds(item.references),
  ...(extraFields ? extraFields(item) : {}),
});

export const createMockStoryFindItems = <T extends StoryMockItem>({
  items,
  favoritesClient,
  extraFields,
}: {
  items: T[];
  favoritesClient?: FavoritesClientPublic;
  extraFields?: (item: T) => Record<string, unknown>;
}) => {
  const findItems = createMockFindItems({
    items,
    favoritesClient,
  });

  return async (params: FindItemsParams): Promise<FindItemsResult> => {
    const result = await findItems({
      searchQuery: params.searchQuery,
      filters: params.filters as Parameters<typeof findItems>[0]['filters'],
      sort: params.sort ?? { field: 'title', direction: 'asc' },
      page: params.page,
    });

    return {
      items: result.items.map((item) => toContentListItem(item, extraFields)),
      total: result.total,
    };
  };
};

/**
 * Build a mock items array of the requested length by cycling through
 * `MOCK_DASHBOARDS` and appending an index suffix when wrapping.
 */
export const buildMockItems = (count: number): typeof MOCK_DASHBOARDS => {
  const base = MOCK_DASHBOARDS;
  if (count <= base.length) {
    return base.slice(0, count);
  }

  return Array.from({ length: count }, (_, i) => {
    const source = base[i % base.length];
    return i < base.length
      ? source
      : {
          ...source,
          id: `${source.id}-${i}`,
          attributes: {
            ...source.attributes,
            title: `${source.attributes.title} (${i + 1})`,
          },
        };
  });
};

/**
 * Creates a mock `findItems` function with configurable behavior.
 * Shared across Content List story files.
 *
 * Pass the same `favoritesClient` instance used for `services.favorites`
 * on the provider so that starred items are immediately visible when the
 * `starred` filter is toggled (both sides share the same in-memory set).
 */
export const createStoryFindItems = (options?: {
  totalItems?: number;
  delay?: number;
  isEmpty?: boolean;
  favoritesClient?: FavoritesClientPublic;
}) => {
  const {
    totalItems = MOCK_DASHBOARDS.length,
    delay = 0,
    isEmpty = false,
    favoritesClient,
  } = options ?? {};

  const items = buildMockItems(totalItems);
  const mockFindItems = createMockStoryFindItems({ items, favoritesClient });

  return async (params: FindItemsParams): Promise<FindItemsResult> => {
    if (delay > 0) {
      await new Promise((resolve) => setTimeout(resolve, delay));
    }

    if (isEmpty) {
      return { items: [], total: 0 };
    }

    return mockFindItems(params);
  };
};

// =============================================================================
// Mock FilterFacetConfigs
// =============================================================================

/**
 * Compute per-key counts from a set of items.
 */
const computeCounts = (
  items: UserContentCommonSchema[],
  keyFn: (item: UserContentCommonSchema) => string[]
): Record<string, number> => {
  const counts: Record<string, number> = {};
  for (const item of items) {
    for (const key of keyFn(item)) {
      counts[key] = (counts[key] ?? 0) + 1;
    }
  }
  return counts;
};

/**
 * Creates a mock {@link FilterFacetConfig} for tags.
 *
 * Counts are computed from the provided `items` array. Tag metadata
 * (name, color, description) comes from `mockTagsService.getTagList()`.
 */
export const createMockTagFacetProvider = (
  items: UserContentCommonSchema[]
): FilterFacetConfig<Tag> => ({
  getFacets: async () => {
    const tagCounts = computeCounts(items, (item) =>
      (item.references ?? []).filter((ref) => ref.type === 'tag').map((ref) => ref.id)
    );
    return mockTagsService.getTagList().map((tag) => ({
      key: tag.id ?? tag.name,
      label: tag.name,
      count: tagCounts[tag.id ?? tag.name] ?? 0,
      data: tag,
    }));
  },
});

/**
 * Creates a mock {@link FilterFacetConfig} for user profiles.
 *
 * Counts are computed from the provided `items` array using `getCreatorKey`
 * logic so that managed and no-creator items produce sentinel facet entries.
 * Profile metadata comes from `MOCK_USER_PROFILES_MAP`.
 */
export const createMockUserProfileFacetProvider = (
  items: UserContentCommonSchema[]
): FilterFacetConfig<UserProfileEntry> => ({
  getFacets: async () => {
    const getCreatorKey = (item: UserContentCommonSchema): string => {
      if ((item as { managed?: boolean }).managed) {
        return MANAGED_USER_FILTER;
      }
      if (!item.createdBy) {
        return NO_CREATOR_USER_FILTER;
      }
      return item.createdBy;
    };

    const userCounts = computeCounts(items, (item) => [getCreatorKey(item)]);

    return Object.entries(userCounts).map(([key, count]) => {
      if (key === MANAGED_USER_FILTER) {
        return { key, label: MANAGED_USER_LABEL, count, data: undefined };
      }
      if (key === NO_CREATOR_USER_FILTER) {
        return { key, label: NO_CREATOR_USER_LABEL, count, data: undefined };
      }

      const profile = MOCK_USER_PROFILES_MAP[key];
      return {
        key,
        label: profile?.user.full_name ?? profile?.user.username ?? key,
        count,
        data: profile
          ? {
              uid: key,
              user: profile.user,
              email: profile.user.email ?? '',
              fullName: profile.user.full_name ?? profile.user.username,
            }
          : undefined,
      };
    });
  },
});

// =============================================================================
// JSX Serialization
// =============================================================================

/**
 * Part suffixes whose export names follow the `{Preset}{Part}` pattern
 * (e.g. `NameColumn`, `EditAction`). Used as a fallback when the assembly
 * `displayName` is unavailable at runtime.
 */
const PART_SUFFIXES = ['Column', 'Action'];

// Resolve names by component identity because production builds minify function names.
const COMPONENT_NAMES_BY_TYPE = new Map<ReactElement['type'], string>(
  Object.entries({
    ContentList,
    ContentListEmptyState,
    ContentListFooter,
    ContentListProvider,
    ContentListTable,
    ContentListToolbar,
    Column: ContentListTable.Column,
    Action: ContentListTable.Action,
  }).map(([name, type]) => [type, name])
);

/**
 * Map assembly-generated `displayName` values to consumer-facing component
 * names.
 *
 * The assembly framework generates names like `ContentListTable.column.name`.
 * This strips the assembly prefix and PascalCases the remaining segments so
 * the output reads like the JSX a consumer would write (e.g. `Column.Name`).
 *
 * When the dotted `displayName` is unavailable (e.g. stripped by a bundler),
 * falls back to pattern-matching the export name (`NameColumn` → `Column.Name`).
 */
const formatComponentName = (element: React.ReactNode): string => {
  const elementType = React.isValidElement(element) ? element.type : undefined;
  const componentName = elementType && COMPONENT_NAMES_BY_TYPE.get(elementType);
  if (componentName) {
    return componentName;
  }

  const type = elementType as { displayName?: string; name?: string } | undefined;
  const rawName = type?.displayName ?? type?.name ?? 'Unknown';

  // Assembly names follow "Assembly.part[.preset]".
  const segments = rawName.split('.');
  if (segments.length >= 2) {
    return segments
      .slice(1)
      .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
      .join('.');
  }

  // Fallback: handle export names like `NameColumn` → `Column.Name`.
  for (const suffix of PART_SUFFIXES) {
    if (rawName.endsWith(suffix) && rawName !== suffix) {
      return `${suffix}.${rawName.slice(0, -suffix.length)}`;
    }
  }

  // Strip trailing `Component` from wrapper names.
  if (rawName.endsWith('Component') && rawName !== 'Component') {
    return rawName.slice(0, -'Component'.length);
  }

  return rawName;
};

/**
 * Convert a React element to a formatted JSX string.
 *
 * Uses [`react-element-to-jsx-string`](https://npm.im/react-element-to-jsx-string)
 * with display-name mapping so assembly components render with their
 * consumer-facing API names (e.g. `<Column.Name />` instead of
 * `<ContentListTable.column.name />`).
 */
export const toJsx = (element: ReactElement): string =>
  reactElementToJSXString(element, {
    displayName: formatComponentName,
    showFunctions: true,
    functionValue: (fn) => (fn.name ? `${fn.name}()` : '…'),
    showDefaultProps: false,
    sortProps: false,
    useBooleanShorthandSyntax: true,
    useFragmentShortSyntax: true,
    filterProps: ['key'],
  });
