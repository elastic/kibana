/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useState } from 'react';
import type { Filter } from '@kbn/es-query';
import type { ActiveExtraFilters, ActiveTagFilters, EntityCategoryId } from './fake_entities';
import { EMPTY_TAG_FILTERS, TAG_KEYS, isKnownCategoryId } from './fake_entities';
import { defaultGroupByForScope, type GroupByFieldId } from './entity_group_by';
import { parseStoredAlertsFilter, type AlertsFilterId } from './entity_alerts_filter';

/**
 * Saved views for the entity-centric lab prototype.
 *
 * A "view" is a named snapshot of everything the user can pick on the
 * `/entities` and `/entities/{category}` pages that isn't derived from
 * the underlying dataset:
 *
 *   - `category`       — the active category route (or `null` for the
 *                        cross-category "All entities" page).
 *   - `tab`            — the Overview / Inventory tab choice.
 *   - `viewMode`       — the Grid / List / Geomap segmented control.
 *   - `search`         — the free-text name filter.
 *   - `filters`        — the Team / Application / Environment / Region
 *                        tag filters, in the same shape the page uses at
 *                        runtime ({@link ActiveTagFilters}).
 *
 * Time range is intentionally *not* captured: it lives in the URL and
 * is shared with the rest of Streams, so saving it inside a view would
 * fight the shared timefilter. Refresh interval is out of scope for
 * the same reason.
 *
 * Storage is per-browser `localStorage` (matching the other lab prefs:
 * `useCategoryTab`, `useEntitiesTagFilters`, `useEntitiesViewMode`,
 * `useOverviewLayoutMode`, `useBucketMetricSelection`). This is a lab
 * prototype — a real implementation would use a saved-object so views
 * can be shared across users.
 */

export type CategoryTab = 'inventory' | 'monitoring';
export type ViewMode = 'grid' | 'list' | 'geomap';

export interface SavedViewState {
  readonly category: EntityCategoryId | null;
  /**
   * Cloud provider (`aws` / `gcp` / `azure`) when the view was saved on a
   * `/entities/cloud/{provider}` route, else `null`. Always paired with
   * `category: 'cloud'`. Without this, a view saved on a cloud sub-page would
   * only remember `category: 'cloud'` and reload the whole Cloud page.
   */
  readonly cloudProvider: string | null;
  /**
   * Cloud service (e.g. `s3`, `ec2`) when the view was saved on a
   * `/entities/cloud/{provider}/{service}` route, else `null`. Requires
   * `cloudProvider`.
   */
  readonly cloudService: string | null;
  readonly tab: CategoryTab;
  readonly viewMode: ViewMode;
  readonly search: string;
  readonly filters: ActiveTagFilters;
  /**
   * Entity-type-specific "extra" facet selections (e.g. Hosts → OS / Cloud
   * provider / Service name), keyed by attribute. ElasticOn only; empty
   * elsewhere. Optional for backward compatibility with views saved before
   * this field existed.
   */
  readonly extraFilters?: ActiveExtraFilters;
  /**
   * The search bar's "+ Add filter" chips. ElasticOn only; empty elsewhere.
   * Optional for backward compatibility.
   */
  readonly queryFilters?: Filter[];
  /**
   * "Store time with view": when `true`, loading the view resets the shared
   * time filter to {@link timeRange} (mirrors Kibana's saved-search behavior).
   * When `false`/absent the view leaves the current time range untouched.
   */
  readonly storeTime?: boolean;
  /**
   * The time range captured when the view was saved with {@link storeTime} on.
   * Stored as-is (supports relative like `now-15m` and absolute values).
   */
  readonly timeRange?: { readonly from: string; readonly to: string };
  /**
   * ElasticOn "Group by" selection (1–2 field ids, in order). Absent means the
   * built-in Category → Type layout ({@link DEFAULT_GROUP_BY}). Optional for
   * backward compatibility with views saved before this field existed.
   */
  readonly groupBy?: readonly GroupByFieldId[];
  /**
   * Rows-per-page in the list/table view. Optional for backward
   * compatibility with views saved before this field existed.
   * Legacy single value — applies uniformly to all tables.
   */
  readonly pageSize?: number;
  /**
   * Per-table rows-per-page map (`Record<tableKey, size>`). Takes
   * precedence over {@link pageSize} when present. Keys are derived
   * from the table's group bucket (e.g. `hosts`, `kubernetes:Pod`).
   */
  readonly pageSizes?: Record<string, number>;
  /**
   * Kubernetes cascading filters (resource type / cluster / namespace /
   * deployment / node). ElasticOn K8s-scoped pages only. Absent or `__all__`
   * values mean "no filter". Optional for backward compatibility.
   */
  readonly k8sFilters?: {
    readonly resourceType?: string;
    readonly cluster?: string;
    readonly namespace?: string;
    readonly deployment?: string;
    readonly node?: string;
  };
  /**
   * Top-level category chip on the cross-category "All resources" page
   * (`__all__` / absent = every category). Optional for backward
   * compatibility.
   */
  readonly categoryFilter?: string;
  /**
   * Cloud provider chip on the Cloud category page (`aws` / `gcp` / `azure`).
   * `__all__` / absent = every provider. Optional for backward compatibility.
   */
  readonly cloudProviderFilter?: string;
  /**
   * Generic resource-type chip on non-K8s category pages with 2+ entity types
   * (e.g. Hosts Bare-metal / VM). `__all__` / absent = every type. Optional
   * for backward compatibility.
   */
  readonly categoryTypeFilter?: string;
  /**
   * Alerts dropdown. Absent means All alerts, including views saved before
   * this field existed.
   */
  readonly alertsFilter?: AlertsFilterId;
}

/** Cap for the optional note shown under a view name in the selector. */
export const MAX_VIEW_DESCRIPTION_LENGTH = 160;

export interface SavedView {
  readonly id: string;
  readonly name: string;
  /** Optional note shown under the name in the view selector. */
  readonly description?: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly state: SavedViewState;
}

const SAVED_VIEWS_KEY = 'entityCentricLab.savedViews.v1';
const CURRENT_VIEW_KEY = 'entityCentricLab.savedViews.currentId.v1';
// The user's chosen "default" view — the one auto-loaded the first time the
// Infrastructure landing is opened in a browser session (ElasticOn only).
const DEFAULT_VIEW_KEY = 'entityCentricLab.savedViews.defaultId.v1';
// Per-session guard so the default view is applied at most once per browser
// session (sessionStorage clears when the tab/window closes). Kept here so the
// storage keys stay in one place; consumed by the entities page's auto-load.
const DEFAULT_APPLIED_SESSION_KEY = 'entityCentricLab.savedViews.defaultApplied.v1';

// ---------------------------------------------------------------------------
// Mirrored storage keys
// ---------------------------------------------------------------------------
//
// These three keys are also defined at the top of `all_entities_view.tsx`
// (where the persisted-hook setters live). Shared via `storage_keys.ts`
// so `applyViewToStorage` below can write to the same keys synchronously
// — the hook-based `setFilters` / `setViewMode` / `setCategoryTab` write
// inside a `setState` updater which React may not flush before
// `router.push` unmounts the current tree, causing the destination
// mount to hydrate from stale storage.
import {
  CATEGORY_TAB_STORAGE_KEY,
  GROUP_BY_BY_SCOPE_STORAGE_KEY,
  TAG_FILTERS_STORAGE_KEY,
  DEFAULT_TABLE_PAGE_SIZE,
  inventoryPreferenceScopeKey,
  readInventoryFiltersBlob,
  writeInventoryFiltersBlob,
  writeScopedPreference,
  writePageSize,
  writePageSizes,
} from './storage_keys';

/**
 * Cross-mount signal so a second copy of the bar (e.g. after
 * navigating between `/entities` and `/entities/kubernetes`) picks up
 * writes made by the previous instance. `storage` covers other tabs
 * too, which is a nice-to-have here.
 */
const CHANGE_EVENT = 'entity-centric-lab:saved-views-changed';

// ---------------------------------------------------------------------------
// Storage helpers
// ---------------------------------------------------------------------------

const isCategoryTab = (value: unknown): value is CategoryTab =>
  value === 'inventory' || value === 'monitoring';

const isViewMode = (value: unknown): value is ViewMode =>
  value === 'grid' || value === 'list' || value === 'geomap';

const parseFilters = (value: unknown): ActiveTagFilters => {
  if (!value || typeof value !== 'object') return EMPTY_TAG_FILTERS;
  const source = value as Record<string, unknown>;
  const next: Record<string, readonly string[]> = {};
  for (const key of TAG_KEYS) {
    const entry = source[key];
    next[key] =
      Array.isArray(entry) && entry.every((item) => typeof item === 'string')
        ? (entry as readonly string[])
        : [];
  }
  return next as ActiveTagFilters;
};

const parseExtraFilters = (value: unknown): ActiveExtraFilters => {
  if (!value || typeof value !== 'object') return {};
  const source = value as Record<string, unknown>;
  const next: Record<string, readonly string[]> = {};
  for (const [key, entry] of Object.entries(source)) {
    if (Array.isArray(entry) && entry.every((item) => typeof item === 'string')) {
      next[key] = entry as readonly string[];
    }
  }
  return next;
};

const parseQueryFilters = (value: unknown): Filter[] =>
  Array.isArray(value) ? (value as Filter[]) : [];

const parseGroupBy = (value: unknown): readonly GroupByFieldId[] | undefined =>
  Array.isArray(value) && value.every((item) => typeof item === 'string')
    ? (value as readonly GroupByFieldId[])
    : undefined;

const parsePageSizes = (value: unknown): Record<string, number> | undefined => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const source = value as Record<string, unknown>;
  const result: Record<string, number> = {};
  let hasAny = false;
  for (const [key, entry] of Object.entries(source)) {
    if (typeof entry === 'number' && [10, 25, 50].includes(entry)) {
      result[key] = entry;
      hasAny = true;
    }
  }
  return hasAny ? result : undefined;
};

const parseTimeRange = (value: unknown): { from: string; to: string } | undefined => {
  if (!value || typeof value !== 'object') return undefined;
  const source = value as Record<string, unknown>;
  return typeof source.from === 'string' && typeof source.to === 'string'
    ? { from: source.from, to: source.to }
    : undefined;
};

const parseK8sFilters = (value: unknown): SavedViewState['k8sFilters'] | undefined => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const source = value as Record<string, unknown>;
  const pick = (key: string): string | undefined =>
    typeof source[key] === 'string' ? (source[key] as string) : undefined;
  const resourceType = pick('resourceType');
  const cluster = pick('cluster');
  const namespace = pick('namespace');
  const deployment = pick('deployment');
  const node = pick('node');
  if (!resourceType && !cluster && !namespace && !deployment && !node) return undefined;
  return { resourceType, cluster, namespace, deployment, node };
};

/** Parse a raw JSON value into {@link SavedViewState} (share URLs, imports). */
export const parseSavedViewState = (value: unknown): SavedViewState | undefined => {
  if (!value || typeof value !== 'object') return undefined;
  const source = value as Record<string, unknown>;
  const rawCategory = source.category;
  const category =
    rawCategory === null || rawCategory === undefined
      ? null
      : typeof rawCategory === 'string' && isKnownCategoryId(rawCategory)
        ? rawCategory
        : null;
  return {
    category,
    // Cloud sub-scope only makes sense under the Cloud category; ignore stray
    // values on any other category so the route reconstructs cleanly.
    cloudProvider:
      category === 'cloud' && typeof source.cloudProvider === 'string'
        ? source.cloudProvider
        : null,
    cloudService:
      category === 'cloud' && typeof source.cloudService === 'string' ? source.cloudService : null,
    tab: isCategoryTab(source.tab) ? source.tab : 'monitoring',
    viewMode: isViewMode(source.viewMode) ? source.viewMode : 'grid',
    search: typeof source.search === 'string' ? source.search : '',
    filters: parseFilters(source.filters),
    extraFilters: parseExtraFilters(source.extraFilters),
    queryFilters: parseQueryFilters(source.queryFilters),
    storeTime: source.storeTime === true,
    timeRange: parseTimeRange(source.timeRange),
    groupBy: parseGroupBy(source.groupBy),
    pageSize:
      typeof source.pageSize === 'number' && [10, 25, 50].includes(source.pageSize)
        ? source.pageSize
        : undefined,
    pageSizes: parsePageSizes(source.pageSizes),
    k8sFilters: parseK8sFilters(source.k8sFilters),
    categoryFilter: typeof source.categoryFilter === 'string' ? source.categoryFilter : undefined,
    cloudProviderFilter:
      typeof source.cloudProviderFilter === 'string' ? source.cloudProviderFilter : undefined,
    categoryTypeFilter:
      typeof source.categoryTypeFilter === 'string' ? source.categoryTypeFilter : undefined,
    alertsFilter: parseStoredAlertsFilter(source.alertsFilter),
  };
};

const parseDescription = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim().slice(0, MAX_VIEW_DESCRIPTION_LENGTH);
  return trimmed || undefined;
};

const parseView = (value: unknown): SavedView | undefined => {
  if (!value || typeof value !== 'object') return undefined;
  const source = value as Record<string, unknown>;
  const state = parseSavedViewState(source.state);
  if (!state) return undefined;
  if (typeof source.id !== 'string' || typeof source.name !== 'string') return undefined;
  return {
    id: source.id,
    name: source.name,
    description: parseDescription(source.description),
    createdAt: typeof source.createdAt === 'number' ? source.createdAt : Date.now(),
    updatedAt: typeof source.updatedAt === 'number' ? source.updatedAt : Date.now(),
    state,
  };
};

const readViews = (): SavedView[] => {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(SAVED_VIEWS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const views: SavedView[] = [];
    for (const entry of parsed) {
      const view = parseView(entry);
      if (view) views.push(view);
    }
    return views;
  } catch {
    return [];
  }
};

/**
 * View mode of the saved view in the current URL, when that view belongs to
 * `scope`. Does not read or write the section's own list/hex preference.
 */
export const readActiveSavedViewMode = (scope: string): ViewMode | undefined => {
  if (typeof window === 'undefined') return undefined;
  const id = new URLSearchParams(window.location.search).get('loadView');
  if (!id) return undefined;
  const view = readViews().find((candidate) => candidate.id === id);
  if (!view) return undefined;
  const viewScope = inventoryPreferenceScopeKey(
    view.state.category,
    view.state.cloudProvider,
    view.state.cloudService
  );
  if (viewScope !== scope) return undefined;
  return view.state.viewMode;
};

const writeViews = (views: readonly SavedView[]): void => {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SAVED_VIEWS_KEY, JSON.stringify(views));
    window.dispatchEvent(new Event(CHANGE_EVENT));
  } catch {
    // Storage blocked / quota exceeded — the caller's in-memory state
    // is still consistent for the current session; the persistence
    // guarantee just degrades to that session.
  }
};

const readCurrentViewId = (): string | null => {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(CURRENT_VIEW_KEY);
  } catch {
    return null;
  }
};

const readDefaultViewId = (): string | null => {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(DEFAULT_VIEW_KEY);
  } catch {
    return null;
  }
};

const writeDefaultViewId = (id: string | null): void => {
  if (typeof window === 'undefined') return;
  try {
    if (id === null) {
      window.localStorage.removeItem(DEFAULT_VIEW_KEY);
    } else {
      window.localStorage.setItem(DEFAULT_VIEW_KEY, id);
    }
    // Same change event the nav + other bar instances listen on, so the
    // "Default" marker updates everywhere without a reload.
    window.dispatchEvent(new Event(CHANGE_EVENT));
  } catch {
    // See writeViews.
  }
};

/**
 * Has the default view already been auto-applied in this browser session?
 * Backed by `sessionStorage` so it resets on a fresh session (new tab/window),
 * which is exactly the "land on my default after a new session" trigger.
 */
export const hasAppliedDefaultThisSession = (): boolean => {
  if (typeof window === 'undefined') return true;
  try {
    return window.sessionStorage.getItem(DEFAULT_APPLIED_SESSION_KEY) === '1';
  } catch {
    // If sessionStorage is unavailable, treat as "already applied" so we never
    // fight the user with repeated redirects.
    return true;
  }
};

export const markDefaultAppliedThisSession = (): void => {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(DEFAULT_APPLIED_SESSION_KEY, '1');
  } catch {
    // ignore — worst case the default applies again next landing this session.
  }
};

// Last saved view that was open on each left-nav section, for this tab.
// Coming back to that section (All entities, Kubernetes, …) reopens it.
const LAST_LOADED_VIEW_BY_SCOPE_KEY = 'entityCentricLab.savedViews.lastByScope.v1';

const readLastLoadedViewMap = (): Record<string, string> => {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.sessionStorage.getItem(LAST_LOADED_VIEW_BY_SCOPE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const map: Record<string, string> = {};
    for (const [scope, id] of Object.entries(parsed)) {
      if (typeof id === 'string' && id.length > 0) map[scope] = id;
    }
    return map;
  } catch {
    return {};
  }
};

/** Saved view last opened on this inventory section, or `null` when none. */
export const readLastLoadedViewForScope = (scope: string): string | null =>
  readLastLoadedViewMap()[scope] ?? null;

/** Remember or forget the saved view last opened on this inventory section. */
export const writeLastLoadedViewForScope = (scope: string, viewId: string | null): void => {
  if (typeof window === 'undefined') return;
  try {
    const map = readLastLoadedViewMap();
    if (viewId) {
      map[scope] = viewId;
    } else {
      delete map[scope];
    }
    window.sessionStorage.setItem(LAST_LOADED_VIEW_BY_SCOPE_KEY, JSON.stringify(map));
  } catch {
    // ignore
  }
};

const writeCurrentViewId = (id: string | null): void => {
  if (typeof window === 'undefined') return;
  try {
    if (id === null) {
      window.localStorage.removeItem(CURRENT_VIEW_KEY);
    } else {
      window.localStorage.setItem(CURRENT_VIEW_KEY, id);
    }
    window.dispatchEvent(new Event(CHANGE_EVENT));
  } catch {
    // See writeViews.
  }
};

// ---------------------------------------------------------------------------
// Pending-search slot
// ---------------------------------------------------------------------------
//
// The `search` string is transient (per-mount local `useState`), so it
// can't ride the persisted-state pipeline that carries category tab /
// tag filters / view mode across a route change. When applying a view
// requires navigating (e.g. from `/entities/hosts` to
// `/entities/kubernetes`), park the desired search here and consume
// it once on the destination mount.

const PENDING_SEARCH_KEY = 'entityCentricLab.savedViews.pendingSearch.v1';

export const setPendingSearch = (search: string): void => {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PENDING_SEARCH_KEY, search);
  } catch {
    // ignore
  }
};

/**
 * Read-and-clear: returns the pending search string once, then removes
 * it. Callers should apply the value to their local `search` state on
 * mount. Returns `null` when no view apply is pending, in which case
 * the mount should leave `search` at its default (`''`).
 */
export const consumePendingSearch = (): string | null => {
  if (typeof window === 'undefined') return null;
  try {
    const value = window.localStorage.getItem(PENDING_SEARCH_KEY);
    if (value === null) return null;
    window.localStorage.removeItem(PENDING_SEARCH_KEY);
    return value;
  } catch {
    return null;
  }
};

const VIEW_NAME_MAX_LENGTH = 50;
const COPY_SUFFIX_RE = /\s*\(copy(?:\s+\d+)?\)$/i;

const stripCopySuffix = (name: string): string => {
  let result = name.trim();
  while (COPY_SUFFIX_RE.test(result)) {
    result = result.replace(COPY_SUFFIX_RE, '').trim();
  }
  return result;
};

/** First free "name (copy)" / "name (copy 2)" that does not match an existing name, ignoring case. */
export const uniqueViewCopyName = (baseName: string, existingNames: readonly string[]): string => {
  const root = stripCopySuffix(baseName) || baseName.trim();
  const taken = new Set(existingNames.map((name) => name.trim().toLowerCase()));
  const candidate = (n: number): string => {
    const suffix = n === 1 ? ' (copy)' : ` (copy ${n})`;
    const room = Math.max(0, VIEW_NAME_MAX_LENGTH - suffix.length);
    const trimmedRoot = root.length > room ? root.slice(0, room).trimEnd() : root;
    return `${trimmedRoot}${suffix}`;
  };
  let n = 1;
  let name = candidate(n);
  while (taken.has(name.toLowerCase())) {
    n += 1;
    name = candidate(n);
  }
  return name;
};

/** True when another view already uses this name, ignoring case and surrounding spaces. */
export const isViewNameTaken = (
  name: string,
  views: readonly { readonly id?: string; readonly name: string }[],
  exceptId?: string
): boolean => {
  const normalized = name.trim().toLowerCase();
  if (!normalized) return false;
  return views.some(
    (view) => view.id !== exceptId && view.name.trim().toLowerCase() === normalized
  );
};

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

export interface UseSavedViewsResult {
  readonly views: readonly SavedView[];
  readonly currentViewId: string | null;
  readonly currentView: SavedView | undefined;
  /** The view marked as the session-landing default, or `null` when unset. */
  readonly defaultViewId: string | null;
  readonly saveView: (
    name: string,
    state: SavedViewState,
    description?: string
  ) => SavedView | null;
  readonly updateViewState: (id: string, state: SavedViewState) => void;
  /** Set or clear the note shown under the view name. Empty clears it. */
  readonly setViewDescription: (id: string, description?: string) => void;
  readonly renameView: (id: string, name: string) => void;
  /** Toggle a view's "store time" flag; pass `timeRange` when enabling. */
  readonly setViewStoreTime: (
    id: string,
    storeTime: boolean,
    timeRange?: { from: string; to: string }
  ) => void;
  readonly deleteView: (id: string) => void;
  /**
   * Persist a new list order. Used by the Manage modal's drag-and-drop and
   * move up/down controls; the Latest left-nav "Saved views" section follows
   * this array order (ElasticOn still surfaces the default view first).
   */
  readonly reorderViews: (fromIndex: number, toIndex: number) => void;
  readonly setCurrentViewId: (id: string | null) => void;
  /** Mark a view as the default (`null` clears it). */
  readonly setDefaultView: (id: string | null) => void;
}

const generateId = (): string => {
  const now = Date.now();
  const suffix = Math.random().toString(36).slice(2, 8);
  return `v_${now}_${suffix}`;
};

export const useSavedViews = (): UseSavedViewsResult => {
  const [views, setViews] = useState<readonly SavedView[]>(() => readViews());
  const [currentViewId, setCurrentViewIdState] = useState<string | null>(() => readCurrentViewId());
  const [defaultViewId, setDefaultViewIdState] = useState<string | null>(() => readDefaultViewId());

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    // Both an intra-tab custom event (dispatched by our writers) *and*
    // the native `storage` event (fired in *other* tabs when localStorage
    // changes) refresh the in-memory copy. The intra-tab event is what
    // keeps two mounted `SavedViewsBar` instances (parent + child after
    // navigation) in sync during a single-page session.
    const listener = () => {
      setViews(readViews());
      setCurrentViewIdState(readCurrentViewId());
      setDefaultViewIdState(readDefaultViewId());
    };
    window.addEventListener(CHANGE_EVENT, listener);
    window.addEventListener('storage', listener);
    return () => {
      window.removeEventListener(CHANGE_EVENT, listener);
      window.removeEventListener('storage', listener);
    };
  }, []);

  const saveView = useCallback(
    (name: string, state: SavedViewState, description?: string): SavedView | null => {
      const trimmed = name.trim().slice(0, VIEW_NAME_MAX_LENGTH);
      const current = readViews();
      if (!trimmed || isViewNameTaken(trimmed, current)) return null;
      const now = Date.now();
      const view: SavedView = {
        id: generateId(),
        name: trimmed,
        description: parseDescription(description),
        createdAt: now,
        updatedAt: now,
        state,
      };
      writeViews([...readViews(), view]);
      writeCurrentViewId(view.id);
      return view;
    },
    []
  );

  const updateViewState = useCallback((id: string, state: SavedViewState) => {
    const next = readViews().map((view) =>
      view.id === id ? { ...view, state, updatedAt: Date.now() } : view
    );
    writeViews(next);
  }, []);

  const setViewDescription = useCallback((id: string, description?: string) => {
    const nextDescription = parseDescription(description);
    const next = readViews().map((view) =>
      view.id === id ? { ...view, description: nextDescription, updatedAt: Date.now() } : view
    );
    writeViews(next);
  }, []);

  const renameView = useCallback((id: string, name: string) => {
    const trimmed = name.trim().slice(0, VIEW_NAME_MAX_LENGTH);
    const current = readViews();
    if (!trimmed || isViewNameTaken(trimmed, current, id)) return;
    const next = current.map((view) =>
      view.id === id ? { ...view, name: trimmed, updatedAt: Date.now() } : view
    );
    writeViews(next);
  }, []);

  // Flip a view's "store time" flag (from the Manage modal). Capturing the
  // range is the caller's job — pass `timeRange` when enabling; it's cleared
  // when disabling.
  const setViewStoreTime = useCallback(
    (id: string, storeTime: boolean, timeRange?: { from: string; to: string }) => {
      const next = readViews().map((view) =>
        view.id === id
          ? {
              ...view,
              updatedAt: Date.now(),
              state: {
                ...view.state,
                storeTime,
                timeRange: storeTime ? (timeRange ?? view.state.timeRange) : undefined,
              },
            }
          : view
      );
      writeViews(next);
    },
    []
  );

  const deleteView = useCallback((id: string) => {
    writeViews(readViews().filter((view) => view.id !== id));
    if (readCurrentViewId() === id) writeCurrentViewId(null);
    // A deleted view can't remain the default.
    if (readDefaultViewId() === id) writeDefaultViewId(null);
  }, []);

  const reorderViews = useCallback((fromIndex: number, toIndex: number) => {
    const current = readViews();
    if (
      fromIndex === toIndex ||
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= current.length ||
      toIndex >= current.length
    ) {
      return;
    }
    const next = [...current];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);
    writeViews(next);
  }, []);

  const setCurrentViewId = useCallback((id: string | null) => writeCurrentViewId(id), []);

  const setDefaultView = useCallback((id: string | null) => writeDefaultViewId(id), []);

  const currentView = views.find((view) => view.id === currentViewId);

  return {
    views,
    currentViewId,
    currentView,
    defaultViewId,
    saveView,
    updateViewState,
    setViewDescription,
    renameView,
    setViewStoreTime,
    deleteView,
    reorderViews,
    setCurrentViewId,
    setDefaultView,
  };
};

// ---------------------------------------------------------------------------
// State equality (drives the "modified" indicator)
// ---------------------------------------------------------------------------

const canonicalFilters = (filters: ActiveTagFilters): Record<string, readonly string[]> => {
  const out: Record<string, readonly string[]> = {};
  for (const key of TAG_KEYS) {
    const values = filters[key] ?? [];
    // Copy + sort so `['a','b']` equals `['b','a']` — filter *order*
    // isn't user-visible, so treating them as different views would
    // spuriously light the "Modified" badge.
    out[key] = [...values].sort();
  }
  return out;
};

// Drop empty selections and sort so `{ os: [] }` equals `{}` and value
// order doesn't spuriously light the "Modified" badge.
const canonicalExtraFilters = (
  extra: ActiveExtraFilters = {}
): Record<string, readonly string[]> => {
  const out: Record<string, readonly string[]> = {};
  for (const key of Object.keys(extra).sort()) {
    const values = extra[key] ?? [];
    if (values.length > 0) out[key] = [...values].sort();
  }
  return out;
};

// Reduce each "+ Add filter" chip to the fields that actually affect the
// in-memory filtering (see `entityMatchesFilters`), ignoring volatile bits
// like `$state` and index refs so re-loading a view doesn't read as modified.
const extractFilterQueryValue = (filter: Filter): unknown => {
  const params = filter.meta?.params;
  // Phrase / match chips often stash the value on `meta.params.query`.
  if (params && typeof params === 'object' && !Array.isArray(params)) {
    const asRecord = params as { query?: unknown };
    if (typeof asRecord.query !== 'undefined') return asRecord.query;
  }
  // "is one of" chips use `meta.params` as a string[] of values.
  if (Array.isArray(params)) return [...params].map(String).sort();
  const query = filter.query as Record<string, unknown> | undefined;
  if (!query) return null;
  // Common shapes from the unified search filter builder.
  if (query.match_phrase && typeof query.match_phrase === 'object') {
    const phrase = Object.values(query.match_phrase as Record<string, unknown>)[0];
    if (phrase && typeof phrase === 'object' && 'query' in (phrase as object)) {
      return (phrase as { query: unknown }).query;
    }
    return phrase ?? null;
  }
  if (query.match && typeof query.match === 'object') {
    const match = Object.values(query.match as Record<string, unknown>)[0];
    if (match && typeof match === 'object' && 'query' in (match as object)) {
      return (match as { query: unknown }).query;
    }
    return match ?? null;
  }
  if (query.bool && typeof query.bool === 'object') {
    // Fallback: stringify the bool clause so distinct combined filters compare.
    return JSON.stringify(query.bool);
  }
  if (query.exists && typeof query.exists === 'object') {
    return (query.exists as { field?: unknown }).field ?? true;
  }
  if (query.range && typeof query.range === 'object') {
    return JSON.stringify(query.range);
  }
  return null;
};

const canonicalQueryFilters = (filters: readonly Filter[] = []) =>
  filters
    .map((filter) => ({
      key: filter.meta?.key ?? null,
      type: filter.meta?.type ?? null,
      negate: Boolean(filter.meta?.negate),
      disabled: Boolean(filter.meta?.disabled),
      query: extractFilterQueryValue(filter),
    }))
    // Stable order so adding filters in different sequences still compares.
    .sort((a, b) => {
      const keyCmp = String(a.key ?? '').localeCompare(String(b.key ?? ''));
      if (keyCmp !== 0) return keyCmp;
      const typeCmp = String(a.type ?? '').localeCompare(String(b.type ?? ''));
      if (typeCmp !== 0) return typeCmp;
      return JSON.stringify(a.query ?? null).localeCompare(JSON.stringify(b.query ?? null));
    });

/** Collapse `__all__` / empty K8s filter values so absent == default. */
const canonicalK8sFilters = (
  filters: SavedViewState['k8sFilters'] | undefined
): Record<string, string> | null => {
  if (!filters) return null;
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(filters)) {
    if (typeof value === 'string' && value.length > 0 && value !== '__all__') {
      out[key] = value;
    }
  }
  return Object.keys(out).length > 0 ? out : null;
};

const canonicalState = (state: SavedViewState) => ({
  category: state.category,
  cloudProvider: state.cloudProvider,
  cloudService: state.cloudService,
  tab: state.tab,
  viewMode: state.viewMode,
  search: state.search,
  filters: canonicalFilters(state.filters),
  extraFilters: canonicalExtraFilters(state.extraFilters),
  queryFilters: canonicalQueryFilters(state.queryFilters),
  storeTime: Boolean(state.storeTime),
  // Only compare the captured range when the view stores time — otherwise a
  // stray value shouldn't light the "Modified" badge.
  timeRange: state.storeTime
    ? { from: state.timeRange?.from ?? '', to: state.timeRange?.to ?? '' }
    : null,
  // Absent group-by == the built-in default, so a legacy view (no field) and a
  // page at the default grouping compare equal and don't spuriously light the
  // "Modified" badge. Order is significant (level 1 vs 2), so don't sort.
  groupBy: [
    ...(state.groupBy && state.groupBy.length > 0
      ? state.groupBy
      : defaultGroupByForScope(state.category)),
  ],
  // Absent page-size == {@link DEFAULT_TABLE_PAGE_SIZE}, so a legacy view without
  // pageSize and a page at the default row count compare equal.
  pageSize: state.pageSize ?? DEFAULT_TABLE_PAGE_SIZE,
  // Per-table page sizes — absent == empty map (all tables at default).
  // Sort keys so `{ a: 10, b: 25 }` equals `{ b: 25, a: 10 }`.
  pageSizes: Object.fromEntries(
    Object.entries(state.pageSizes ?? {}).sort(([a], [b]) => a.localeCompare(b))
  ),
  k8sFilters: canonicalK8sFilters(state.k8sFilters),
  // Absent / all-categories sentinel == every category on All resources.
  categoryFilter:
    state.categoryFilter &&
    state.categoryFilter !== '__all__' &&
    state.categoryFilter !== '__all_categories__'
      ? state.categoryFilter
      : null,
  // Absent / `__all__` == every cloud provider / every resource type.
  cloudProviderFilter:
    state.cloudProviderFilter && state.cloudProviderFilter !== '__all__'
      ? state.cloudProviderFilter
      : null,
  categoryTypeFilter:
    state.categoryTypeFilter && state.categoryTypeFilter !== '__all__'
      ? state.categoryTypeFilter
      : null,
  // Absent / All alerts compare equal, so an older view does not look modified.
  alertsFilter: state.alertsFilter && state.alertsFilter !== 'all' ? state.alertsFilter : null,
});

export const areStatesEqual = (a: SavedViewState, b: SavedViewState): boolean => {
  return JSON.stringify(canonicalState(a)) === JSON.stringify(canonicalState(b));
};

// ---------------------------------------------------------------------------
// Cross-route apply helper
// ---------------------------------------------------------------------------

/**
 * Write a view's `state` to every localStorage slot the entities page
 * reads on mount:
 *
 *   - The category tab / tag filters used by `useCategoryTab` /
 *     `useEntitiesTagFilters`. List / hex stays on the section: a saved
 *     view shows its own mode without replacing the page's preference.
 *   - The pending-search slot (transient — `search` isn't persisted).
 *   - The current-view id (drives the "loaded view" label and the
 *     "Modified" indicator).
 *
 * Callers should invoke this *before* triggering navigation so the
 * destination mount hydrates from the freshly-written values. When the
 * apply is same-route, callers still benefit from calling this (it
 * keeps storage authoritative) and should additionally call the local
 * `useState` setters so the current mount reflects the new state
 * without waiting for a re-hydrate.
 */
export const applyViewToStorage = (view: SavedView): void => {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CATEGORY_TAB_STORAGE_KEY, view.state.tab);
    window.localStorage.setItem(TAG_FILTERS_STORAGE_KEY, JSON.stringify(view.state.filters));
    const preferenceScope = inventoryPreferenceScopeKey(
      view.state.category,
      view.state.cloudProvider,
      view.state.cloudService
    );
    writeScopedPreference(GROUP_BY_BY_SCOPE_STORAGE_KEY, preferenceScope, [
      ...(view.state.groupBy && view.state.groupBy.length > 0
        ? view.state.groupBy
        : defaultGroupByForScope(view.state.category)),
    ]);
    writePageSize(view.state.pageSize ?? DEFAULT_TABLE_PAGE_SIZE);
    writePageSizes(view.state.pageSizes ?? {});
    // Same shape `readInventoryPageFilters` hydrates. Sentinels match the
    // inventory page (`__all_categories__`, `__all__`). The alerts dropdown
    // stays on the section: a saved view must not replace it.
    const k8s = view.state.k8sFilters;
    const sectionAlertsFilter =
      parseStoredAlertsFilter(readInventoryFiltersBlob(preferenceScope)?.alertsFilter) ?? 'all';
    writeInventoryFiltersBlob(preferenceScope, {
      search: view.state.search,
      tagFilters: view.state.filters,
      extraFilters: view.state.extraFilters ?? {},
      queryFilters: view.state.queryFilters ?? [],
      categoryFilter: view.state.categoryFilter ?? '__all_categories__',
      alertsFilter: sectionAlertsFilter,
      k8sResourceType: k8s?.resourceType ?? '__all__',
      k8sCluster: k8s?.cluster ?? '__all__',
      k8sNamespace: k8s?.namespace ?? '__all__',
      k8sDeployment: k8s?.deployment ?? '__all__',
      k8sNode: k8s?.node ?? '__all__',
      cloudProviderFilter: view.state.cloudProviderFilter ?? '__all__',
      categoryTypeFilter: view.state.categoryTypeFilter ?? '__all__',
    });
  } catch {
    // Same trade-off as the other write helpers: the in-memory copy
    // still works for the current session; the view just won't survive
    // a navigation.
  }
  setPendingSearch(view.state.search);
  writeCurrentViewId(view.id);
};
