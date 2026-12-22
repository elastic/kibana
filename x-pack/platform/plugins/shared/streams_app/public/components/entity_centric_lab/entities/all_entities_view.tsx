/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useHistory, useLocation } from 'react-router-dom';
import useObservable from 'react-use/lib/useObservable';
import type { Filter, Query } from '@kbn/es-query';
import {
  EuiButton,
  EuiButtonEmpty,
  EuiButtonGroup,
  EuiButtonIcon,
  EuiComboBox,
  EuiConfirmModal,
  EuiFieldSearch,
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiSpacer,
  EuiSuperDatePicker,
  EuiTitle,
  EuiTourStep,
  EuiEmptyPrompt,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';
import moment from 'moment';
import type { AppHeaderMenu, AppHeaderTab } from '@kbn/app-header';
import { i18n } from '@kbn/i18n';

// The Streams page body is a column flex container with `height: 100%`.
// `EuiFlexGroup` bakes `flex-grow: 1` into its CSS with no prop to disable
// it, so any EuiFlexGroup used as a "toolbar" row would absorb the empty
// vertical space freed up when filtering shrinks the grid below — the
// "each new filter adds more space" symptom. Pin `flex-grow` to `0` so
// toolbars stay at content height.
const NO_GROW = css`
  flex-grow: 0;
`;

/** Toolbar rows that should reflow when the flyout narrows the inventory width. */
const INVENTORY_TOOLBAR_WRAP = css`
  flex-grow: 0;
  flex-wrap: wrap;
  row-gap: 8px;
`;

/** Sentinel for the top-level category filter ("All categories"). */
const CATEGORY_FILTER_ALL = '__all_categories__';

import {
  EntityFlyout,
  EntityFlyoutServicesProvider,
  alertRowToStableRuleUuid,
  entityTypeToKind,
  inferEntityKind,
  isEntityTypeEnabled,
  resolveEntityTypeIdForName,
  resolveHostedApmServiceNames,
  type EntityKind,
  type EntitySelectionContext,
  type DashboardPreviewRequest,
} from '@kbn/entity-centric-lab-flyout';
import { InventoryDashboardPreviewFlyout } from './inventory_dashboard_preview_flyout';
import { StreamsFlyoutChartPanel } from './flyout_chart_panel';
import { InfrastructureExperienceBanner, LabTruncationCallout } from './inventory_notices';
import { FAKE_ENTITY_TYPES } from '../fake_entity_types';
import { K8sDetailDashboard } from './k8s_detail_dashboard';

/**
 * Last-ditch fallback when neither the entity's `.type` string nor any
 * curated row in the Manage entity types table matches the displayed
 * entity. Keyed by {@link EntityKind} so the cog icon at least lands
 * the user on a related row instead of the cross-category list.
 * Inferred-only kinds (`'middleware'`, `'llm'`, ...) intentionally
 * fall through — they don't have a deterministic single row.
 */
const KIND_TO_FALLBACK_ENTITY_TYPE_ID: Partial<Record<EntityKind, string>> = {
  service: 'apm-service',
  cluster: 'k8s-cluster',
  node: 'k8s-node',
  pod: 'k8s-pod',
  // Hosts cover Bare-metal and VM rows — pick the first as the
  // fallback; the typed lookup below resolves the exact one when the
  // entity's `.type` is known.
  host: 'bare-metal-host',
};

/**
 * Find the Manage entity types row whose `name` equals the entity's
 * `.type` string (case-insensitive). When present this is the
 * tightest possible link target for the cog — clicking from a
 * `Bare-metal` host lands on the `bare-metal-host` form, clicking
 * from a `VM` host lands on `vm-host`, etc.
 */
const findEntityTypeIdByName = (typeName: string | undefined): string | undefined => {
  if (!typeName) return undefined;
  const lower = typeName.toLowerCase();
  return FAKE_ENTITY_TYPES.find((entityType) => entityType.name.toLowerCase() === lower)?.id;
};
import { StreamsAppHeader, StreamsAppPageTemplate } from '../../streams_app_page_template';
import { useStreamsAppRouter } from '../../../hooks/use_streams_app_router';
import { useKibana } from '../../../hooks/use_kibana';
import datemath from '@kbn/datemath';
import { useTimeRange } from '../../../hooks/use_time_range';
import { useTimeRangeUpdate } from '../../../hooks/use_time_range_update';
import { useTimefilter } from '../../../hooks/use_timefilter';
import type {
  ActiveExtraFilters,
  ActiveTagFilters,
  Entity,
  EntityCategoryId,
} from './fake_entities';
import {
  AWS_REINVENT_TYPE_ORDER,
  awsReinventTypeLabel,
  getCloudProvider,
  getCloudService,
  inventoryHeaderBadges,
  type CloudProviderId,
} from './cloud_providers';
import { useCloudHierarchyEnabled } from './use_cloud_hierarchy';
import {
  EMPTY_EXTRA_FILTERS,
  EMPTY_TAG_FILTERS,
  TAG_KEYS,
  getVisibleTagKeys,
  buildFakeEntities,
  categoriesIncludingAws,
  getCategoryDescriptor,
  getCategoryExtraFilters,
  getExtraFacets,
  getTagFacets,
  getVisibleEntityCategories,
  isCategoryHiddenInElasticOn,
  isElasticOnDefaultEmptyCategory,
  matchesExtraFilters,
  matchesTagFilters,
} from './fake_entities';
import { podPhaseBadgeForEntity } from './bucket_metrics';
import {
  GroupedGridView,
  type HexTileFilterForHandler,
  type HexTileRelatedFilterHandler,
} from './grouped_grid_view';
import type { HexTileRelatedFilterApplyArgs } from './hex_tile_related_filters';
import {
  buildK8sFlyoutRelatedResources,
  enrichK8sFlyoutOverviewDetails,
} from './flyout_k8s_related_resources';
// CloudSideNav removed — cloud entities now live under functional categories.
import { EntitiesListView } from './entities_list_view';
import { GeomapView } from './geomap_view';
import { EntitiesTagFilters } from './entities_tag_filters';
import { EntityExtraFilters } from './entity_extra_filters';
import {
  ALERTS_FILTER_ALL,
  ALERTS_FILTER_QUERY_PARAM,
  EntityAlertsFilter,
  matchesAlertsFilter,
  parseAlertsFilterFromSearch,
  type AlertsFilterId,
} from './entity_alerts_filter';
import { InventorySummaryCards } from './inventory_summary_cards';
import { entityAlertBadgePresentation, entityInMaintenanceCount } from './entity_alert_badge';
import { EntityGroupByControls } from './entity_group_by_controls';
import { labThing, labThings, labThingsLabel } from '../lab_terminology';
import { VariationProvider, useVariation, useVariationContext } from './variation_context';
import { openManageSavedViews } from './nav_latest';
import { VariationSwitcher } from './variation_switcher';
import {
  hiddenEntityTabIds,
  type DataVariation,
  type DetailVariation,
  type FlyoutPresentationVariation,
} from './variation_registry';
import {
  getInventoryPushShellCss,
  inventoryPushBodyCss,
  inventoryPushFlexItemCss,
  useInventoryPushInsetPx,
} from './inventory_push_inset';
import emptyStateIllustration from './assets/empty_state_illustration.png';
import addDataPageImage from './assets/add_data_page.png';
import { OldExperiencePage, consumeTourFlag } from './transition_modal';
import { SecurityGroupingView } from './security_grouping_view';
import {
  defaultGroupByForScope,
  PREVIOUS_DEFAULT_GROUP_BY,
  getGroupByFields,
  isCategoryTypeGroupBy,
  resolveGroupByFields,
  type GroupByFieldDef,
  type GroupByFieldId,
} from './entity_group_by';
import {
  KUBERNETES_FILTER_ALL,
  KUBERNETES_RESOURCE_TYPE_ALL,
  KubernetesClusterFilter,
  KubernetesDeploymentFilter,
  KubernetesNamespaceFilter,
  KubernetesNodeFilter,
  KubernetesResourceTypeFilter,
  assignClusterForEntity,
  filterEntitiesByResourceType,
  filterKubernetesEntities,
  getKubernetesClusterNames,
  getKubernetesDeploymentNames,
  getKubernetesNamespaceNames,
  getKubernetesNodeNames,
  resourceTypeFilterVisibility,
  CATEGORY_RESOURCE_TYPE_ALL,
  CategoryResourceTypeFilter,
  getEntityTypeLabels,
  filterEntitiesByCategoryType,
} from './kubernetes_cluster_filter';
import type { KubernetesResourceType } from './kubernetes_cluster_filter';
import {
  CLOUD_PROVIDER_FILTER_ALL,
  CloudProviderFilter,
  filterEntitiesByProvider,
} from './cloud_provider_filter';
import { AllEntitiesOverviewView } from './all_entities_overview_view';
import { MonitoringAssetsView } from './monitoring_assets_view';
import { SavedViewsBar } from './saved_views_bar';
import { SaveViewButton } from './save_view_button';
import { compileEntityKql, entityMatchesFilters } from './entity_kql';
import {
  applyK8sInventoryCellFilter,
  resolveK8sCellFilterTarget,
} from './k8s_inventory_cell_filter';
import type { BucketKey } from './bucket_metrics';
import { useEntityLabDataView } from './use_entity_lab_data_view';
import { useEntityValueSuggestions } from './use_entity_value_suggestions';
import { EntityErrorBoundary } from './entity_error_boundary';
import {
  EntityLabAlertDetailFlyoutHost,
  type EntityLabAlertDetailFlyoutRequest,
} from './entity_lab_alert_detail_flyout_host';
import { EntityLabAlertDetailMockFlyout } from './entity_lab_alert_detail_mock_flyout';
import {
  EntityLabRuleSummaryFlyout,
  type EntityLabRuleDetailFlyoutRequest,
} from './entity_lab_rule_summary_flyout';
import { StreamsElasticOnAlertsTab } from './streams_elastic_on_alerts_tab';
import {
  CATEGORY_TAB_STORAGE_KEY,
  GROUP_BY_BY_SCOPE_STORAGE_KEY,
  GROUP_BY_CATEGORY_TYPE_DEFAULT_MIGRATION_KEY,
  LIST_DENSITY_STORAGE_KEY,
  PAGE_SIZE_CHANGE_EVENT,
  VIEW_MODE_BY_SCOPE_STORAGE_KEY,
  inventoryPreferenceScopeKey,
  readInventoryFiltersBlob,
  readScopedPreference,
  writeInventoryFiltersBlob,
  writeScopedPreference,
  readPageSizes,
  writePageSizes,
} from './storage_keys';
import { DEFAULT_LIST_DENSITY, isListDensity, type ListDensity } from './list_density';
import { ListDisplayOptionsPopover } from './list_display_options_popover';
import {
  encodeInventorySharePayload,
  INVENTORY_SHARE_QUERY_KEY,
  readInventorySharePayloadFromSearch,
} from './inventory_share_url';
import {
  applyViewToStorage,
  areStatesEqual,
  readActiveSavedViewMode,
  consumePendingSearch,
  hasAppliedDefaultThisSession,
  markDefaultAppliedThisSession,
  readLastLoadedViewForScope,
  writeLastLoadedViewForScope,
  useSavedViews,
  type SavedView,
  type SavedViewState,
} from './use_saved_views';

/**
 * Tabs shown on the category-scoped pages. `inventory` is the existing
 * search / filter / grid-list-geomap surface; `monitoring` swaps the body
 * for the Overview view (integration assets + operational signals). The
 * same tab pair is now shown on the cross-category `/entities` page,
 * where the Overview aggregates every category into one collapsible
 * stack (see `AllEntitiesOverviewView`) — this gives users a single
 * "what's happening everywhere" landing surface without forcing them
 * to click into each category.
 */
type CategoryTab = 'inventory' | 'monitoring';

type ViewMode = 'grid' | 'list' | 'geomap';

const isViewMode = (value: unknown): value is ViewMode =>
  value === 'grid' || value === 'list' || value === 'geomap';

/**
 * Remember a value per inventory page. Switching left-nav category reads
 * that page's slot; a page with no stored choice uses `read`'s fallback.
 * The scope check during render covers a param change that does not remount
 * this view (Hosts → Kubernetes share one route component).
 */
const useScopedStoredState = <T,>(
  scopeKey: string,
  read: (scope: string) => T,
  write: (scope: string, value: T) => void
): [T, (next: T | ((prev: T) => T)) => void] => {
  const [activeScope, setActiveScope] = useState(scopeKey);
  const [value, setValue] = useState<T>(() => read(scopeKey));
  // Handlers created on the first page (`[]` deps) keep calling this setter
  // after a left-nav change that does not remount the view. Read the scope
  // at write time so those updates land on the page that is open now.
  const scopeRef = useRef(scopeKey);
  const writeRef = useRef(write);
  scopeRef.current = scopeKey;
  writeRef.current = write;
  if (activeScope !== scopeKey) {
    setActiveScope(scopeKey);
    setValue(read(scopeKey));
  }
  const setValueAndPersist = useCallback((next: T | ((prev: T) => T)) => {
    setValue((prev) => {
      const resolved = typeof next === 'function' ? (next as (prev: T) => T)(prev) : next;
      writeRef.current(scopeRef.current, resolved);
      return resolved;
    });
  }, []);
  return [value, setValueAndPersist];
};

const readStoredViewMode = (scope: string, fallback: ViewMode): ViewMode => {
  const raw = readScopedPreference(VIEW_MODE_BY_SCOPE_STORAGE_KEY, scope);
  return isViewMode(raw) ? raw : fallback;
};

const writeStoredViewMode = (scope: string, mode: ViewMode): void => {
  writeScopedPreference(VIEW_MODE_BY_SCOPE_STORAGE_KEY, scope, mode);
};

/**
 * Mode to show for a page that was opened on a saved view or a shared URL.
 * Falls through to the section preference when neither is present.
 */
const readViewModeForScope = (scope: string, fallback: ViewMode): ViewMode => {
  if (typeof window !== 'undefined') {
    const shared = readInventorySharePayloadFromSearch(window.location.search);
    if (shared) {
      const sharedScope = inventoryPreferenceScopeKey(
        shared.category,
        shared.cloudProvider,
        shared.cloudService
      );
      if (sharedScope === scope) return shared.viewMode;
    }
    const savedMode = readActiveSavedViewMode(scope);
    if (savedMode) return savedMode;
  }
  return readStoredViewMode(scope, fallback);
};

/**
 * List / hex for this inventory page only. Kubernetes can stay on the hex
 * map while Hosts stays on the list. Writes are skipped unless
 * `persistRef` is set, so applying a saved view does not replace the
 * section's own choice.
 */
const useEntitiesViewMode = (
  scopeKey: string,
  fallback: ViewMode,
  persistRef: React.MutableRefObject<boolean>
): [ViewMode, (next: ViewMode) => void] => {
  const read = useCallback((scope: string) => readViewModeForScope(scope, fallback), [fallback]);
  const write = useCallback(
    (scope: string, mode: ViewMode) => {
      if (!persistRef.current) return;
      writeStoredViewMode(scope, mode);
    },
    [persistRef]
  );
  return useScopedStoredState(scopeKey, read, write);
};

/**
 * Page-level list density (Compact / Normal / Expanded) shared by every
 * table on the inventory list view. Personal preference only — not part
 * of saved views.
 */
const useListDensity = (): [ListDensity, (next: ListDensity) => void] => {
  const [density, setDensityState] = useState<ListDensity>(() => {
    if (typeof window === 'undefined') return DEFAULT_LIST_DENSITY;
    try {
      const raw = window.localStorage.getItem(LIST_DENSITY_STORAGE_KEY);
      return isListDensity(raw) ? raw : DEFAULT_LIST_DENSITY;
    } catch {
      return DEFAULT_LIST_DENSITY;
    }
  });
  const setDensity = useCallback((next: ListDensity) => {
    setDensityState(next);
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(LIST_DENSITY_STORAGE_KEY, next);
    } catch {
      // Storage blocked — keep the in-memory value for this session.
    }
  }, []);
  return [density, setDensity];
};

// --- Page-size persistence -------------------------------------------
//
// Per-table rows-per-page choices are persisted in localStorage as a
// `Record<tableKey, size>` map. Each table/grid section reads and writes
// its own entry so changing one table doesn't affect others. The parent
// tracks the map via `usePageSizes` for inclusion in `currentViewState`
// (saved views) and re-reads it whenever any table fires a change event.
// The legacy single-value `pageSize` is kept for backward compat with
// older saved views.

const usePageSizes = (): [Record<string, number>, (next: Record<string, number>) => void] => {
  const [pageSizes, setPageSizesState] = useState<Record<string, number>>(readPageSizes);
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const listener = () => setPageSizesState(readPageSizes());
    window.addEventListener(PAGE_SIZE_CHANGE_EVENT, listener);
    window.addEventListener('storage', listener);
    return () => {
      window.removeEventListener(PAGE_SIZE_CHANGE_EVENT, listener);
      window.removeEventListener('storage', listener);
    };
  }, []);
  const setPageSizesAndPersist = useCallback((next: Record<string, number>) => {
    setPageSizesState(next);
    writePageSizes(next);
  }, []);
  return [pageSizes, setPageSizesAndPersist];
};

// --- Category-tab persistence ----------------------------------------
//
// The Overview/Inventory tab is a personal preference shared across
// categories. Filters are not: each inventory page keeps its own set.

const isCategoryTab = (value: unknown): value is CategoryTab =>
  value === 'inventory' || value === 'monitoring';

const useCategoryTab = (): [CategoryTab, (next: CategoryTab) => void] => {
  const [tab, setTabState] = useState<CategoryTab>(() => {
    if (typeof window === 'undefined') return 'monitoring';
    try {
      const raw = window.localStorage.getItem(CATEGORY_TAB_STORAGE_KEY);
      return isCategoryTab(raw) ? raw : 'monitoring';
    } catch {
      return 'monitoring';
    }
  });
  const setTab = useCallback((next: CategoryTab) => {
    setTabState(next);
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(CATEGORY_TAB_STORAGE_KEY, next);
    } catch {
      // Storage blocked / quota exceeded — the in-memory value still
      // works, the choice just won't survive the next navigation.
    }
  }, []);
  return [tab, setTab];
};

/**
 * Filters for one inventory page (All entities, Kubernetes, Hosts, …).
 * Each left-nav page keeps its own copy so leaving and coming back
 * restores the search, chips, and facet selections.
 */
interface InventoryPageFilters {
  readonly search: string;
  readonly tagFilters: ActiveTagFilters;
  readonly extraFilters: ActiveExtraFilters;
  readonly queryFilters: Filter[];
  readonly categoryFilter: string;
  readonly alertsFilter: AlertsFilterId;
  readonly k8sResourceType: KubernetesResourceType;
  readonly k8sCluster: string;
  readonly k8sNamespace: string;
  readonly k8sDeployment: string;
  readonly k8sNode: string;
  readonly cloudProviderFilter: string;
  readonly categoryTypeFilter: string;
}

const DEFAULT_INVENTORY_FILTERS: InventoryPageFilters = {
  search: '',
  tagFilters: EMPTY_TAG_FILTERS,
  extraFilters: EMPTY_EXTRA_FILTERS,
  queryFilters: [],
  categoryFilter: CATEGORY_FILTER_ALL,
  alertsFilter: ALERTS_FILTER_ALL,
  k8sResourceType: KUBERNETES_RESOURCE_TYPE_ALL,
  k8sCluster: KUBERNETES_FILTER_ALL,
  k8sNamespace: KUBERNETES_FILTER_ALL,
  k8sDeployment: KUBERNETES_FILTER_ALL,
  k8sNode: KUBERNETES_FILTER_ALL,
  cloudProviderFilter: CLOUD_PROVIDER_FILTER_ALL,
  categoryTypeFilter: CATEGORY_RESOURCE_TYPE_ALL,
};

const stringListRecord = (raw: unknown): Record<string, readonly string[]> | undefined => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const next: Record<string, readonly string[]> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (Array.isArray(value) && value.every((entry) => typeof entry === 'string')) {
      next[key] = value as readonly string[];
    }
  }
  return next;
};

const parseTagFiltersValue = (raw: unknown): ActiveTagFilters => {
  const source = stringListRecord(raw);
  if (!source) return EMPTY_TAG_FILTERS;
  const next: Record<string, readonly string[]> = {};
  for (const key of TAG_KEYS) {
    next[key] = source[key] ?? [];
  }
  return next as ActiveTagFilters;
};

const parseAlertsFilterValue = (raw: unknown): AlertsFilterId =>
  raw === 'all' || raw === 'active' || raw === 'no_setup' || raw === 'no_active'
    ? raw
    : ALERTS_FILTER_ALL;

const readInventoryPageFilters = (scope: string): InventoryPageFilters => {
  const blob = readInventoryFiltersBlob(scope);
  if (!blob) return DEFAULT_INVENTORY_FILTERS;
  const asString = (value: unknown, fallback: string): string =>
    typeof value === 'string' ? value : fallback;
  return {
    search: asString(blob.search, ''),
    tagFilters: parseTagFiltersValue(blob.tagFilters),
    extraFilters: stringListRecord(blob.extraFilters) ?? EMPTY_EXTRA_FILTERS,
    queryFilters: Array.isArray(blob.queryFilters) ? (blob.queryFilters as Filter[]) : [],
    categoryFilter: asString(blob.categoryFilter, CATEGORY_FILTER_ALL),
    alertsFilter: parseAlertsFilterValue(blob.alertsFilter),
    k8sResourceType: asString(blob.k8sResourceType, KUBERNETES_RESOURCE_TYPE_ALL),
    k8sCluster: asString(blob.k8sCluster, KUBERNETES_FILTER_ALL),
    k8sNamespace: asString(blob.k8sNamespace, KUBERNETES_FILTER_ALL),
    k8sDeployment: asString(blob.k8sDeployment, KUBERNETES_FILTER_ALL),
    k8sNode: asString(blob.k8sNode, KUBERNETES_FILTER_ALL),
    cloudProviderFilter: asString(blob.cloudProviderFilter, CLOUD_PROVIDER_FILTER_ALL),
    categoryTypeFilter: asString(blob.categoryTypeFilter, CATEGORY_RESOURCE_TYPE_ALL),
  };
};

const useInventoryPageFilters = (
  scopeKey: string,
  persistAlertsFilterRef: React.MutableRefObject<boolean>
) => {
  const write = useCallback(
    (scope: string, filters: InventoryPageFilters) => {
      // A saved view shows its own alerts filter without storing it on the section.
      const alertsFilter = persistAlertsFilterRef.current
        ? filters.alertsFilter
        : readInventoryPageFilters(scope).alertsFilter;
      writeInventoryFiltersBlob(scope, { ...filters, alertsFilter });
    },
    [persistAlertsFilterRef]
  );
  const [filters, setFilters] = useScopedStoredState(scopeKey, readInventoryPageFilters, write);
  const patch = useCallback(
    (partial: Partial<InventoryPageFilters>) => {
      setFilters((prev) => ({ ...prev, ...partial }));
    },
    [setFilters]
  );
  const setSearch = useCallback((next: string) => patch({ search: next }), [patch]);
  const setActiveTagFilters: React.Dispatch<React.SetStateAction<ActiveTagFilters>> = useCallback(
    (next) => {
      setFilters((prev) => ({
        ...prev,
        tagFilters: typeof next === 'function' ? next(prev.tagFilters) : next,
      }));
    },
    [setFilters]
  );
  const setActiveExtraFilters: React.Dispatch<React.SetStateAction<ActiveExtraFilters>> =
    useCallback(
      (next) => {
        setFilters((prev) => ({
          ...prev,
          extraFilters: typeof next === 'function' ? next(prev.extraFilters) : next,
        }));
      },
      [setFilters]
    );
  const setLabFilters = useCallback((next: Filter[]) => patch({ queryFilters: next }), [patch]);
  const setCategoryFilter = useCallback((next: string) => patch({ categoryFilter: next }), [patch]);
  const setAlertsFilter = useCallback(
    (next: AlertsFilterId) => patch({ alertsFilter: next }),
    [patch]
  );
  const setK8sResourceType = useCallback(
    (next: KubernetesResourceType) => patch({ k8sResourceType: next }),
    [patch]
  );
  const setK8sClusterFilter = useCallback((next: string) => patch({ k8sCluster: next }), [patch]);
  const setK8sNamespaceFilter = useCallback(
    (next: string) => patch({ k8sNamespace: next }),
    [patch]
  );
  const setK8sDeploymentFilter = useCallback(
    (next: string) => patch({ k8sDeployment: next }),
    [patch]
  );
  const setK8sNodeFilter = useCallback((next: string) => patch({ k8sNode: next }), [patch]);
  const setCloudProviderFilter = useCallback(
    (next: string) => patch({ cloudProviderFilter: next }),
    [patch]
  );
  const setCategoryTypeFilter = useCallback(
    (next: string) => patch({ categoryTypeFilter: next }),
    [patch]
  );
  return {
    search: filters.search,
    setSearch,
    activeTagFilters: filters.tagFilters,
    setActiveTagFilters,
    activeExtraFilters: filters.extraFilters,
    setActiveExtraFilters,
    labFilters: filters.queryFilters,
    setLabFilters,
    categoryFilter: filters.categoryFilter,
    setCategoryFilter,
    alertsFilter: filters.alertsFilter,
    setAlertsFilter,
    k8sResourceType: filters.k8sResourceType,
    setK8sResourceType,
    k8sClusterFilter: filters.k8sCluster,
    setK8sClusterFilter,
    k8sNamespaceFilter: filters.k8sNamespace,
    setK8sNamespaceFilter,
    k8sDeploymentFilter: filters.k8sDeployment,
    setK8sDeploymentFilter,
    k8sNodeFilter: filters.k8sNode,
    setK8sNodeFilter,
    cloudProviderFilter: filters.cloudProviderFilter,
    setCloudProviderFilter,
    categoryTypeFilter: filters.categoryTypeFilter,
    setCategoryTypeFilter,
  };
};

// --- Group-by persistence (ElasticOn) -------------------------------
//
// Stored per inventory page, same scope as the list / hex choice.
// `applyViewToStorage` writes the destination page's slot before a
// route change. A page that has never been customised falls back to
// Category, then Entity type. A stored Category-only choice from the
// previous default is rewritten once to that pair.

const MAX_STORED_GROUPINGS = 3;

const parseStoredGroupByValue = (raw: unknown, scope: string): GroupByFieldId[] => {
  if (Array.isArray(raw) && raw.every((item) => typeof item === 'string')) {
    // Keep an explicit choice, including an empty array ("ungrouped").
    // Only a missing value falls back to that page's default.
    return (raw as GroupByFieldId[]).slice(0, MAX_STORED_GROUPINGS);
  }
  return [...defaultGroupByForScope(scope)];
};

const isPreviousCategoryOnlyDefault = (raw: unknown): boolean =>
  Array.isArray(raw) &&
  raw.length === PREVIOUS_DEFAULT_GROUP_BY.length &&
  raw.every((id, index) => id === PREVIOUS_DEFAULT_GROUP_BY[index]);

/** Rewrite a stored Category-only default to Category → Type, once. */
const migrateCategoryOnlyGroupByDefault = (): void => {
  if (typeof window === 'undefined') return;
  try {
    if (window.localStorage.getItem(GROUP_BY_CATEGORY_TYPE_DEFAULT_MIGRATION_KEY) === 'done') {
      return;
    }
    const raw = window.localStorage.getItem(GROUP_BY_BY_SCOPE_STORAGE_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const map = parsed as Record<string, unknown>;
        let changed = false;
        for (const [scope, value] of Object.entries(map)) {
          if (isPreviousCategoryOnlyDefault(value)) {
            map[scope] = [...defaultGroupByForScope(scope)];
            changed = true;
          }
        }
        if (changed) {
          window.localStorage.setItem(GROUP_BY_BY_SCOPE_STORAGE_KEY, JSON.stringify(map));
        }
      }
    }
    window.localStorage.setItem(GROUP_BY_CATEGORY_TYPE_DEFAULT_MIGRATION_KEY, 'done');
  } catch {
    // Storage blocked or the blob is not JSON.
  }
};

const readStoredGroupBy = (scope: string): GroupByFieldId[] => {
  migrateCategoryOnlyGroupByDefault();
  return parseStoredGroupByValue(readScopedPreference(GROUP_BY_BY_SCOPE_STORAGE_KEY, scope), scope);
};

const writeStoredGroupBy = (scope: string, next: GroupByFieldId[]): void => {
  writeScopedPreference(GROUP_BY_BY_SCOPE_STORAGE_KEY, scope, next);
};

const useEntitiesGroupBy = (
  scopeKey: string
): [GroupByFieldId[], (next: GroupByFieldId[]) => void] => {
  const read = useCallback((scope: string) => readStoredGroupBy(scope), []);
  const write = useCallback((scope: string, next: GroupByFieldId[]) => {
    writeStoredGroupBy(scope, next);
  }, []);
  return useScopedStoredState(scopeKey, read, write);
};

const VIEW_MODE_OPTIONS = [
  {
    id: 'list' as const,
    label: i18n.translate('xpack.streams.entityCentricLab.entities.viewMode.list', {
      defaultMessage: 'List',
    }),
    iconType: 'list',
  },
  {
    id: 'grid' as const,
    label: i18n.translate('xpack.streams.entityCentricLab.entities.viewMode.grid', {
      defaultMessage: 'Grouped grid',
    }),
    iconType: 'apps',
  },
  {
    id: 'geomap' as const,
    label: i18n.translate('xpack.streams.entityCentricLab.entities.viewMode.geomap', {
      defaultMessage: 'Geomap',
    }),
    iconType: 'map',
  },
];

interface AllEntitiesViewProps {
  /**
   * When set, the view is scoped to a single category — it shows only
   * entities whose `category` matches, and the page title swaps from
   * "All entities" to the descriptor's label + icon. Used by the category
   * routes (e.g. `/entities/hosts`) which mount this component through
   * `CategoryEntitiesView`. Undefined (the default) renders the full
   * cross-category page mounted at `/entities`.
   */
  readonly categoryScope?: EntityCategoryId;
  /**
   * Cloud provider scope (`aws` / `gcp` / `azure`) for the
   * `/entities/cloud/{provider}` route. Always paired with
   * `categoryScope="cloud"`. Narrows the slice to that provider and
   * swaps the header to the provider label + logo.
   */
  readonly cloudProviderScope?: CloudProviderId;
  /**
   * Cloud service scope (e.g. `ec2`) for the
   * `/entities/cloud/{provider}/{service}` route. Requires
   * `cloudProviderScope`. Narrows the slice to that service.
   */
  readonly cloudServiceScope?: string;
}

/**
 * Compute the Phase 1 alerts badge from an entity's `alerts` field.
 * Returns an `{ label, color }` object suitable for `EntityFlyout.alertsBadge`.
 */
/** Maps our internal category IDs to the onboarding page's `?category=` param. */
const ONBOARDING_CATEGORY_MAP: Partial<Record<EntityCategoryId, string>> = {
  hosts: 'host',
  cloud: 'cloud',
  kubernetes: 'kubernetes',
  databases: 'database',
  services: 'application',
  networking: 'network',
  middlewares: 'messaging',
  llms: 'aiml',
};

const scenarioBannerDismissedKey = (scenario: string) =>
  `elasticOn_scenarioBannerDismissed_${scenario}`;

const readScenarioBannerDismissed = (scenario: string): boolean => {
  if (typeof window === 'undefined') {
    return false;
  }
  try {
    return sessionStorage.getItem(scenarioBannerDismissedKey(scenario)) === 'true';
  } catch {
    return false;
  }
};

const persistScenarioBannerDismissed = (scenario: string): void => {
  try {
    sessionStorage.setItem(scenarioBannerDismissedKey(scenario), 'true');
  } catch {
    // ignore
  }
};

/** Inventory-backed alerts override for flyout tab data (`null` = no rules configured). */
const inventoryAlertsActiveOverride = (entity: Entity | undefined): number | null | undefined => {
  if (!entity) {
    return undefined;
  }
  if (entity.alerts === undefined) {
    return null;
  }
  return entity.alerts.active;
};

const computeAlertsBadge = (
  entity: Entity | undefined
):
  | { label: string; color: string; tooltip?: string; showMaintenanceIcon?: boolean }
  | undefined => {
  if (!entity) return undefined;
  const presentation = entityAlertBadgePresentation(entity);
  const maintenance =
    presentation.inMaintenance > 0
      ? { tooltip: presentation.tooltip, showMaintenanceIcon: true }
      : {};
  if (!entity.alerts) {
    return { label: 'No alert set up', color: 'hollow' };
  }
  const { active } = entity.alerts;
  if (active > 0) {
    return {
      label: `${active} active alert${active === 1 ? '' : 's'}`,
      color: 'danger',
      ...maintenance,
    };
  }
  return { label: '0 active alerts', color: 'success' };
};

const AddObservabilityDataEmptyPrompt = ({
  categoryScope,
}: {
  readonly categoryScope?: EntityCategoryId;
}) => {
  const {
    core: {
      http: { basePath },
    },
  } = useKibana();

  const addDataHref = useMemo(() => {
    const onboardingCategory = categoryScope
      ? (ONBOARDING_CATEGORY_MAP[categoryScope] ?? categoryScope)
      : undefined;
    const appPath = `/app/observabilityOnboarding${
      onboardingCategory ? `?category=${encodeURIComponent(onboardingCategory)}` : ''
    }`;
    return basePath.prepend(appPath);
  }, [basePath, categoryScope]);

  return (
    <EuiEmptyPrompt
      icon={<img src={emptyStateIllustration} alt="" width={120} />}
      title={
        <h2>
          {i18n.translate('xpack.streams.entityCentricLab.entities.emptyState.title', {
            defaultMessage: 'Add Observability data',
          })}
        </h2>
      }
      body={
        <p>
          {i18n.translate('xpack.streams.entityCentricLab.entities.emptyState.body', {
            defaultMessage:
              'Connect your systems and get full visibility into logs, metrics, and traces.',
          })}
        </p>
      }
      actions={[
        <EuiButton fill iconType="plusCircle" key="add-data" href={addDataHref}>
          {i18n.translate('xpack.streams.entityCentricLab.entities.emptyState.addData', {
            defaultMessage: 'Add data',
          })}
        </EuiButton>,
      ]}
    />
  );
};

const AddDataOverlay = ({ onClose }: { readonly onClose: () => void }) => {
  const { euiTheme } = useEuiTheme();
  return createPortal(
    <div
      css={css`
        position: fixed;
        inset: 0;
        z-index: 100000;
        background: ${euiTheme.colors.backgroundBasePlain};
        overflow-y: auto;
      `}
    >
      <EuiButtonIcon
        iconType="cross"
        aria-label="Close"
        onClick={onClose}
        css={css`
          position: fixed;
          top: 16px;
          right: 16px;
          z-index: 100001;
        `}
        color="text"
        display="base"
        size="m"
      />
      <img
        src={addDataPageImage}
        alt="Add Observability data"
        css={css`
          width: 100%;
          display: block;
        `}
      />
    </div>,
    document.body
  );
};

const NEW_INFRA_EXPERIENCE_UI_SETTING = 'observability:newInfraExperience';
/** Per-user new experience. Missing or "on" means the new experience is on. */
const PERSONAL_NEW_EXPERIENCE_KEY = 'elasticOn_personalNewExperience';

const readPersonalNewExperience = (): boolean => {
  try {
    return window.localStorage.getItem(PERSONAL_NEW_EXPERIENCE_KEY) !== 'off';
  } catch {
    return true;
  }
};

const writePersonalNewExperience = (enabled: boolean): void => {
  try {
    window.localStorage.setItem(PERSONAL_NEW_EXPERIENCE_KEY, enabled ? 'on' : 'off');
  } catch {
    // ignore
  }
};
const TRANSITION_COMPLETED_SESSION_KEY = 'elasticOn_transitionCompleted';
const HAS_REVERTED_TO_CLASSIC_SESSION_KEY = 'elasticOn_hasRevertedToClassic';
const PENDING_TRANSITION_MODAL_SESSION_KEY = 'elasticOn_pendingTransitionModal';

const ADVANCED_SETTINGS_NEW_INFRA_PATH = '/app/management/kibana/settings?query=newInfraExperience';

const AllEntitiesViewInner = ({
  categoryScope,
  cloudProviderScope,
  cloudServiceScope,
}: AllEntitiesViewProps = {}) => {
  const { euiTheme } = useEuiTheme();
  const router = useStreamsAppRouter();
  // Reactive location: the Latest nav's "Saved views" links carry a
  // `?loadView=<id>` param we resolve + apply (see effect below). Reading via
  // react-router keeps the apply working whether the click remounts this
  // component (cross-category) or just updates the query on the current route
  // (same-category).
  const location = useLocation();
  const history = useHistory();
  const {
    core: {
      application,
      http: { basePath },
      notifications,
      uiSettings,
    },
    dependencies: {
      start: { agentBuilder, charts, unifiedSearch, observability },
    },
  } = useKibana();
  // Lab experience mode (Stack Management → Advanced Settings → Discover). The
  // key is inlined to avoid a cross-plugin import of Discover internals; it is
  // a stable public contract registered in `discover/server/ui_settings.ts`.
  // In `infraShortTerm` mode we strip every "Manage entity types" affordance
  // (toolbar button + flyout cog) and reduce the flyout tab set. We subscribe
  // to the setting live so flipping modes takes effect on re-render rather than
  // relying on a full page reload (a one-shot read is computed only at mount,
  // which left this stale after switching between modes).
  const labMode = useObservable(
    uiSettings.get$<string>('discover:labMode', 'off'),
    uiSettings.get<string>('discover:labMode', 'off')
  );
  const isInfraShortTerm = labMode === 'infraShortTerm';
  // `latest` (and its `elasticOn` clone) are separate lab experiences we iterate
  // on independently of `entityCentric`. In these modes the Monitoring assets
  // surface is gone, so the entity pages drop the Inventory/Monitoring tab strip
  // and render the Inventory surface directly. This flag must never affect any
  // other mode.
  const isLatest = labMode === 'latest' || labMode === 'elasticOn';
  // The "default view" affordance (Save dialog toggle, Manage star, auto-load on
  // session landing) is ElasticOn-only per product scope; `latest` keeps saved
  // views without a default.
  const isElasticOn = labMode === 'elasticOn';
  // ElasticOn is infra-first: APM Services (and any other parked
  // category) must not stay as a live inventory page. Bounce stale
  // bookmarks / saved views to All entities.
  useEffect(() => {
    if (!isElasticOn || !categoryScope) return;
    if (!isCategoryHiddenInElasticOn(categoryScope)) return;
    router.push('/entities', { path: {}, query: {} });
  }, [isElasticOn, categoryScope, router]);
  // URL-state-backed time range, shared with every other Streams page
  // through the same `rangeFrom`/`rangeTo` search params. The lab dataset
  // is static so the picked range doesn't actually filter the entities
  // (yet) — but routing through the canonical hooks keeps the picker
  // honest: changes survive navigation, the chrome-level refresh button
  // works, and any future wiring to live data only needs to consume
  // these timestamps.
  const { rangeFrom, rangeTo } = useTimeRange();
  const { updateTimeRange } = useTimeRangeUpdate();
  const { refresh } = useTimefilter();
  const MAX_RANGE_DAYS = 3;
  // Local shortcuts only — never write `timepicker:quickRanges`. Every option
  // spans 3 days or less, matching the inventory limit.
  const inventoryCommonlyUsedRanges = useMemo(
    () => [
      {
        start: 'now/d',
        end: 'now/d',
        label: i18n.translate('xpack.streams.entityCentricLab.entities.quickRange.today', {
          defaultMessage: 'Today',
        }),
      },
      {
        start: 'now-1d/d',
        end: 'now-1d/d',
        label: i18n.translate('xpack.streams.entityCentricLab.entities.quickRange.yesterday', {
          defaultMessage: 'Yesterday',
        }),
      },
      {
        start: 'now-1m',
        end: 'now',
        label: i18n.translate('xpack.streams.entityCentricLab.entities.quickRange.last1Minute', {
          defaultMessage: 'Last 1 minute',
        }),
      },
      {
        start: 'now-15m',
        end: 'now',
        label: i18n.translate('xpack.streams.entityCentricLab.entities.quickRange.last15Minutes', {
          defaultMessage: 'Last 15 minutes',
        }),
      },
      {
        start: 'now-30m',
        end: 'now',
        label: i18n.translate('xpack.streams.entityCentricLab.entities.quickRange.last30Minutes', {
          defaultMessage: 'Last 30 minutes',
        }),
      },
      {
        start: 'now-1h',
        end: 'now',
        label: i18n.translate('xpack.streams.entityCentricLab.entities.quickRange.last1Hour', {
          defaultMessage: 'Last 1 hour',
        }),
      },
      {
        start: 'now-3h',
        end: 'now',
        label: i18n.translate('xpack.streams.entityCentricLab.entities.quickRange.last3Hours', {
          defaultMessage: 'Last 3 hours',
        }),
      },
      {
        start: 'now-12h',
        end: 'now',
        label: i18n.translate('xpack.streams.entityCentricLab.entities.quickRange.last12Hours', {
          defaultMessage: 'Last 12 hours',
        }),
      },
      {
        start: 'now-24h',
        end: 'now',
        label: i18n.translate('xpack.streams.entityCentricLab.entities.quickRange.last24Hours', {
          defaultMessage: 'Last 24 hours',
        }),
      },
      {
        start: 'now-3d',
        end: 'now',
        label: i18n.translate('xpack.streams.entityCentricLab.entities.quickRange.last3Days', {
          defaultMessage: 'Last 3 days',
        }),
      },
    ],
    []
  );
  const inventorySearchBarShellCss = useMemo(
    () => css`
      container-type: inline-size;
      min-width: 0;
      max-width: 100%;
      width: 100%;

      [data-test-subj='kbnQueryBar'] {
        justify-content: flex-start !important;
        width: 100%;
        align-items: center;
        /* Same gap as the date picker uses between its button and the step controls. */
        gap: ${euiTheme.size.s} !important;
      }

      /* Icon sits at size.m; keep one size.s between it and the placeholder. */
      .kbnQueryBar__textarea.kbnQueryBar__textarea--withIcon {
        padding-left: calc(${euiTheme.size.m} + ${euiTheme.size.base} + ${euiTheme.size.s});
      }

      [data-test-subj='unifiedQueryInput'] {
        flex: 1 1 280px;
        min-width: 0;
        max-width: 100%;
      }

      @container (max-width: 720px) {
        [data-test-subj='unifiedQueryInput'] {
          flex-basis: 100%;
        }

        [data-test-subj='kbnQueryBar'] > .euiFlexItem:last-child {
          flex-basis: 100%;
        }
      }

      [data-test-subj='kbnQueryBar'] > .euiFlexItem:last-child {
        flex: 0 1 auto;
        max-width: 100%;
      }
    `,
    [euiTheme]
  );
  const inventorySearchBarRowCss = useMemo(
    () => css`
      flex: 1 1 280px;
      min-width: 0;
      max-width: 100%;
    `,
    []
  );
  // Search and facet filters stay visible while the inventory body scrolls.
  // The page section is the scroll container and the app header sits outside
  // it. `top` only applies once the block sticks, leaving an 8px gap under the
  // header. The ::before covers that gap so rows don't show through it.
  const inventoryStickyFiltersCss = useMemo(
    () => css`
      position: sticky;
      top: ${euiTheme.size.s};
      z-index: ${euiTheme.levels.menu};
      flex-grow: 0;
      align-self: stretch;
      width: 100%;
      min-width: 0;
      background-color: ${euiTheme.colors.backgroundBasePlain};

      &::before {
        content: '';
        position: absolute;
        left: 0;
        right: 0;
        top: -${euiTheme.size.s};
        height: ${euiTheme.size.s};
        background-color: ${euiTheme.colors.backgroundBasePlain};
      }
    `,
    [euiTheme]
  );
  // Bumped when the time range changes or the user refreshes, so the hex map
  // and table re-seed immediately. A new range applies on its own; Refresh is
  // only needed to reload the same range.
  const [refreshTick, setRefreshTick] = useState(0);
  const handleTimeChange = useCallback(
    ({ start, end }: { start: string; end: string }) => {
      const parsedStart = datemath.parse(start);
      const parsedEnd = datemath.parse(end, { roundUp: true });
      if (parsedStart && parsedEnd) {
        const diffDays = parsedEnd.diff(parsedStart, 'days', true);
        if (diffDays > MAX_RANGE_DAYS) {
          notifications.toasts.addWarning({
            title: i18n.translate('xpack.streams.entityCentricLab.entities.dateRange.tooWide', {
              defaultMessage: 'Date range limited to {days} days',
              values: { days: MAX_RANGE_DAYS },
            }),
            text: i18n.translate('xpack.streams.entityCentricLab.entities.dateRange.tooWideText', {
              defaultMessage: 'Please select a date range of {days} days or less.',
              values: { days: MAX_RANGE_DAYS },
            }),
          });
          return;
        }
      }
      const rangeChanged = start !== rangeFrom || end !== rangeTo;
      updateTimeRange({ from: start, to: end });
      if (rangeChanged) {
        setRefreshTick((tick) => tick + 1);
        refresh();
      }
    },
    [updateTimeRange, notifications.toasts, rangeFrom, rangeTo, refresh]
  );
  const handleTimeRefresh = useCallback(() => refresh(), [refresh]);

  // One-time repair: a previous version mutated the global
  // timepicker:quickRanges uiSetting, which can corrupt other apps
  // (Dashboard, Discover). If the persisted value is not an array,
  // remove the override so the platform default is restored.
  useEffect(() => {
    try {
      const stored = uiSettings.get('timepicker:quickRanges');
      if (stored != null && !Array.isArray(stored)) {
        uiSettings.remove('timepicker:quickRanges');
      }
    } catch {
      // setting doesn't exist or can't be read — nothing to repair
    }
  }, [uiSettings]);

  // Filters are stored per left-nav page (All entities, Kubernetes, …).
  // Declared early so search autocomplete can follow the category chip.
  const preferenceScopeKey = inventoryPreferenceScopeKey(
    categoryScope,
    cloudProviderScope,
    cloudServiceScope
  );
  // False while a saved view is on screen, so its alerts filter is not stored
  // on the section. The baseline is the section filter from before that view.
  const persistAlertsFilterRef = useRef(true);
  const sectionAlertsBaselineRef = useRef<AlertsFilterId>(ALERTS_FILTER_ALL);
  const alertsBaselineScopeRef = useRef<string | null>(null);
  const {
    search,
    setSearch,
    activeTagFilters,
    setActiveTagFilters,
    activeExtraFilters,
    setActiveExtraFilters,
    labFilters,
    setLabFilters,
    categoryFilter,
    setCategoryFilter,
    alertsFilter,
    setAlertsFilter,
    k8sResourceType,
    setK8sResourceType,
    k8sClusterFilter,
    setK8sClusterFilter,
    k8sNamespaceFilter,
    setK8sNamespaceFilter,
    k8sDeploymentFilter,
    setK8sDeploymentFilter,
    k8sNodeFilter,
    setK8sNodeFilter,
    cloudProviderFilter,
    setCloudProviderFilter,
    categoryTypeFilter,
    setCategoryTypeFilter,
  } = useInventoryPageFilters(preferenceScopeKey, persistAlertsFilterRef);
  const isCrossCategoryPage = !categoryScope && isElasticOn;
  const effectiveCategoryScope: EntityCategoryId | undefined =
    categoryScope ??
    (categoryFilter !== CATEGORY_FILTER_ALL ? (categoryFilter as EntityCategoryId) : undefined);

  const phaseVariation = useVariation('phase');
  const isPhase1 = phaseVariation === 'phase1';

  // ElasticOn Inventory unified search bar: an ad-hoc data view (fields only,
  // no backing index) powers autocomplete + "+ Add filter"; the KQL / filters
  // are evaluated against the seeded entities in-memory (see `entity_kql.ts`).
  const labDataView = useEntityLabDataView(isElasticOn, effectiveCategoryScope, isPhase1);
  const [showAddDataOverlay, setShowAddDataOverlay] = useState(false);
  const handleLiveRefresh = useCallback(() => {
    setRefreshTick((tick) => tick + 1);
    refresh();
  }, [refresh]);

  // Saved views: named snapshots of category + tab + view mode + filters
  // + search, persisted in `localStorage`. `useSavedViews` exposes the
  // list + CRUD; the SavedViewsBar renders the load / save / rename /
  // delete UI. Applying a view either mutates in-place (same category)
  // or navigates to the target category — see `handleApplyView` below.
  const savedViewsApi = useSavedViews();

  const dataVariation = useVariation('data') as DataVariation;
  const detailVariation = useVariation('detail') as DetailVariation;
  const flyoutPresentation = useVariation('flyoutPresentation') as FlyoutPresentationVariation;
  const flyoutTabSize = useVariation('tableFontSize') === 'medium' ? 'm' : 's';
  const isDemoEmptyCategoryPage =
    isElasticOn && dataVariation === 'default' && isElasticOnDefaultEmptyCategory(categoryScope);
  const showAddDataEmptyPrompt =
    isElasticOn && (dataVariation === 'empty' || isDemoEmptyCategoryPage);
  const awsReinventOn = useVariation('awsReinvent') === 'on';
  const showSummaryCards = useVariation('summaryCards') === 'on';
  const showDensityPicker = useVariation('densityPicker') === 'on';
  const dashboardStyleVariation = useVariation('dashboardStyle') as
    | 'embedded'
    | 'list'
    | 'listWithPreview';
  const showDashboardThumbnails = useVariation('dashboardThumbnails') === 'show';
  const showTracesTab = useVariation('tracesTab') === 'on';
  const hiddenTabIds = useMemo(
    () => hiddenEntityTabIds(isPhase1, showTracesTab),
    [isPhase1, showTracesTab]
  );
  const savedViewsInHeader = useVariation('savedViewPlacement') === 'header';
  const scenarioVariation = useVariation('scenario');
  const isPersonalSwitch = useVariation('experienceSwitch') === 'personal';
  const variationCtx = useVariationContext();

  // Feature tour state: auto-starts after transition switch
  const [tourStep, setTourStep] = useState(0);
  const [saveViewRequest, setSaveViewRequest] = useState(0);
  const [saveViewOpenMode, setSaveViewOpenMode] = useState<'update' | 'new' | undefined>(undefined);
  const [isTourActive, setIsTourActive] = useState(false);
  const tourStepCount = 5;

  useEffect(() => {
    if (consumeTourFlag()) {
      setIsTourActive(true);
      setTourStep(1);
    }
  }, [scenarioVariation]);

  const advanceTour = useCallback(() => {
    setTourStep((prev) => {
      if (prev >= tourStepCount) {
        setIsTourActive(false);
        return 0;
      }
      return prev + 1;
    });
  }, []);

  const closeTour = useCallback(() => {
    setIsTourActive(false);
    setTourStep(0);
  }, []);

  const [transitionCompleted, setTransitionCompleted] = useState(
    () => sessionStorage.getItem(TRANSITION_COMPLETED_SESSION_KEY) === 'true'
  );
  // Track whether the user explicitly reverted via the toggle (skip modal)
  const [revertedViaToggle, setRevertedViaToggle] = useState(false);

  const applyNewInfraEnabledFromAdvancedSettings = useCallback(() => {
    sessionStorage.setItem(TRANSITION_COMPLETED_SESSION_KEY, 'true');
    sessionStorage.removeItem(PENDING_TRANSITION_MODAL_SESSION_KEY);
    sessionStorage.removeItem(HAS_REVERTED_TO_CLASSIC_SESSION_KEY);
    setTransitionCompleted(true);
    setRevertedViaToggle(false);
  }, []);

  const [personalNewInfraEnabled, setPersonalNewInfraEnabled] = useState(readPersonalNewExperience);
  const bannerDismissScope = isPersonalSwitch ? `personal-${scenarioVariation}` : scenarioVariation;
  const [bannerDismissed, setBannerDismissed] = useState(() =>
    readScenarioBannerDismissed(bannerDismissScope)
  );

  const persistNewExperience = useCallback(
    (enabled: boolean) => {
      if (isPersonalSwitch) {
        writePersonalNewExperience(enabled);
        setPersonalNewInfraEnabled(enabled);
        return;
      }
      uiSettings.set(NEW_INFRA_EXPERIENCE_UI_SETTING, enabled);
    },
    [isPersonalSwitch, uiSettings]
  );

  const handleTransitionSwitch = useCallback(() => {
    sessionStorage.setItem(TRANSITION_COMPLETED_SESSION_KEY, 'true');
    sessionStorage.removeItem(PENDING_TRANSITION_MODAL_SESSION_KEY);
    sessionStorage.removeItem(HAS_REVERTED_TO_CLASSIC_SESSION_KEY);
    setTransitionCompleted(true);
    setRevertedViaToggle(false);
    if (isPersonalSwitch) {
      setBannerDismissed(false);
      try {
        sessionStorage.removeItem(scenarioBannerDismissedKey(bannerDismissScope));
      } catch {
        // ignore
      }
    }
    persistNewExperience(true);
  }, [bannerDismissScope, isPersonalSwitch, persistNewExperience]);

  const handleRevertToClassic = useCallback(() => {
    sessionStorage.removeItem(TRANSITION_COMPLETED_SESSION_KEY);
    sessionStorage.setItem(HAS_REVERTED_TO_CLASSIC_SESSION_KEY, 'true');
    sessionStorage.removeItem(PENDING_TRANSITION_MODAL_SESSION_KEY);
    setTransitionCompleted(false);
    // Reverting to the classic screenshot should not dim it behind the modal
    // scrim (toggle-off, Advanced Settings, etc.).
    setRevertedViaToggle(true);
    // Space Case 1 lives on the transition scenario. Anyone stages stay put.
    if (!isPersonalSwitch && variationCtx.get('scenario') !== 'transition') {
      variationCtx.set('scenario', 'transition');
    }
  }, [isPersonalSwitch, variationCtx]);

  const uiNewInfraEnabled = useObservable(
    uiSettings.get$<boolean>(NEW_INFRA_EXPERIENCE_UI_SETTING, true),
    uiSettings.get<boolean>(NEW_INFRA_EXPERIENCE_UI_SETTING, true)
  );
  const newInfraEnabled = isPersonalSwitch ? personalNewInfraEnabled : uiNewInfraEnabled;
  const prevNewInfraRef = useRef<boolean | undefined>(undefined);

  useEffect(() => {
    const prev = prevNewInfraRef.current;
    const pendingTransitionModal =
      sessionStorage.getItem(PENDING_TRANSITION_MODAL_SESSION_KEY) === 'true';

    if (prev === undefined) {
      prevNewInfraRef.current = newInfraEnabled;
      if (!newInfraEnabled) {
        handleRevertToClassic();
      } else if (
        sessionStorage.getItem(HAS_REVERTED_TO_CLASSIC_SESSION_KEY) === 'true' &&
        !pendingTransitionModal
      ) {
        applyNewInfraEnabledFromAdvancedSettings();
      }
      return;
    }

    if (prev === newInfraEnabled) {
      return;
    }
    prevNewInfraRef.current = newInfraEnabled;

    if (!newInfraEnabled) {
      handleRevertToClassic();
      return;
    }
    if (!pendingTransitionModal) {
      applyNewInfraEnabledFromAdvancedSettings();
    }
  }, [newInfraEnabled, applyNewInfraEnabledFromAdvancedSettings, handleRevertToClassic]);

  const isAnyoneSwitchModal =
    isPersonalSwitch && (scenarioVariation === 'mvp' || scenarioVariation === 'ga');
  const isBannerScenario =
    scenarioVariation === 'deprecated' ||
    (isAnyoneSwitchModal && transitionCompleted) ||
    (scenarioVariation === 'transition' && transitionCompleted) ||
    scenarioVariation === 'banner-admin' ||
    scenarioVariation === 'banner-user';

  const dismissScenarioBanner = useCallback(() => {
    setBannerDismissed(true);
    persistScenarioBannerDismissed(bannerDismissScope);
  }, [bannerDismissScope]);

  const startScenarioTour = useCallback(() => {
    dismissScenarioBanner();
    setIsTourActive(true);
    setTourStep(1);
  }, [dismissScenarioBanner]);

  // Space: admins can revert; the non-admin scenario cannot.
  // Anyone: every stage can revert except "New, old is deprecated" and Deprecated.
  const canRevertToClassicUx =
    !(
      isPersonalSwitch &&
      (scenarioVariation === 'default' || scenarioVariation === 'deprecated')
    ) &&
    (isPersonalSwitch || scenarioVariation !== 'banner-user');

  const pendingTransitionModal =
    sessionStorage.getItem(PENDING_TRANSITION_MODAL_SESSION_KEY) === 'true';
  const hasRevertedToClassic =
    sessionStorage.getItem(HAS_REVERTED_TO_CLASSIC_SESSION_KEY) === 'true';
  // Space Case 1, plus Anyone MVP and GA-ready, open the switch modal.
  // Anyone Default and Deprecated stay on the inventory.
  const showOldForTransitionModal =
    newInfraEnabled &&
    !transitionCompleted &&
    !hasRevertedToClassic &&
    (isAnyoneSwitchModal ||
      (scenarioVariation === 'transition' && (pendingTransitionModal || !isPersonalSwitch)));

  const showOldExperiencePage =
    canRevertToClassicUx && (!newInfraEnabled || showOldForTransitionModal);
  const showOldPageTransitionModal =
    newInfraEnabled && showOldForTransitionModal && !revertedViaToggle;

  const openRevertSettings = useCallback(() => {
    application.navigateToUrl(basePath.prepend(ADVANCED_SETTINGS_NEW_INFRA_PATH));
  }, [application, basePath]);

  const [confirmTurnOffNewExperience, setConfirmTurnOffNewExperience] = useState(false);
  const [revertFeedbackRequested, setRevertFeedbackRequested] = useState(false);

  const declineNewExperience = useCallback(() => {
    setRevertFeedbackRequested(false);
    setRevertedViaToggle(true);
    sessionStorage.removeItem(TRANSITION_COMPLETED_SESSION_KEY);
    sessionStorage.setItem(HAS_REVERTED_TO_CLASSIC_SESSION_KEY, 'true');
    sessionStorage.removeItem(PENDING_TRANSITION_MODAL_SESSION_KEY);
    setTransitionCompleted(false);
    persistNewExperience(false);
  }, [persistNewExperience]);

  const turnOffNewExperience = useCallback(() => {
    setConfirmTurnOffNewExperience(false);
    setRevertFeedbackRequested(true);
    setRevertedViaToggle(true);
    sessionStorage.removeItem(TRANSITION_COMPLETED_SESSION_KEY);
    sessionStorage.setItem(HAS_REVERTED_TO_CLASSIC_SESSION_KEY, 'true');
    sessionStorage.removeItem(PENDING_TRANSITION_MODAL_SESSION_KEY);
    setTransitionCompleted(false);
    if (!isPersonalSwitch) {
      variationCtx.set('scenario', 'transition');
    }
    persistNewExperience(false);
  }, [isPersonalSwitch, persistNewExperience, variationCtx]);

  const handleToggleNewExperience = useCallback(
    (enabled: boolean) => {
      if (!enabled) {
        setConfirmTurnOffNewExperience(true);
        return;
      }
      setRevertedViaToggle(false);
      sessionStorage.removeItem(HAS_REVERTED_TO_CLASSIC_SESSION_KEY);
      if (isPersonalSwitch && scenarioVariation !== 'mvp' && scenarioVariation !== 'ga') {
        sessionStorage.setItem(TRANSITION_COMPLETED_SESSION_KEY, 'true');
        sessionStorage.removeItem(PENDING_TRANSITION_MODAL_SESSION_KEY);
        setTransitionCompleted(true);
        persistNewExperience(true);
        return;
      }
      if (isPersonalSwitch) {
        sessionStorage.removeItem(TRANSITION_COMPLETED_SESSION_KEY);
        sessionStorage.setItem(PENDING_TRANSITION_MODAL_SESSION_KEY, 'true');
        setTransitionCompleted(false);
        persistNewExperience(true);
        return;
      }
      sessionStorage.removeItem(TRANSITION_COMPLETED_SESSION_KEY);
      sessionStorage.setItem(PENDING_TRANSITION_MODAL_SESSION_KEY, 'true');
      setTransitionCompleted(false);
      variationCtx.set('scenario', 'transition');
      persistNewExperience(true);
    },
    [isPersonalSwitch, persistNewExperience, scenarioVariation, variationCtx]
  );

  const prevScenarioRef = useRef(scenarioVariation);
  useEffect(() => {
    if (prevScenarioRef.current !== scenarioVariation) {
      prevScenarioRef.current = scenarioVariation;
      setBannerDismissed(readScenarioBannerDismissed(bannerDismissScope));
      sessionStorage.removeItem('elasticOn_transitionCompleted');
      setTransitionCompleted(false);
    }
  }, [bannerDismissScope, scenarioVariation]);

  const prevBannerScopeRef = useRef(bannerDismissScope);
  useEffect(() => {
    if (prevBannerScopeRef.current === bannerDismissScope) {
      return;
    }
    prevBannerScopeRef.current = bannerDismissScope;
    setBannerDismissed(readScenarioBannerDismissed(bannerDismissScope));
  }, [bannerDismissScope]);

  const flyoutSize = detailVariation === 'largeFlyout' ? 'l' : 'm';
  const dataset = useMemo(() => buildFakeEntities(dataVariation), [dataVariation]);
  // Narrow the dataset to the active category once, then drive every
  // downstream concern (facets, summary, grid, list, flyout context) off
  // the same slice. Doing the filter here — rather than at each consumer —
  // keeps the rest of the component identical to the un-scoped All
  // entities page.
  const scopedEntities = useMemo(() => {
    let list = categoryScope
      ? (categoryScope as string) === 'cloud'
        ? dataset.entities.filter((entity) => entity.provider != null)
        : dataset.entities.filter((entity) => entity.category === categoryScope)
      : dataset.entities;
    if (cloudProviderScope) {
      list = list.filter((entity) => entity.provider === cloudProviderScope);
    }
    if (cloudProviderScope && cloudServiceScope) {
      const service = getCloudService(cloudProviderScope, cloudServiceScope);
      if (service) {
        list = list.filter((entity) => entity.type === service.entityType);
      }
    }
    // ElasticOn hides APM Services (and any other infra-parked
    // categories) from the inventory. Seed data stays intact so Latest
    // and the flyout name lookup can still resolve those entities.
    if (isElasticOn) {
      list = list.filter((entity) => !isCategoryHiddenInElasticOn(entity.category));
    }
    // AWS Re-invent relocates EC2, Lambda, and S3 out of Hosts, Functions,
    // and Storage. They stay on the AWS page and on All entities, grouped
    // as AWS, and their type names are the ones used there.
    if (isElasticOn && awsReinventOn) {
      if (categoryScope && (categoryScope as string) !== 'cloud') {
        list = list.filter((entity) => entity.provider !== 'aws');
      } else {
        list = list.map((entity) => {
          if (entity.provider !== 'aws') return entity;
          const label = awsReinventTypeLabel(entity.type);
          return { ...entity, category: 'aws' as const, type: label, subType: label };
        });
      }
    }
    return list;
  }, [
    dataset.entities,
    categoryScope,
    cloudProviderScope,
    cloudServiceScope,
    isElasticOn,
    awsReinventOn,
  ]);
  // Match the left-nav category slice: routed scope wins; on All resources
  // the category combo applies the same narrowing (Cloud → `provider` set).
  const effectiveInventoryEntities = useMemo(() => {
    if (categoryScope) {
      return scopedEntities;
    }
    if (isCrossCategoryPage && categoryFilter !== CATEGORY_FILTER_ALL) {
      if (categoryFilter === 'cloud') {
        return scopedEntities.filter((entity) => entity.provider != null);
      }
      return scopedEntities.filter((entity) => entity.category === categoryFilter);
    }
    return scopedEntities;
  }, [categoryScope, isCrossCategoryPage, categoryFilter, scopedEntities]);
  // Feed the unified search bar's value autocomplete from the visible slice,
  // so suggestions match the facet dropdowns (e.g. `environment:` offers the
  // same environment names). ElasticOn-only; no-op otherwise.
  useEntityValueSuggestions(isElasticOn, labDataView, effectiveInventoryEntities);
  // Tag facets must be computed from the visible slice. If we kept them
  // global, a scoped page would show filter options that always empty the
  // grid (e.g. "Team: payments" on the Databases page when no
  // database is tagged with that team).
  const tagFacets = useMemo(
    () => getTagFacets(effectiveInventoryEntities),
    [effectiveInventoryEntities]
  );
  // Entity-type-specific "extra" filters (e.g. Hosts → OS / Cloud provider /
  // Service name). Only surfaced when the inventory is scoped to a category
  // that declares them, and only in ElasticOn.
  const extraFilterDefs = useMemo(
    () =>
      isElasticOn && effectiveCategoryScope && effectiveCategoryScope !== 'cloud'
        ? getCategoryExtraFilters(effectiveCategoryScope)
        : [],
    [isElasticOn, effectiveCategoryScope]
  );
  const extraFacets = useMemo(
    () => getExtraFacets(effectiveInventoryEntities, extraFilterDefs),
    [effectiveInventoryEntities, extraFilterDefs]
  );
  const categoryDescriptor = categoryScope ? getCategoryDescriptor(categoryScope) : undefined;
  // Cloud provider / service descriptors resolved from the scope, used
  // to swap the page header (icon + label) to the provider logo and
  // "AWS · EC2" style breadcrumb label on the nested routes.
  const cloudProvider = cloudProviderScope ? getCloudProvider(cloudProviderScope) : undefined;
  const cloudService =
    cloudProviderScope && cloudServiceScope
      ? getCloudService(cloudProviderScope, cloudServiceScope)
      : undefined;
  const headerLabel = cloudService
    ? `${cloudProvider?.label ?? ''} · ${cloudService.label}`
    : (cloudProvider?.label ?? categoryDescriptor?.label);
  // Substring the Overview's Data streams block filters on so it reacts
  // to the cloud tree: `aws.` on the provider page, `aws.ec2` on a
  // service page (matches the seeded `metrics-aws.ec2-default` names).
  const cloudStreamMatch = cloudProviderScope
    ? cloudServiceScope
      ? `${cloudProviderScope}.${cloudServiceScope}`
      : `${cloudProviderScope}.`
    : undefined;
  // Discreet, persisted toggle: provider-grouped Cloud vs the flat
  // legacy layout. Only surfaced on the Cloud category + provider pages
  // (a single-service page has nothing to group).
  const [cloudHierarchyEnabled, setCloudHierarchyEnabled] = useCloudHierarchyEnabled();
  const isCloudScoped = categoryScope === 'cloud';
  const showCloudHierarchyToggle = isCloudScoped && !cloudServiceScope;
  // List / hex and group-by are stored for this page only. A category that
  // has no stored choice lands on the Phase 1 defaults (list, Category).
  const defaultViewMode: ViewMode = isElasticOn && isPhase1 ? 'list' : 'grid';
  // True only for the list/hex toggle. Saved views and shared URLs update
  // the mode on screen without rewriting this section's stored choice.
  const persistViewModeRef = useRef(false);
  const [viewMode, setViewMode] = useEntitiesViewMode(
    preferenceScopeKey,
    defaultViewMode,
    persistViewModeRef
  );
  const [listDensity, setListDensity] = useListDensity();
  const effectiveListDensity = showDensityPicker ? listDensity : DEFAULT_LIST_DENSITY;
  const [pageSizes, setPageSizes] = usePageSizes();

  // Some tour steps are anchored to DOM elements that only render in
  // specific view modes (e.g. step 3 "Color by" lives inside
  // GroupedGridView which is grid-only). If the user is in a different
  // mode, auto-skip to the next step so the tour doesn't vanish.
  //
  // Map: step number → required view mode. Steps not listed here are
  // assumed to render in all modes.
  const tourStepViewModeRequirements: Record<number, ViewMode> = useMemo(() => ({ 3: 'grid' }), []);
  useEffect(() => {
    if (!isTourActive || tourStep === 0) return;
    const requiredMode = tourStepViewModeRequirements[tourStep];
    if (requiredMode && viewMode !== requiredMode) {
      setTourStep((prev) => Math.min(prev + 1, tourStepCount));
    }
  }, [isTourActive, tourStep, viewMode, tourStepViewModeRequirements]);

  // ElasticOn "Group by" (1–3 fields). Non-ElasticOn modes never surface the
  // control, so this stays at the Category default there.
  const [groupBy, setGroupBy] = useEntitiesGroupBy(preferenceScopeKey);

  // "Group by" fields offered on this page (core + category-scoped attributes)
  // and the resolved defs for the active selection. `customGroupBy` is only set
  // when ElasticOn and the selection is not Category → Type — that's the signal
  // the grid/list use to switch to the generic layout. Category alone is the
  // default and uses that generic one-level path. A selection whose fields
  // don't resolve on the current page collapses back to the rich layout.
  const groupByFields = useMemo(
    () => getGroupByFields(effectiveCategoryScope, isElasticOn, phaseVariation as string),
    [effectiveCategoryScope, isElasticOn, phaseVariation]
  );

  // Sanitise: strip groupBy IDs that don't exist in the current field
  // catalog (e.g. K8s-only fields after navigating to Hosts, or stale
  // localStorage from a previous phase). Without this, phantom IDs
  // accumulate in the selection array — the dropdown shows them as
  // "selected" but they resolve to nothing, producing confusing state.
  useEffect(() => {
    if (groupBy.length === 0) return;
    const validIds = new Set(groupByFields.map((f) => f.id));
    const sanitised = groupBy.filter((id) => validIds.has(id));
    if (sanitised.length !== groupBy.length) {
      setGroupBy(
        sanitised.length > 0 ? sanitised : [...defaultGroupByForScope(preferenceScopeKey)]
      );
    }
  }, [groupBy, groupByFields, preferenceScopeKey, setGroupBy]);

  const activeGroupByFields = useMemo(
    () => resolveGroupByFields(groupBy, groupByFields),
    [groupBy, groupByFields]
  );
  // `undefined` → built-in Category → Type layout (the rich per-type one).
  // `[]`        → flat / ungrouped (single "All entities" block).
  // `[fields…]` → generic custom grouping.
  const customGroupBy = useMemo<readonly GroupByFieldDef[] | undefined>(() => {
    if (!isElasticOn) return undefined;
    // Explicitly cleared → flat, ungrouped view (not the built-in default).
    if (groupBy.length === 0) return [];
    // Category → Type keeps the rich per-type metric catalogs.
    if (isCategoryTypeGroupBy(groupBy)) return undefined;
    // A non-empty selection whose fields don't resolve on this page (e.g. a
    // Hosts-only attribute after walking to Kubernetes) — the intent was to
    // group, so fall back to the built-in layout rather than flattening.
    if (activeGroupByFields.length === 0) return undefined;

    // On a category-scoped page, grouping by "Category" is redundant (only
    // one value). Always strip it so the user sees meaningful sub-groups
    // instead of a single wrapper matching the page title.
    if (categoryScope) {
      const withoutCategory = activeGroupByFields.filter((f) => f.id !== 'category');
      // If Category was the *only* field → flat / ungrouped.
      if (withoutCategory.length === 0) return [];
      return withoutCategory;
    }

    return activeGroupByFields;
  }, [isElasticOn, groupBy, activeGroupByFields, categoryScope]);

  // AWS page, variant on: the hex map stays on the three types, since the
  // page is already the AWS section.
  const awsTypesDirect =
    isElasticOn && awsReinventOn && cloudProviderScope === 'aws' && !cloudServiceScope;
  const showAwsTypeGroups = awsTypesDirect && isCategoryTypeGroupBy(groupBy);
  const viewGroupByFields = useMemo(() => {
    if (!awsReinventOn) return groupByFields;
    return groupByFields.map((field) => {
      if (field.id !== 'type' || !field.canonicalOrder) return field;
      const canonicalOrder = new Map(field.canonicalOrder);
      for (const [label, index] of AWS_REINVENT_TYPE_ORDER) {
        canonicalOrder.set(label, index);
      }
      return { ...field, canonicalOrder };
    });
  }, [awsReinventOn, groupByFields]);
  const viewGroupBy = groupBy;
  const viewCustomGroupBy = showAwsTypeGroups
    ? viewGroupByFields.filter((field) => field.id === 'type')
    : customGroupBy;

  // ---------------------------------------------------------------------------
  // Top-level Category filter — derived values (state lives above for search).
  // ---------------------------------------------------------------------------
  const visibleCategories = useMemo(
    () => categoriesIncludingAws(getVisibleEntityCategories(isElasticOn), scopedEntities),
    [isElasticOn, scopedEntities]
  );
  const categoriesWithEntities = useMemo(() => {
    const present = new Set(scopedEntities.map((e) => e.category));
    return visibleCategories.filter((c) => present.has(c.id));
  }, [scopedEntities, visibleCategories]);

  // Kubernetes cluster filter lifted to page level when on the K8s
  // category page OR when "Kubernetes" is selected in the top-level
  // category filter on the cross-category page.
  const showK8sFilters =
    (!!categoryScope ? categoryScope === 'kubernetes' : categoryFilter === 'kubernetes') &&
    isElasticOn;
  /** Cell "Filter for" and flyout "Add to filter" — same scope as K8s facet filters. */
  const enableK8sAddToFilterActions = showK8sFilters;

  const k8sFilterVisibility = useMemo(
    () => resourceTypeFilterVisibility(k8sResourceType),
    [k8sResourceType]
  );

  // When the K8s filters are driven by the top-level category filter
  // (cross-category page), scope them to category-filtered entities.
  const k8sBaseEntities = effectiveInventoryEntities;
  const k8sRelatedInventory = useMemo(
    () => k8sBaseEntities.filter((entity) => entity.category === 'kubernetes'),
    [k8sBaseEntities]
  );
  const k8sEntitiesForFilters = useMemo(
    () =>
      showK8sFilters
        ? filterEntitiesByResourceType(k8sBaseEntities, k8sResourceType)
        : k8sBaseEntities,
    [showK8sFilters, k8sBaseEntities, k8sResourceType]
  );

  const k8sClusterNames = useMemo(
    () => (showK8sFilters ? getKubernetesClusterNames(k8sBaseEntities) : []),
    [showK8sFilters, k8sBaseEntities]
  );
  const k8sNamespaceNames = useMemo(
    () =>
      showK8sFilters && k8sFilterVisibility.showNamespace
        ? getKubernetesNamespaceNames(k8sBaseEntities, k8sClusterFilter, k8sClusterNames)
        : [],
    [
      showK8sFilters,
      k8sBaseEntities,
      k8sClusterFilter,
      k8sClusterNames,
      k8sFilterVisibility.showNamespace,
    ]
  );
  const effectiveK8sNamespaceFilter =
    k8sNamespaceFilter !== KUBERNETES_FILTER_ALL && !k8sNamespaceNames.includes(k8sNamespaceFilter)
      ? KUBERNETES_FILTER_ALL
      : k8sNamespaceFilter;
  const k8sDeploymentNames = useMemo(
    () =>
      showK8sFilters && k8sFilterVisibility.showDeployment
        ? getKubernetesDeploymentNames(
            k8sBaseEntities,
            k8sClusterFilter,
            effectiveK8sNamespaceFilter,
            k8sClusterNames
          )
        : [],
    [
      showK8sFilters,
      k8sBaseEntities,
      k8sClusterFilter,
      effectiveK8sNamespaceFilter,
      k8sClusterNames,
      k8sFilterVisibility.showDeployment,
    ]
  );
  const effectiveK8sDeploymentFilter =
    k8sDeploymentFilter !== KUBERNETES_FILTER_ALL &&
    !k8sDeploymentNames.includes(k8sDeploymentFilter)
      ? KUBERNETES_FILTER_ALL
      : k8sDeploymentFilter;
  const k8sNodeNames = useMemo(
    () =>
      showK8sFilters && k8sFilterVisibility.showNode
        ? getKubernetesNodeNames(k8sBaseEntities, k8sClusterFilter, k8sClusterNames)
        : [],
    [
      showK8sFilters,
      k8sBaseEntities,
      k8sClusterFilter,
      k8sClusterNames,
      k8sFilterVisibility.showNode,
    ]
  );
  const effectiveK8sNodeFilter = useMemo(() => {
    if (k8sNodeFilter === KUBERNETES_FILTER_ALL) {
      return k8sNodeFilter;
    }
    if (k8sNodeNames.includes(k8sNodeFilter)) {
      return k8sNodeFilter;
    }
    const nodeRow = k8sBaseEntities.find(
      (candidate) => candidate.subType === 'Nodes' && candidate.name === k8sNodeFilter
    );
    if (!nodeRow) {
      return KUBERNETES_FILTER_ALL;
    }
    if (k8sClusterFilter === KUBERNETES_FILTER_ALL) {
      return k8sNodeFilter;
    }
    return assignClusterForEntity(nodeRow, k8sClusterNames) === k8sClusterFilter
      ? k8sNodeFilter
      : KUBERNETES_FILTER_ALL;
  }, [k8sNodeFilter, k8sNodeNames, k8sBaseEntities, k8sClusterFilter, k8sClusterNames]);
  const handleK8sResourceTypeChange = useCallback((next: KubernetesResourceType) => {
    setK8sResourceType(next);
    setK8sClusterFilter(KUBERNETES_FILTER_ALL);
    setK8sNamespaceFilter(KUBERNETES_FILTER_ALL);
    setK8sDeploymentFilter(KUBERNETES_FILTER_ALL);
    setK8sNodeFilter(KUBERNETES_FILTER_ALL);
  }, []);
  const handleK8sClusterChange = useCallback((next: string) => {
    setK8sClusterFilter(next);
    setK8sNamespaceFilter(KUBERNETES_FILTER_ALL);
    setK8sDeploymentFilter(KUBERNETES_FILTER_ALL);
    setK8sNodeFilter(KUBERNETES_FILTER_ALL);
  }, []);
  const handleK8sNamespaceChange = useCallback((next: string) => {
    setK8sNamespaceFilter(next);
    setK8sDeploymentFilter(KUBERNETES_FILTER_ALL);
  }, []);

  // Cloud provider filter — shown on the Cloud inventory in ElasticOn,
  // mirrors the K8s cluster filter (category route or All resources + Cloud).
  const isCloudCategoryPage =
    effectiveCategoryScope === 'cloud' && isElasticOn && !cloudProviderScope;

  const handleCategoryFilterChange = useCallback((next: string) => {
    setCategoryFilter(next);
    // Reset sub-filters when category changes.
    setK8sResourceType(KUBERNETES_RESOURCE_TYPE_ALL);
    setK8sClusterFilter(KUBERNETES_FILTER_ALL);
    setK8sNamespaceFilter(KUBERNETES_FILTER_ALL);
    setK8sDeploymentFilter(KUBERNETES_FILTER_ALL);
    setK8sNodeFilter(KUBERNETES_FILTER_ALL);
    setCloudProviderFilter(CLOUD_PROVIDER_FILTER_ALL);
    setCategoryTypeFilter(CATEGORY_RESOURCE_TYPE_ALL);
  }, []);

  // Generic category resource-type filter — shown on non-K8s category
  // pages that have 2+ distinct entity types (Hosts, Cloud, Networking, etc.).
  const categoryTypeLabels = useMemo(() => {
    const scope = effectiveCategoryScope;
    if (!scope || scope === 'kubernetes' || !isElasticOn) return [];
    return getEntityTypeLabels(
      categoryScope || (isCrossCategoryPage && categoryFilter !== CATEGORY_FILTER_ALL)
        ? effectiveInventoryEntities
        : scopedEntities
    );
  }, [
    effectiveCategoryScope,
    isElasticOn,
    categoryScope,
    isCrossCategoryPage,
    categoryFilter,
    effectiveInventoryEntities,
    scopedEntities,
  ]);
  const showCategoryTypeFilter = categoryTypeLabels.length >= 2;

  // Saved-view navigation writes the destination page's filter blob and
  // also parks the search here. A left-nav change that remounts this view
  // consumes that search once so it wins over a blob written for a
  // different apply.
  useEffect(() => {
    const pending = consumePendingSearch();
    if (pending !== null) setSearch(pending);
  }, []);

  // Consume "Add to filter" intent from the full-page detail view. The
  // detail page stashes the entity's K8s context in sessionStorage before
  // navigating here so the filters can be applied on mount.
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem('entityCentricLab_addToFilter');
      if (!raw) return;
      sessionStorage.removeItem('entityCentricLab_addToFilter');
      const intent = JSON.parse(raw) as {
        cluster?: string;
        namespace?: string;
        deployment?: string;
        node?: string;
      };
      setK8sResourceType(KUBERNETES_RESOURCE_TYPE_ALL);
      if (intent.cluster) setK8sClusterFilter(intent.cluster);
      if (intent.namespace) setK8sNamespaceFilter(intent.namespace);
      if (intent.deployment) setK8sDeploymentFilter(intent.deployment);
      if (intent.node) setK8sNodeFilter(intent.node);
    } catch {
      // ignore
    }
  }, []);

  // Two flyout slots so the shared flyout's parent/child session can dock two
  // entities side by side: `selectedEntityName` is the parent (session
  // `'start'`), `childEntityName` is the child (session `'inherit'`). The ref
  // mirrors the parent so the stable `openEntity` callback can decide, without
  // re-creating on every selection change, whether a click should open the
  // parent (nothing open yet) or a child (parent already open).
  // Restore flyout from URL: `?flyoutEntity=` comes from back-navigation
  // after full-page expand; `?entity=` is the deep-link param for sharing.
  // An optional `?tab=` deep-links to a specific flyout tab.
  const [selectedEntityName, setSelectedEntityName] = useState<string | null>(() => {
    const params = new URLSearchParams(location.search);
    const restored = params.get('flyoutEntity') ?? params.get('entity');
    if (params.has('flyoutEntity')) {
      params.delete('flyoutEntity');
      history.replace({ ...location, search: params.toString() });
    }
    // Seed the flyout tab from the URL so the flyout opens on the right tab.
    const tabParam = params.get('tab');
    if (restored && tabParam) {
      try {
        sessionStorage.setItem('entityCentricLab_activeTab', tabParam);
      } catch {
        // ignore
      }
    }
    return restored;
  });
  const [childEntityName, setChildEntityName] = useState<string | null>(null);
  const [alertDetailRequest, setAlertDetailRequest] =
    useState<EntityLabAlertDetailFlyoutRequest | null>(null);
  const [ruleDetailRequest, setRuleDetailRequest] =
    useState<EntityLabRuleDetailFlyoutRequest | null>(null);
  // The health/type the child was opened with when it comes from an in-flyout
  // click (a Dependencies row / topology-map node). Those entities are
  // fabricated by the shared package and rarely live in `dataset`, so the
  // dataset lookup below can't resolve their health — the context carries
  // exactly what the map/table showed so the child stays coherent with it.
  const [childEntityContext, setChildEntityContext] = useState<EntitySelectionContext | null>(null);

  interface InventoryFlyoutDashboardReturnStack {
    readonly parentEntityName: string;
    readonly childEntityName: string;
    readonly childEntityContext: EntitySelectionContext | null;
    readonly parentTab: string | null;
    readonly childTab: string | null;
  }

  const inventoryFlyoutDashboardReturnStackRef = useRef<InventoryFlyoutDashboardReturnStack | null>(
    null
  );
  const [inventoryDashboardPreview, setInventoryDashboardPreview] = useState<{
    readonly preview: DashboardPreviewRequest;
    readonly entityName: string;
    readonly entityType?: string;
  } | null>(null);
  /** Last active tab per flyout layer — used to restore the stack after dashboard preview. */
  const [parentFlyoutActiveTab, setParentFlyoutActiveTab] = useState<string | null>(null);
  const [childFlyoutActiveTab, setChildFlyoutActiveTab] = useState<string | null>(null);
  const [childFlyoutTabIntent, setChildFlyoutTabIntent] = useState<{
    readonly tab: string;
    readonly requestId: number;
  } | null>(null);
  // Category pages get an Overview / Inventory tab strip; the
  // cross-category page shows the same pair on top of the aggregated
  // overview. Overview is the default landing tab (first-time visit)
  // because the alerts / SLOs / data-stream signals it shows are the
  // "what needs my attention" story users want to see before drilling
  // into the raw entity list. After that the choice is persisted so
  // walking the left nav from Kubernetes → Hosts → Databases doesn't
  // silently drop the user back to Overview each time.
  const [categoryTab, setCategoryTab] = useCategoryTab();
  const loadViewId = useMemo(
    () => (isLatest ? new URLSearchParams(location.search).get('loadView') : null),
    [isLatest, location.search]
  );
  // Left-nav alert badges link here with `?groupBy=alerts` (comma-separated for more).
  // Apply it to this page, then drop the param so the next category does not
  // inherit the same grouping from a preserved query string.
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const raw = params.get('groupBy');
    if (!raw) return;
    const ids = raw
      .split(',')
      .map((part) => part.trim())
      .filter((part): part is GroupByFieldId => part.length > 0);
    if (ids.length > 0) {
      setGroupBy(ids);
    }
    params.delete('groupBy');
    history.replace({ ...location, search: params.toString() });
  }, [history, location, setGroupBy]);

  // Left-nav alert bell: `?alertsFilter=active` (and other alert buckets).
  // A loaded saved view owns this filter, so a leftover bell param must not
  // replace the value the view just restored.
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.has('loadView')) return;
    const parsed = parseAlertsFilterFromSearch(location.search);
    if (!parsed) return;
    setAlertsFilter(parsed);
    if (parsed !== ALERTS_FILTER_ALL) {
      setCategoryTab('inventory');
    }
  }, [location.search, setCategoryTab]);
  // Overview is the default landing tab on both the per-category pages
  // and the cross-category `/entities` page. On the cross-category page
  // Overview aggregates every category (see `AllEntitiesOverviewView`),
  // so we no longer gate on `categoryScope` here.
  //
  // In Latest the Monitoring/Overview surface is removed entirely, so the
  // page always renders the Inventory surface regardless of the persisted tab.
  const showOverviewTab = !isLatest && categoryTab === 'monitoring';
  const isCategoryEmptyState =
    showAddDataEmptyPrompt || (showOverviewTab && isDemoEmptyCategoryPage);

  // Latest: apply a saved view opened from the left nav. The nav can only link
  // (no click handler), so it encodes the view id in `?loadView=<id>`. We keep
  // that param in the URL (rather than stripping it) so the view stays
  // highlighted in the nav and survives a refresh — the id is the single source
  // of truth for "which view is loaded".
  const { views: savedViewsList } = savedViewsApi;

  const applyViewStateSnapshot = useCallback(
    (state: SavedViewState) => {
      setCategoryTab(state.tab);
      setActiveTagFilters(state.filters);
      persistViewModeRef.current = false;
      setViewMode(state.viewMode);
      setSearch(state.search);
      setActiveExtraFilters(state.extraFilters ?? EMPTY_EXTRA_FILTERS);
      setLabFilters(state.queryFilters ?? []);
      setGroupBy([
        ...(state.groupBy ?? defaultGroupByForScope(state.category ?? preferenceScopeKey)),
      ]);
      setPageSizes(state.pageSizes ?? {});
      setK8sResourceType(
        (state.k8sFilters?.resourceType as KubernetesResourceType | undefined) ??
          KUBERNETES_RESOURCE_TYPE_ALL
      );
      setK8sClusterFilter(state.k8sFilters?.cluster ?? KUBERNETES_FILTER_ALL);
      setK8sNamespaceFilter(state.k8sFilters?.namespace ?? KUBERNETES_FILTER_ALL);
      setK8sDeploymentFilter(state.k8sFilters?.deployment ?? KUBERNETES_FILTER_ALL);
      setK8sNodeFilter(state.k8sFilters?.node ?? KUBERNETES_FILTER_ALL);
      setCategoryFilter(state.categoryFilter ?? CATEGORY_FILTER_ALL);
      setCloudProviderFilter(state.cloudProviderFilter ?? CLOUD_PROVIDER_FILTER_ALL);
      setCategoryTypeFilter(state.categoryTypeFilter ?? CATEGORY_RESOURCE_TYPE_ALL);
      persistAlertsFilterRef.current = false;
      setAlertsFilter(state.alertsFilter ?? ALERTS_FILTER_ALL);
      if (state.storeTime && state.timeRange) {
        updateTimeRange({ from: state.timeRange.from, to: state.timeRange.to });
      }
    },
    [
      setActiveTagFilters,
      setAlertsFilter,
      setCategoryTab,
      setViewMode,
      setGroupBy,
      setPageSizes,
      updateTimeRange,
    ]
  );

  // Shareable URL: `?inventory=<base64>` carries the full on-page snapshot so
  // another user/browser sees the same layout without localStorage saved views.
  const appliedInventoryPayloadRef = useRef<string | null>(null);
  const skipInventoryUrlSyncRef = useRef(false);
  useEffect(() => {
    if (!isLatest) return;
    const params = new URLSearchParams(location.search);
    const raw = params.get(INVENTORY_SHARE_QUERY_KEY);
    if (!raw) return;
    if (appliedInventoryPayloadRef.current === raw) return;
    const state = readInventorySharePayloadFromSearch(location.search);
    if (!state) return;
    appliedInventoryPayloadRef.current = raw;
    // Left-nav clicks can keep the previous page's `?inventory=` query.
    // That snapshot belongs to another category — applying it would copy
    // list/hex and group-by onto the page we just opened.
    const payloadScope = inventoryPreferenceScopeKey(
      state.category,
      state.cloudProvider,
      state.cloudService
    );
    if (payloadScope !== preferenceScopeKey) return;
    skipInventoryUrlSyncRef.current = true;
    applyViewStateSnapshot(state);
    skipInventoryUrlSyncRef.current = false;
  }, [isLatest, location.search, applyViewStateSnapshot, preferenceScopeKey]);

  // The section's list/hex choice and alerts filter survive a saved view.
  // While the view is open the page shows that view's values; leaving it
  // (All entities in the nav) puts the stored choices back, in this render
  // so the URL sync does not write the saved view's values onto the section.
  if (!loadViewId && alertsBaselineScopeRef.current !== preferenceScopeKey) {
    alertsBaselineScopeRef.current = preferenceScopeKey;
    sectionAlertsBaselineRef.current = readInventoryPageFilters(preferenceScopeKey).alertsFilter;
  }
  persistAlertsFilterRef.current = !loadViewId;
  const hadLoadedViewRef = useRef(false);
  if (loadViewId) {
    hadLoadedViewRef.current = true;
  } else if (hadLoadedViewRef.current) {
    hadLoadedViewRef.current = false;
    const storedMode = readStoredViewMode(preferenceScopeKey, defaultViewMode);
    if (storedMode !== viewMode) {
      persistViewModeRef.current = false;
      setViewMode(storedMode);
    }
    const storedAlerts = readInventoryPageFilters(preferenceScopeKey).alertsFilter;
    if (storedAlerts !== alertsFilter) {
      persistAlertsFilterRef.current = false;
      setAlertsFilter(storedAlerts);
    }
  }

  // Apply each `loadView` id exactly once. The setters below (category tab / tag
  // filters) already persist to localStorage. View mode does not: it stays the
  // section's own choice. We deliberately do
  // NOT call back into the saved-views store here: doing so re-fired this effect
  // via the store subscription and caused an infinite update loop. The ref guard
  // also prevents re-aplying — and clobbering the user's in-progress edits —
  // when the store emits for unrelated reasons (e.g. saving a new view).
  const appliedLoadViewIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!isLatest || !loadViewId) return;
    if (new URLSearchParams(location.search).has(INVENTORY_SHARE_QUERY_KEY)) return;
    if (appliedLoadViewIdRef.current === loadViewId) return;
    const view = savedViewsList.find((candidate) => candidate.id === loadViewId);
    if (!view) return;
    appliedLoadViewIdRef.current = loadViewId;
    applyViewStateSnapshot(view.state);
  }, [isLatest, loadViewId, location.search, savedViewsList, applyViewStateSnapshot]);

  // Latest: if the loaded view is deleted (e.g. from the nav's "Manage saved
  // views" modal), its id no longer resolves but `?loadView` lingers in the URL.
  // That param is what tells the nav to *suppress* the category highlight (so the
  // saved view highlights instead) — with the view gone, the panel is left with
  // no active item and the highlight falls through to Streams, which reads as
  // being bounced off the inventory page. Strip the stale param so the category
  // re-activates and we stay put. Runs only when the id is truly orphaned, so it
  // never fights an in-progress apply.
  useEffect(() => {
    if (!isLatest || !loadViewId) return;
    if (savedViewsList.some((candidate) => candidate.id === loadViewId)) return;
    const params = new URLSearchParams(location.search);
    params.delete('loadView');
    const nextSearch = params.toString();
    history.replace({ pathname: location.pathname, search: nextSearch ? `?${nextSearch}` : '' });
  }, [isLatest, loadViewId, savedViewsList, history, location.pathname, location.search]);

  // Remember the saved view open on this section, and reopen it when the
  // section is entered again (All entities → Kubernetes → All entities).
  // Clearing the view while staying on the section forgets it, so the plain
  // page stays reachable from that section's own nav item.
  const hadLoadViewOnPageRef = useRef(false);
  useEffect(() => {
    if (!isLatest) return;
    if (loadViewId) {
      const view = savedViewsList.find((candidate) => candidate.id === loadViewId);
      if (!view) return;
      const viewScope = inventoryPreferenceScopeKey(
        view.state.category,
        view.state.cloudProvider,
        view.state.cloudService
      );
      if (viewScope !== preferenceScopeKey) return;
      hadLoadViewOnPageRef.current = true;
      writeLastLoadedViewForScope(preferenceScopeKey, view.id);
      return;
    }
    if (hadLoadViewOnPageRef.current) {
      hadLoadViewOnPageRef.current = false;
      writeLastLoadedViewForScope(preferenceScopeKey, null);
      return;
    }
    const params = new URLSearchParams(location.search);
    if (
      params.has('groupBy') ||
      params.has(ALERTS_FILTER_QUERY_PARAM) ||
      params.has(INVENTORY_SHARE_QUERY_KEY)
    ) {
      return;
    }
    const lastId = readLastLoadedViewForScope(preferenceScopeKey);
    if (!lastId) return;
    const view = savedViewsList.find((candidate) => candidate.id === lastId);
    if (!view) {
      writeLastLoadedViewForScope(preferenceScopeKey, null);
      return;
    }
    const viewScope = inventoryPreferenceScopeKey(
      view.state.category,
      view.state.cloudProvider,
      view.state.cloudService
    );
    if (viewScope !== preferenceScopeKey) {
      writeLastLoadedViewForScope(preferenceScopeKey, null);
      return;
    }
    history.replace({
      pathname: location.pathname,
      search: `?loadView=${encodeURIComponent(view.id)}`,
    });
  }, [
    isLatest,
    loadViewId,
    savedViewsList,
    preferenceScopeKey,
    location.pathname,
    location.search,
    history,
  ]);

  // ElasticOn: the first time the Infrastructure landing (`/entities`) is opened
  // in a browser session, redirect to the user's default view (if any). We
  // rewrite the route to the view's exact page + `?loadView` so the existing
  // load effect applies its filters and the nav highlights it — identical to
  // clicking the view in the nav. A section you already opened a view on
  // reopens that view instead. Gated by a per-session flag so a later visit
  // with no remembered view stays on the plain landing.
  const { defaultViewId } = savedViewsApi;
  useEffect(() => {
    if (!isElasticOn) return;
    // Phase 1 stays on All categories (list view, Type grouping) instead of
    // bouncing to a saved default view.
    if (isPhase1) return;
    // Only the cross-category landing — never a category or cloud sub-page the
    // user navigated to on purpose.
    if (categoryScope !== undefined) return;
    if (loadViewId) return;
    if (readLastLoadedViewForScope(preferenceScopeKey)) return;
    if (!defaultViewId) return;
    if (hasAppliedDefaultThisSession()) return;
    const view = savedViewsList.find((candidate) => candidate.id === defaultViewId);
    // Mark applied even if the default was deleted out from under us, so we don't
    // re-check on every render for the rest of the session.
    markDefaultAppliedThisSession();
    if (!view) return;
    const {
      category: viewCategory,
      cloudProvider: viewProvider,
      cloudService: viewService,
    } = view.state;
    // Don't bounce into a category ElasticOn currently hides (APM Services).
    if (viewCategory && isCategoryHiddenInElasticOn(viewCategory)) return;
    let pathname = '/entities';
    if (viewCategory === 'cloud' && viewProvider && viewService) {
      pathname = `/entities/cloud/${viewProvider}/${viewService}`;
    } else if (viewCategory === 'cloud' && viewProvider) {
      pathname = `/entities/cloud/${viewProvider}`;
    } else if (viewCategory) {
      pathname = `/entities/${viewCategory}`;
    }
    history.replace({ pathname, search: `?loadView=${encodeURIComponent(view.id)}` });
  }, [
    isElasticOn,
    isPhase1,
    categoryScope,
    preferenceScopeKey,
    loadViewId,
    defaultViewId,
    savedViewsList,
    history,
  ]);

  const filteredEntitiesBeforeCluster = useMemo(() => {
    // ElasticOn: `search` holds a KQL expression driven by the unified
    // search bar (reusing the same state slot so saved views keep working).
    // Evaluate it — plus any "+ Add filter" chips — against the entities.
    if (isElasticOn) {
      const predicate = compileEntityKql(search);
      return scopedEntities.filter(
        (entity) =>
          matchesTagFilters(entity, activeTagFilters, true, isPhase1) &&
          matchesExtraFilters(entity, activeExtraFilters, extraFilterDefs) &&
          predicate(entity) &&
          entityMatchesFilters(labFilters, entity)
      );
    }
    const query = search.trim().toLowerCase();
    return scopedEntities.filter((entity) => {
      if (query && !entity.name.toLowerCase().includes(query)) return false;
      return matchesTagFilters(entity, activeTagFilters, false, isPhase1);
    });
  }, [
    scopedEntities,
    search,
    activeTagFilters,
    isElasticOn,
    isPhase1,
    labFilters,
    activeExtraFilters,
    extraFilterDefs,
  ]);

  // Top-level category filter — narrow to the selected category on the
  // cross-category page before applying K8s / Cloud / type sub-filters.
  const filteredEntitiesAfterCategory = useMemo(
    () =>
      isCrossCategoryPage && categoryFilter !== CATEGORY_FILTER_ALL
        ? categoryFilter === 'cloud'
          ? filteredEntitiesBeforeCluster.filter((entity) => entity.provider != null)
          : filteredEntitiesBeforeCluster.filter((e) => e.category === categoryFilter)
        : filteredEntitiesBeforeCluster,
    [filteredEntitiesBeforeCluster, isCrossCategoryPage, categoryFilter]
  );

  // When on the K8s category page the cluster filter is lifted to page level.
  // Apply it to the filtered slice so counts, summary, and child views all
  // reflect the selection.
  // Kubernetes resource-type + cascading filters are page-level on the K8s
  // category page so counts, summary, and child views all reflect the selection.
  const filteredEntitiesAfterResourceType = useMemo(
    () =>
      showK8sFilters && k8sResourceType !== KUBERNETES_RESOURCE_TYPE_ALL
        ? filterEntitiesByResourceType(filteredEntitiesAfterCategory, k8sResourceType)
        : filteredEntitiesAfterCategory,
    [filteredEntitiesAfterCategory, showK8sFilters, k8sResourceType]
  );
  const filteredEntitiesAfterCluster = useMemo(
    () =>
      showK8sFilters &&
      (k8sClusterFilter !== KUBERNETES_FILTER_ALL ||
        effectiveK8sNamespaceFilter !== KUBERNETES_FILTER_ALL ||
        effectiveK8sDeploymentFilter !== KUBERNETES_FILTER_ALL ||
        effectiveK8sNodeFilter !== KUBERNETES_FILTER_ALL)
        ? filterKubernetesEntities(
            filteredEntitiesAfterResourceType,
            k8sClusterFilter,
            effectiveK8sNamespaceFilter,
            effectiveK8sDeploymentFilter,
            effectiveK8sNodeFilter,
            k8sClusterNames
          )
        : filteredEntitiesAfterResourceType,
    [
      filteredEntitiesAfterResourceType,
      showK8sFilters,
      k8sClusterFilter,
      effectiveK8sNamespaceFilter,
      effectiveK8sDeploymentFilter,
      effectiveK8sNodeFilter,
      k8sClusterNames,
    ]
  );
  // Cloud provider filter — page-level on the Cloud category page.
  const filteredEntitiesAfterProvider = useMemo(
    () =>
      isCloudCategoryPage && cloudProviderFilter !== CLOUD_PROVIDER_FILTER_ALL
        ? filteredEntitiesAfterCluster.filter((entity) => entity.provider === cloudProviderFilter)
        : filteredEntitiesAfterCluster,
    [filteredEntitiesAfterCluster, isCloudCategoryPage, cloudProviderFilter]
  );
  // Generic category resource-type filter (non-K8s categories with 2+ types).
  const filteredEntitiesAfterCategoryType = useMemo(
    () =>
      showCategoryTypeFilter && categoryTypeFilter !== CATEGORY_RESOURCE_TYPE_ALL
        ? filterEntitiesByCategoryType(filteredEntitiesAfterProvider, categoryTypeFilter)
        : filteredEntitiesAfterProvider,
    [filteredEntitiesAfterProvider, showCategoryTypeFilter, categoryTypeFilter]
  );
  const filteredEntities = useMemo(
    () =>
      isElasticOn
        ? filteredEntitiesAfterCategoryType.filter((entity) =>
            matchesAlertsFilter(entity, alertsFilter)
          )
        : filteredEntitiesAfterCategoryType,
    [filteredEntitiesAfterCategoryType, isElasticOn, alertsFilter]
  );

  // ElasticOn summary "· N Groups": count distinct level-1 buckets under the
  // active grouping (Category by default), so the header stays truthful when
  // the user regroups (e.g. by Environment).
  // On a single-category page with the default grouping the visible groups
  // are sub-types (e.g. Clusters / Nodes / Pods), not categories — count
  // those instead so the badge matches what the user actually sees.
  const elasticOnGroupCount = useMemo(() => {
    if (!isElasticOn) return 0;
    // Flat / ungrouped: everything sits in a single "All entities" block.
    if (groupBy.length === 0) return filteredEntities.length > 0 ? 1 : 0;

    // Category → Type on a scoped page shows sub-types, not the one category.
    if (categoryScope && isCategoryTypeGroupBy(groupBy)) {
      return new Set(filteredEntities.map((entity) => entity.subType ?? entity.type)).size;
    }

    // Use the effective first grouping field — `customGroupBy` strips
    // "Category" on scoped pages so the count matches the visible top-level
    // groups (e.g. Type buckets on the K8s page, not the single "Kubernetes"
    // category wrapper).
    const effectiveFields = customGroupBy ?? activeGroupByFields;
    const field = effectiveFields[0] ?? groupByFields[0];
    if (!field) return 0;
    return new Set(filteredEntities.map((entity) => field.valueOf(entity))).size;
  }, [
    isElasticOn,
    groupBy,
    customGroupBy,
    activeGroupByFields,
    groupByFields,
    filteredEntities,
    categoryScope,
  ]);

  const entityCountLabel = useMemo(() => {
    const count = filteredEntities.length.toLocaleString();
    // Truncation banner / "out of N": show when the overflow profile
    // produced more than the visible cap and the user hasn't filtered
    // below that cap (filtered === full scoped inventory).
    if (
      dataset.totalBeforeTruncation &&
      filteredEntities.length >= dataset.totalEntities &&
      filteredEntities.length > 0
    ) {
      return `${count} (out of ${dataset.totalBeforeTruncation.toLocaleString()})`;
    }
    return count;
  }, [filteredEntities.length, dataset.totalBeforeTruncation, dataset.totalEntities]);

  // Any filter dimension active (tags, extra facets, "+ Add filter" chips, or a
  // typed KQL query) — drives the unified "Clear filters" affordance below.
  const hasActiveFilters =
    getVisibleTagKeys(isElasticOn).some((key) => activeTagFilters[key].length > 0) ||
    Object.values(activeExtraFilters).some((values) => values.length > 0) ||
    labFilters.length > 0 ||
    search.trim() !== '' ||
    (isCrossCategoryPage && categoryFilter !== CATEGORY_FILTER_ALL) ||
    (showK8sFilters &&
      (k8sResourceType !== KUBERNETES_RESOURCE_TYPE_ALL ||
        k8sClusterFilter !== KUBERNETES_FILTER_ALL ||
        effectiveK8sNamespaceFilter !== KUBERNETES_FILTER_ALL ||
        effectiveK8sDeploymentFilter !== KUBERNETES_FILTER_ALL ||
        effectiveK8sNodeFilter !== KUBERNETES_FILTER_ALL)) ||
    (isCloudCategoryPage && cloudProviderFilter !== CLOUD_PROVIDER_FILTER_ALL) ||
    (showCategoryTypeFilter && categoryTypeFilter !== CATEGORY_RESOURCE_TYPE_ALL) ||
    (isElasticOn && alertsFilter !== ALERTS_FILTER_ALL);

  // Reset every filter dimension in one click (ElasticOn toolbar).
  const inventorySummaryScopeKey = effectiveCategoryScope ?? 'all';

  const handleAlertsFilterChange = useCallback(
    (next: AlertsFilterId) => {
      setAlertsFilter(next);
      const params = new URLSearchParams(location.search);
      if (next === ALERTS_FILTER_ALL) {
        params.delete(ALERTS_FILTER_QUERY_PARAM);
      } else {
        params.set(ALERTS_FILTER_QUERY_PARAM, next);
      }
      history.replace({
        pathname: location.pathname,
        search: params.toString() ? `?${params.toString()}` : '',
      });
    },
    [history, location.pathname, location.search]
  );

  const handleClearFilters = useCallback(() => {
    setActiveTagFilters(EMPTY_TAG_FILTERS);
    setActiveExtraFilters(EMPTY_EXTRA_FILTERS);
    setLabFilters([]);
    setSearch('');
    setCategoryFilter(CATEGORY_FILTER_ALL);
    setAlertsFilter(ALERTS_FILTER_ALL);
    setCloudProviderFilter(CLOUD_PROVIDER_FILTER_ALL);
    setK8sResourceType(KUBERNETES_RESOURCE_TYPE_ALL);
    setK8sClusterFilter(KUBERNETES_FILTER_ALL);
    setK8sNamespaceFilter(KUBERNETES_FILTER_ALL);
    setK8sDeploymentFilter(KUBERNETES_FILTER_ALL);
    setK8sNodeFilter(KUBERNETES_FILTER_ALL);
    setCategoryTypeFilter(CATEGORY_RESOURCE_TYPE_ALL);
    const params = new URLSearchParams(location.search);
    if (params.has(ALERTS_FILTER_QUERY_PARAM)) {
      params.delete(ALERTS_FILTER_QUERY_PARAM);
      history.replace({
        pathname: location.pathname,
        search: params.toString() ? `?${params.toString()}` : '',
      });
    }
  }, [setActiveTagFilters, history, location.pathname, location.search]);

  // Resolve the clicked entity's `type` and `health` from the dataset so the
  // shared flyout can pick the right kind template (service / host / pod /
  // node / cluster / namespace / database / cloud / middleware / llm) and the
  // right health variant (healthy / atRisk / unhealthy). When the user keeps
  // navigating from inside the flyout (Dependencies row clicks), the new
  // name may not be in the dataset — in that case both lookups return
  // undefined and the shared package falls back to name-based inference +
  // the `'healthy'` health variant.
  // Built from the *unscoped* dataset so a Dependencies-row click inside
  // the flyout can still resolve type/health for an entity that lives
  // outside the current category page (e.g. a service depending on a pod
  // while the user is on the Services page).
  const entityByName = useMemo(() => {
    type DatasetEntity = (typeof dataset.entities)[number];
    const map = new Map<string, DatasetEntity>();
    for (const entity of dataset.entities) {
      map.set(entity.name, entity);
    }
    return map;
  }, [dataset]);
  const selectedEntity = selectedEntityName ? entityByName.get(selectedEntityName) : undefined;
  const selectedEntityType = selectedEntity?.type;
  const selectedEntityHealth = selectedEntity?.health;
  const selectedEntityRegion = selectedEntity?.tags.region;
  const selectedEntityEnvironment = selectedEntity?.tags.environment;

  // Prefer the click context (what the map/table showed) so an in-flyout
  // selection opens coherent with it; fall back to the dataset lookup for
  // page-surface clicks (grid / list / geomap / service map) that pass no
  // context but do have a real dataset row.
  const childEntity = childEntityName ? entityByName.get(childEntityName) : undefined;
  const childEntityType = childEntityContext?.entityType ?? childEntity?.type;
  const childEntityHealth = childEntityContext?.health ?? childEntity?.health;
  const childEntityRegion = childEntityContext?.region ?? childEntity?.tags.region;
  const childEntityEnvironment = childEntity?.tags.environment;

  const selectedHostedApmServiceNames = useMemo(() => {
    if (!selectedEntity) return undefined;
    const kind = entityTypeToKind(selectedEntity.type) ?? inferEntityKind(selectedEntity.name);
    return resolveHostedApmServiceNames(kind, selectedEntity.attributes);
  }, [selectedEntity]);

  const childHostedApmServiceNames = useMemo(() => {
    if (!childEntity) return undefined;
    const kind =
      entityTypeToKind(childEntityType) ?? inferEntityKind(childEntityName ?? childEntity.name);
    return resolveHostedApmServiceNames(kind, childEntity.attributes);
  }, [childEntity, childEntityType, childEntityName]);

  const inventoryPushRequested =
    flyoutPresentation === 'push' && Boolean(selectedEntityName || inventoryDashboardPreview);
  const inventoryPushInsetPx = useInventoryPushInsetPx(inventoryPushRequested);
  // Wide flyouts (e.g. size `l` dashboard preview) fall back to overlay — no page inset.
  const inventoryPushActive = inventoryPushRequested && inventoryPushInsetPx > 0;
  const inventoryPushShellCss = getInventoryPushShellCss(inventoryPushActive, inventoryPushInsetPx);

  // Honours the per-entity-type enablement switch in "Manage entity types":
  // when the resolved type is disabled, opening is silently declined. Read
  // synchronously (not via the hook) so the gate stays in sync without
  // re-creating callbacks on every store change.
  const isEntityOpenable = useCallback(
    (entityName: string) => {
      const matched = entityByName.get(entityName);
      const entityTypeId = resolveEntityTypeIdForName(entityName, matched?.type);
      return isEntityTypeEnabled(entityTypeId);
    },
    [entityByName]
  );

  // One-shot tab intent for EntityFlyout (e.g. Alerts badge → Alerts tab).
  // Seed from the shareable `?tab=` param so a pasted link lands on the
  // same tab the sharer was viewing.
  const [flyoutTabIntent, setFlyoutTabIntent] = useState<{
    tab: string;
    requestId: number;
  } | null>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const entity = params.get('entity') ?? params.get('flyoutEntity');
      const tab = params.get('tab');
      if (entity && tab) return { tab, requestId: Date.now() };
    } catch {
      // ignore
    }
    return null;
  });

  const readPreferredFlyoutTab = useCallback((): string | null => {
    try {
      return sessionStorage.getItem('entityCentricLab_activeTab');
    } catch {
      return null;
    }
  }, []);

  const writePreferredFlyoutTab = useCallback((tab: string) => {
    try {
      sessionStorage.setItem('entityCentricLab_activeTab', tab);
    } catch {
      // ignore
    }
  }, []);

  /**
   * Keep flyout share params in the URL without touching the page inventory
   * time range (`rangeFrom` / `rangeTo`). Flyout time uses `flyoutFrom` /
   * `flyoutTo` so the two pickers stay independent and both are shareable.
   */
  const syncFlyoutShareParams = useCallback(
    (next: {
      entity?: string | null;
      tab?: string | null;
      flyoutFrom?: string | null;
      flyoutTo?: string | null;
    }) => {
      const params = new URLSearchParams(location.search);
      let changed = false;
      const apply = (key: string, value: string | null | undefined) => {
        if (value === undefined) return;
        if (value === null) {
          if (params.has(key)) {
            params.delete(key);
            changed = true;
          }
          return;
        }
        if (params.get(key) !== value) {
          params.set(key, value);
          changed = true;
        }
      };
      apply('entity', next.entity);
      apply('tab', next.tab);
      apply('flyoutFrom', next.flyoutFrom);
      apply('flyoutTo', next.flyoutTo);
      if (!changed) return;
      history.replace({ ...location, search: params.toString() });
    },
    [location, history]
  );

  // Flyout-only time range from the URL. Falls back to the page range for
  // display until the user changes the flyout picker (which writes
  // `flyoutFrom` / `flyoutTo`).
  const flyoutTimeRange = useMemo(() => {
    const params = new URLSearchParams(location.search);
    return {
      from: params.get('flyoutFrom') ?? rangeFrom,
      to: params.get('flyoutTo') ?? rangeTo,
    };
  }, [location.search, rangeFrom, rangeTo]);

  /**
   * Single funnel for every entity-name click on the page surface (grid
   * tile, list row, geomap donut, service-map node). These have no
   * parent/child relationship, so each click just *replaces* the single
   * open flyout (and tears down any child from a previous in-flyout
   * navigation). Child flyouts are opened only from *inside* a flyout via
   * {@link openChildEntity}.
   */
  const openEntity = useCallback(
    (entityName: string, options?: { tab?: string }) => {
      if (!isEntityOpenable(entityName)) return;
      const params = new URLSearchParams(location.search);
      const tab = options?.tab ?? params.get('tab') ?? readPreferredFlyoutTab() ?? undefined;
      if (tab) {
        writePreferredFlyoutTab(tab);
        if (options?.tab) {
          setFlyoutTabIntent({ tab, requestId: Date.now() });
        }
      }
      // Seed flyout time from existing flyout params, else copy the page
      // range so a shared link always carries an explicit flyout window.
      const nextFlyoutFrom = params.get('flyoutFrom') ?? rangeFrom;
      const nextFlyoutTo = params.get('flyoutTo') ?? rangeTo;
      if (detailVariation === 'fullPage') {
        const detailParams = new URLSearchParams();
        // Full-page detail uses the page time params as its only picker.
        detailParams.set('rangeFrom', nextFlyoutFrom);
        detailParams.set('rangeTo', nextFlyoutTo);
        if (tab) detailParams.set('tab', tab);
        history.push({
          pathname: `/entities/detail/${encodeURIComponent(entityName)}`,
          search: `?${detailParams.toString()}`,
        });
        return;
      }
      setSelectedEntityName(entityName);
      setChildEntityName(null);
      setChildEntityContext(null);
      setAlertDetailRequest(null);
      setRuleDetailRequest(null);
      syncFlyoutShareParams({
        entity: entityName,
        tab: tab ?? null,
        flyoutFrom: nextFlyoutFrom,
        flyoutTo: nextFlyoutTo,
      });
    },
    [
      isEntityOpenable,
      detailVariation,
      location.search,
      readPreferredFlyoutTab,
      writePreferredFlyoutTab,
      rangeFrom,
      rangeTo,
      history,
      syncFlyoutShareParams,
    ]
  );

  /** Table Alerts badge — open the flyout parked on the Alerts tab. */
  const openEntityOnAlertsTab = useCallback(
    (entityName: string) => openEntity(entityName, { tab: 'alerts' }),
    [openEntity]
  );

  const handleParentFlyoutTabChange = useCallback(
    (tab: string) => {
      setParentFlyoutActiveTab(tab);
      writePreferredFlyoutTab(tab);
      syncFlyoutShareParams({ tab });
    },
    [writePreferredFlyoutTab, syncFlyoutShareParams]
  );

  const handleChildFlyoutTabChange = useCallback((tab: string) => {
    setChildFlyoutActiveTab(tab);
  }, []);

  const handleFlyoutTimeRangeChange = useCallback(
    (range: { from: string; to: string }) => {
      // Page inventory time (`rangeFrom` / `rangeTo`) stays untouched.
      syncFlyoutShareParams({ flyoutFrom: range.from, flyoutTo: range.to });
    },
    [syncFlyoutShareParams]
  );

  // Selecting an entity from *inside* a flyout (Dependencies row, etc.)
  // always targets the child slot, so the parent stays pinned and the
  // child either opens or navigates to the new entity.
  const openChildEntity = useCallback(
    (entityName: string, context?: EntitySelectionContext) => {
      if (!isEntityOpenable(entityName)) return;
      setChildEntityName(entityName);
      setChildEntityContext(context ?? null);
    },
    [isEntityOpenable]
  );

  /** Related pivot from child flyout: collapse to a single parent flyout on the target. */
  const replaceFlyoutParentEntity = useCallback(
    (entityName: string) => {
      if (!isEntityOpenable(entityName)) return;
      setSelectedEntityName(entityName);
      setChildEntityName(null);
      setChildEntityContext(null);
      setAlertDetailRequest(null);
      setRuleDetailRequest(null);
      syncFlyoutShareParams({ entity: entityName });
    },
    [isEntityOpenable, syncFlyoutShareParams]
  );

  const handleK8sFlyoutSelectRelatedEntity = useCallback(
    (sourceEntityName: string, targetEntityName: string, context?: EntitySelectionContext) => {
      if (!isEntityOpenable(targetEntityName)) return;
      if (childEntityName && sourceEntityName === childEntityName) {
        replaceFlyoutParentEntity(targetEntityName);
        return;
      }
      openChildEntity(targetEntityName, context);
    },
    [childEntityName, isEntityOpenable, openChildEntity, replaceFlyoutParentEntity]
  );

  // Expand flyout to full page — closes the flyout and navigates to the
  // dedicated detail route. Only wired when `detailVariation` is
  // `flyoutExpandable`.
  //
  // Before navigating away we inject a `flyoutEntity` query param into
  // the *current* URL (via `history.replace`) so that when the user
  // presses "back" on the detail page, the list view re-opens with the
  // flyout already visible for that entity.
  const handleExpandToFullPage = useCallback(
    (currentTab?: string) => {
      if (!selectedEntityName) return;
      // Stamp the current URL so the flyout re-opens on back-navigation.
      // Remove the deep-link `entity` param — `flyoutEntity` takes over.
      const listParams = new URLSearchParams(location.search);
      listParams.delete('entity');
      listParams.set('flyoutEntity', selectedEntityName);
      if (currentTab) {
        listParams.set('tab', currentTab);
        writePreferredFlyoutTab(currentTab);
      }
      history.replace({ ...location, search: listParams.toString() });

      setSelectedEntityName(null);
      setChildEntityName(null);
      setChildEntityContext(null);

      // Carry tab + the flyout time window into the full-page detail URL
      // (detail page only has one picker, mapped to rangeFrom/rangeTo).
      const detailParams = new URLSearchParams();
      detailParams.set('rangeFrom', flyoutTimeRange.from);
      detailParams.set('rangeTo', flyoutTimeRange.to);
      if (currentTab) detailParams.set('tab', currentTab);
      history.push({
        pathname: `/entities/detail/${encodeURIComponent(selectedEntityName)}`,
        search: `?${detailParams.toString()}`,
      });
    },
    [
      selectedEntityName,
      location,
      history,
      flyoutTimeRange.from,
      flyoutTimeRange.to,
      writePreferredFlyoutTab,
    ]
  );

  // Closing the parent tears the whole session down (the child can't
  // outlive its parent); closing the child leaves the parent open.
  const closeEntity = useCallback(() => {
    setSelectedEntityName(null);
    setChildEntityName(null);
    setChildEntityContext(null);
    setParentFlyoutActiveTab(null);
    setChildFlyoutActiveTab(null);
    setChildFlyoutTabIntent(null);
    setAlertDetailRequest(null);
    setRuleDetailRequest(null);
    setFlyoutTabIntent(null);
    // Drop shareable flyout params so refresh doesn't reopen the flyout.
    syncFlyoutShareParams({
      entity: null,
      tab: null,
      flyoutFrom: null,
      flyoutTo: null,
    });
  }, [syncFlyoutShareParams]);
  const closeChildEntity = useCallback(() => {
    setChildEntityName(null);
    setChildEntityContext(null);
    setChildFlyoutActiveTab(null);
    setChildFlyoutTabIntent(null);
  }, []);

  const openInventoryDashboardPreview = useCallback(
    (
      request: DashboardPreviewRequest,
      meta: { readonly sourceEntityName: string; readonly sourceEntityType?: string }
    ) => {
      if (!selectedEntityName || !childEntityName) {
        return;
      }
      inventoryFlyoutDashboardReturnStackRef.current = {
        parentEntityName: selectedEntityName,
        childEntityName,
        childEntityContext,
        parentTab: parentFlyoutActiveTab,
        childTab: childFlyoutActiveTab ?? 'dashboards',
      };
      setInventoryDashboardPreview({
        preview: request,
        entityName: meta.sourceEntityName,
        entityType: meta.sourceEntityType,
      });
      closeEntity();
    },
    [
      selectedEntityName,
      childEntityName,
      childEntityContext,
      parentFlyoutActiveTab,
      childFlyoutActiveTab,
      closeEntity,
    ]
  );

  const dismissInventoryDashboardPreview = useCallback(() => {
    inventoryFlyoutDashboardReturnStackRef.current = null;
    setInventoryDashboardPreview(null);
  }, []);

  const restoreInventoryFlyoutsFromDashboardPreview = useCallback(() => {
    const stack = inventoryFlyoutDashboardReturnStackRef.current;
    inventoryFlyoutDashboardReturnStackRef.current = null;
    setInventoryDashboardPreview(null);
    if (!stack) {
      return;
    }
    setSelectedEntityName(stack.parentEntityName);
    setChildEntityName(stack.childEntityName);
    setChildEntityContext(stack.childEntityContext);
    const restoreRequestId = Date.now();
    if (stack.parentTab) {
      setParentFlyoutActiveTab(stack.parentTab);
      writePreferredFlyoutTab(stack.parentTab);
      setFlyoutTabIntent({ tab: stack.parentTab, requestId: restoreRequestId });
    } else {
      setFlyoutTabIntent(null);
    }
    if (stack.childTab) {
      setChildFlyoutActiveTab(stack.childTab);
      setChildFlyoutTabIntent({ tab: stack.childTab, requestId: restoreRequestId + 1 });
    } else {
      setChildFlyoutTabIntent(null);
    }
    syncFlyoutShareParams({
      entity: stack.parentEntityName,
      tab: stack.parentTab ?? null,
      flyoutFrom: flyoutTimeRange.from,
      flyoutTo: flyoutTimeRange.to,
    });
  }, [syncFlyoutShareParams, flyoutTimeRange.from, flyoutTimeRange.to, writePreferredFlyoutTab]);

  // "Add to filter" from the K8s flyout: keep "All resource types" but fill
  // in the contextual cascade filters (cluster, namespace, node) based on
  // what the entity carries, then close the flyout so the user sees
  // everything in that entity's context.
  const handleAddToK8sFilter = useCallback(
    (entity: Entity) => {
      setK8sResourceType(KUBERNETES_RESOURCE_TYPE_ALL);
      const cluster =
        entity.subType === 'Clusters'
          ? entity.name
          : (entity.attributes?.cluster ??
            assignClusterForEntity(entity, k8sClusterNames) ??
            KUBERNETES_FILTER_ALL);
      setK8sClusterFilter(cluster);
      setK8sNamespaceFilter(
        entity.subType === 'Namespaces'
          ? entity.name
          : (entity.attributes?.namespace ?? KUBERNETES_FILTER_ALL)
      );
      setK8sDeploymentFilter(
        entity.subType === 'Deployments'
          ? entity.name
          : (entity.attributes?.deployment ?? KUBERNETES_FILTER_ALL)
      );
      setK8sNodeFilter(
        entity.subType === 'Nodes'
          ? entity.name
          : (entity.attributes?.node ?? KUBERNETES_FILTER_ALL)
      );
      setSelectedEntityName(null);
      setChildEntityName(null);
      setChildEntityContext(null);
      setFlyoutTabIntent(null);
      // Clean up shareable flyout params when closing via "Add to filter".
      syncFlyoutShareParams({
        entity: null,
        tab: null,
        flyoutFrom: null,
        flyoutTo: null,
      });
    },
    [k8sClusterNames, syncFlyoutShareParams]
  );

  const handleK8sInventoryCellFilter = useCallback(
    (args: Parameters<typeof applyK8sInventoryCellFilter>[0]) => {
      applyK8sInventoryCellFilter({
        ...args,
        clusterNames: k8sClusterNames,
        assignCluster: assignClusterForEntity,
        setResourceTypeAll: () => setK8sResourceType(KUBERNETES_RESOURCE_TYPE_ALL),
        setCluster: setK8sClusterFilter,
        setNamespace: setK8sNamespaceFilter,
        setDeployment: setK8sDeploymentFilter,
        setNode: setK8sNodeFilter,
        filterAll: KUBERNETES_FILTER_ALL,
      });
    },
    [k8sClusterNames]
  );

  const handleHexTileFilterFor = useCallback<HexTileFilterForHandler>(
    (entity, bucketKey: BucketKey | undefined) => {
      if (enableK8sAddToFilterActions && entity.category === 'kubernetes' && bucketKey) {
        const target = resolveK8sCellFilterTarget('name', entity, bucketKey);
        if (target) {
          handleK8sInventoryCellFilter({
            entity,
            target,
          } as Parameters<typeof applyK8sInventoryCellFilter>[0]);
          return;
        }
      }
      setSearch(entity.name);
    },
    [enableK8sAddToFilterActions, handleK8sInventoryCellFilter]
  );

  const handleHexTileRelatedFilter = useCallback<HexTileRelatedFilterHandler>(
    (entity, apply: HexTileRelatedFilterApplyArgs) => {
      const clusterFromApply =
        apply.cluster ??
        (entity.subType === 'Clusters'
          ? entity.name
          : assignClusterForEntity(entity, k8sClusterNames));

      // Always use the hovered Node row’s canonical `name` (e.g. `node-012`).
      const nodeFromApply =
        entity.subType === 'Nodes' && apply.resourceType === 'Pods' ? entity.name : apply.node;

      const namespaceFromApply =
        entity.subType === 'Namespaces' && apply.resourceType === 'Pods'
          ? entity.name
          : apply.namespace;

      const deploymentFromApply =
        entity.subType === 'Deployments' && apply.resourceType === 'Pods'
          ? entity.name
          : apply.deployment;

      setK8sResourceType(apply.resourceType);
      setK8sClusterFilter(clusterFromApply ?? KUBERNETES_FILTER_ALL);
      setK8sNamespaceFilter(namespaceFromApply ?? KUBERNETES_FILTER_ALL);
      setK8sDeploymentFilter(deploymentFromApply ?? KUBERNETES_FILTER_ALL);
      setK8sNodeFilter(nodeFromApply ?? KUBERNETES_FILTER_ALL);
    },
    [k8sClusterNames]
  );

  // Clicking a region on the Geomap toggles that region into the shared
  // `region` tag filter — same state the filter chips drive — so the
  // whole page (map + list) narrows to it. Clicking the already-sole
  // region clears the filter again.
  const handleSelectRegion = useCallback(
    (region: string) => {
      setActiveTagFilters((prev) => {
        const isSoleActive = prev.region.length === 1 && prev.region[0] === region;
        return { ...prev, region: isSoleActive ? [] : [region] };
      });
    },
    [setActiveTagFilters]
  );

  // Resolve the canonical kind for an entity, then map that to the
  // `FakeEntityType.id` of the corresponding row in "Manage entity types"
  // so the cog can deep-link to its edit form. Prefer the exact row whose
  // `name` matches the entity's `.type` (e.g. `Bare-metal` →
  // `bare-metal-host`); fall back to the kind-level mapping for
  // legacy / inferred-only kinds, and to the cross-category list when
  // neither lookup yields a hit. Shared by the parent and child flyouts.
  const manageEntityType = useCallback(
    (entity: Entity | undefined) => {
      if (!entity) {
        router.push('/manage-entity-types', { path: {}, query: {} });
        return;
      }
      const kind: EntityKind | undefined =
        entityTypeToKind(entity.type) ?? inferEntityKind(entity.name);
      const editId =
        findEntityTypeIdByName(entity.type) ??
        (kind ? KIND_TO_FALLBACK_ENTITY_TYPE_ID[kind] : undefined);
      router.push('/manage-entity-types', {
        path: {},
        query: editId ? { edit: editId } : {},
      });
    },
    [router]
  );

  // Dashboards tab: embed a specific dashboard by its saved-object title,
  // scoped to the entity via a phrase filter on `scopeField`.
  // User-linked dashboards carry a `savedObjectId` directly so the renderer
  // skips the title-based lookup.
  const renderTabDashboard = useCallback(
    (
      dashboard: {
        savedObjectTitle: string;
        scopeField: string;
        hiddenPanelIds?: ReadonlySet<string>;
        savedObjectId?: string;
      },
      entityName: string
    ) => (
      <K8sDetailDashboard
        config={{
          dashboardTitle: dashboard.savedObjectTitle,
          scopeField: dashboard.scopeField,
          hiddenPanelIds: dashboard.hiddenPanelIds ?? new Set(),
        }}
        resourceName={entityName}
        rangeFrom={flyoutTimeRange.from}
        rangeTo={flyoutTimeRange.to}
        directSavedObjectId={dashboard.savedObjectId}
      />
    ),
    [flyoutTimeRange.from, flyoutTimeRange.to]
  );

  // `agentBuilder` is an *optional* start dep on Streams — when it's
  // available (most environments) the shared flyout's "Add to chat"
  // footer button lights up and the entity context is forwarded to the
  // AI chat with the same payload Discover uses. When it's missing the
  // button is hidden and the rest of the flyout keeps working.
  const renderAlertDetailFlyout = useMemo(
    () => observability?.renderEntityCentricLabAlertDetailFlyout,
    [observability]
  );

  const onOpenAlertDetail = useCallback((request: EntityLabAlertDetailFlyoutRequest) => {
    setRuleDetailRequest(null);
    setAlertDetailRequest(request);
  }, []);

  const closeAlertDetail = useCallback(() => {
    setAlertDetailRequest(null);
  }, []);

  const onOpenRuleDetail = useCallback((request: EntityLabRuleDetailFlyoutRequest) => {
    setAlertDetailRequest(null);
    setRuleDetailRequest(request);
  }, []);

  const closeRuleDetail = useCallback(() => {
    setRuleDetailRequest(null);
  }, []);

  const flyoutServices = useMemo(
    () => ({
      agentBuilder,
      notifications,
      charts,
      renderTabDashboard,
      renderChartFrame: ({
        id,
        title,
        description,
        chart,
        children,
      }: {
        id: string;
        title: string;
        description?: string;
        chart?: import('@kbn/entity-centric-lab-flyout').FlyoutChartFrameData;
        children: React.ReactNode;
      }) => (
        <StreamsFlyoutChartPanel
          id={id}
          title={title}
          description={description}
          chart={chart}
          notifications={notifications}
        >
          {children}
        </StreamsFlyoutChartPanel>
      ),
      resourceCopy: isElasticOn,
      density: effectiveListDensity,
      tabSize: flyoutTabSize,
      enrichK8sFlyoutOverviewDetails: isElasticOn
        ? (
            entityName: string,
            rows: import('@kbn/entity-centric-lab-flyout').EntityDetailRow[]
          ) => {
            const matched = entityByName.get(entityName);
            return enrichK8sFlyoutOverviewDetails(matched, rows);
          }
        : undefined,
      getK8sFlyoutRelatedResources: isElasticOn
        ? (entityName: string) => {
            const matched = entityByName.get(entityName);
            if (!matched || matched.category !== 'kubernetes') {
              return [];
            }
            return buildK8sFlyoutRelatedResources(matched, k8sRelatedInventory);
          }
        : undefined,
      getK8sInventoryEntity: isElasticOn
        ? (entityName: string) => {
            const matched = entityByName.get(entityName);
            if (!matched) {
              return undefined;
            }
            return {
              name: matched.name,
              subType: matched.subType,
              attributes: matched.attributes,
              alerts: matched.alerts,
            };
          }
        : undefined,
      onK8sFlyoutApplyInventoryFilter: isElasticOn
        ? (sourceEntityName, apply) => {
            const matched = entityByName.get(sourceEntityName);
            if (!matched) {
              return;
            }
            handleHexTileRelatedFilter(matched, apply as HexTileRelatedFilterApplyArgs);
            // Parent-only: keep the flyout open so filters update in context. When a
            // child is docked, close the whole stack so the narrowed inventory is visible.
            if (childEntityName) {
              closeEntity();
            }
          }
        : undefined,
      onK8sFlyoutSelectRelatedEntity: isElasticOn ? handleK8sFlyoutSelectRelatedEntity : undefined,
      onOpenInventoryDashboardPreview: isElasticOn ? openInventoryDashboardPreview : undefined,
      renderAlertDetailFlyout,
      onOpenAlertDetail,
      onOpenRuleDetail,
      renderAlertsTab: ({
        alerts,
        entityName: alertEntityName,
      }: {
        alerts: import('@kbn/entity-centric-lab-flyout').AlertsTabData;
        entityName: string;
      }) => (
        <StreamsElasticOnAlertsTab
          alerts={alerts}
          entityName={alertEntityName}
          onOpenAlertRow={(row) =>
            onOpenAlertDetail({ alertRow: row, entityName: alertEntityName })
          }
          onOpenRuleRow={(row) =>
            onOpenRuleDetail({
              ruleId: alertRowToStableRuleUuid(row),
              ruleName: row.ruleName,
              entityName: alertEntityName,
              alertRow: row,
            })
          }
        />
      ),
    }),
    [
      agentBuilder,
      notifications,
      charts,
      renderTabDashboard,
      isElasticOn,
      effectiveListDensity,
      flyoutTabSize,
      renderAlertDetailFlyout,
      onOpenAlertDetail,
      onOpenRuleDetail,
      entityByName,
      k8sRelatedInventory,
      handleHexTileRelatedFilter,
      handleK8sFlyoutSelectRelatedEntity,
      closeEntity,
      childEntityName,
      openInventoryDashboardPreview,
    ]
  );

  // Latest: the view currently loaded from the nav (`?loadView=<id>`), if it
  // still resolves. Drives the Save button's "update vs save-as-new" choice and
  // the "Unsaved changes" badge.
  const loadedView = useMemo(
    () => (loadViewId ? savedViewsList.find((view) => view.id === loadViewId) : undefined),
    [loadViewId, savedViewsList]
  );

  // Snapshot of everything that makes up a "view" — feeds both the
  // "Modified" indicator and the payload written when the user hits
  // Save / Update. `null` category is the cross-category page.
  const currentViewState = useMemo<SavedViewState>(
    () => ({
      category: categoryScope ?? null,
      // Capture the cloud sub-scope so a view saved on e.g. `/entities/cloud/
      // aws/s3` reloads that exact page rather than the whole Cloud category.
      cloudProvider: cloudProviderScope ?? null,
      cloudService: cloudServiceScope ?? null,
      tab: categoryTab,
      viewMode,
      search,
      filters: activeTagFilters,
      // ElasticOn-only dimensions (empty elsewhere) — tracked so the
      // "Unsaved changes" badge lights when they change and Save/Update
      // persists them.
      extraFilters: activeExtraFilters,
      queryFilters: labFilters,
      // "Store time with view" is a per-view preference, so mirror the loaded
      // view's flag. When it's on, the live time range is part of the snapshot
      // (so changing the picker lights the "Unsaved changes" badge); when off,
      // time is left out of the comparison entirely.
      storeTime: loadedView?.state.storeTime ?? false,
      timeRange: loadedView?.state.storeTime ? { from: rangeFrom, to: rangeTo } : undefined,
      // ElasticOn "Group by" — tracked so the "Unsaved changes" badge lights on
      // change and Save/Update persists the grouping.
      groupBy,
      pageSizes,
      // K8s cascading filters — only meaningful on K8s-scoped pages; still
      // snapshotted so changing them lights the badge and Save persists them.
      k8sFilters: {
        resourceType: k8sResourceType,
        cluster: k8sClusterFilter,
        namespace: k8sNamespaceFilter,
        deployment: k8sDeploymentFilter,
        node: k8sNodeFilter,
      },
      // Cross-category "All resources" category chip.
      categoryFilter,
      // Cloud provider + generic resource-type chips (non-K8s categories).
      cloudProviderFilter,
      categoryTypeFilter,
      alertsFilter,
    }),
    [
      categoryScope,
      cloudProviderScope,
      cloudServiceScope,
      categoryTab,
      viewMode,
      search,
      activeTagFilters,
      activeExtraFilters,
      labFilters,
      loadedView,
      rangeFrom,
      rangeTo,
      groupBy,
      pageSizes,
      k8sResourceType,
      k8sClusterFilter,
      k8sNamespaceFilter,
      k8sDeploymentFilter,
      k8sNodeFilter,
      categoryFilter,
      cloudProviderFilter,
      categoryTypeFilter,
      alertsFilter,
    ]
  );

  const isLoadedViewModified = loadedView
    ? !areStatesEqual(loadedView.state, currentViewState)
    : false;

  // Snapshot encoded in `?inventory=` so copying the address bar shares the
  // exact layout (list vs hex, filters, group-by, …) plus the live time range.
  const inventorySharePayload = useMemo(() => {
    if (!isLatest) return null;
    return encodeInventorySharePayload({
      ...currentViewState,
      storeTime: true,
      timeRange: { from: rangeFrom, to: rangeTo },
    });
  }, [isLatest, currentViewState, rangeFrom, rangeTo]);

  useEffect(() => {
    if (!isLatest || !inventorySharePayload) return undefined;
    const timer = window.setTimeout(() => {
      if (skipInventoryUrlSyncRef.current) return;
      if (appliedInventoryPayloadRef.current === inventorySharePayload) return;
      const params = new URLSearchParams(location.search);
      params.set(INVENTORY_SHARE_QUERY_KEY, inventorySharePayload);
      appliedInventoryPayloadRef.current = inventorySharePayload;
      history.replace({
        pathname: location.pathname,
        search: params.toString() ? `?${params.toString()}` : '',
      });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [isLatest, inventorySharePayload, history, location.pathname, location.search]);

  // Fold the "Store time with view" choice into the state written on Save /
  // Update: capture the live time range when on, strip it when off.
  const withStoredTime = useCallback(
    (state: SavedViewState, storeTime: boolean): SavedViewState =>
      storeTime
        ? { ...state, storeTime: true, timeRange: { from: rangeFrom, to: rangeTo } }
        : { ...state, storeTime: false, timeRange: undefined },
    [rangeFrom, rangeTo]
  );

  // Update the loaded view in place with the current on-page state. Stays on the
  // same view (URL keeps its `?loadView`); the store change clears the badge.
  // Put the section's alerts filter back to the value it had before this
  // visit's saved view. The view keeps the filter in its own snapshot.
  const restoreSectionAlertsFilter = useCallback(() => {
    if (alertsBaselineScopeRef.current !== preferenceScopeKey) return;
    const stored = readInventoryPageFilters(preferenceScopeKey);
    if (stored.alertsFilter === sectionAlertsBaselineRef.current) return;
    writeInventoryFiltersBlob(preferenceScopeKey, {
      ...stored,
      alertsFilter: sectionAlertsBaselineRef.current,
    });
  }, [preferenceScopeKey]);

  const handleUpdateLoadedView = useCallback(
    (state: SavedViewState, makeDefault: boolean, storeTime: boolean, description?: string) => {
      if (!loadedView) return;
      restoreSectionAlertsFilter();
      savedViewsApi.updateViewState(loadedView.id, withStoredTime(state, storeTime));
      if ((loadedView.description ?? '') !== (description ?? '')) {
        savedViewsApi.setViewDescription(loadedView.id, description);
      }
      // Reflect the "Set as default" toggle: promote to default when checked,
      // and demote when unchecked but this view was the standing default. Leave
      // an unrelated default untouched.
      if (makeDefault) {
        savedViewsApi.setDefaultView(loadedView.id);
      } else if (savedViewsApi.defaultViewId === loadedView.id) {
        savedViewsApi.setDefaultView(null);
      }
    },
    [loadedView, restoreSectionAlertsFilter, savedViewsApi, withStoredTime]
  );

  // Save the current state as a brand-new view, then switch to it: point the URL
  // at the new id so it becomes the loaded view (and highlights in the nav). The
  // new view's category is the current category, so only the query changes.
  const handleSaveAsNewView = useCallback(
    (
      name: string,
      state: SavedViewState,
      makeDefault: boolean,
      storeTime: boolean,
      description?: string
    ) => {
      const persisted = withStoredTime(state, storeTime);
      const view = savedViewsApi.saveView(name, persisted, description);
      if (!view) return;
      restoreSectionAlertsFilter();
      if (makeDefault) savedViewsApi.setDefaultView(view.id);
      const params = new URLSearchParams(location.search);
      params.delete(ALERTS_FILTER_QUERY_PARAM);
      params.set('loadView', view.id);
      params.set(INVENTORY_SHARE_QUERY_KEY, encodeInventorySharePayload(persisted));
      appliedInventoryPayloadRef.current = params.get(INVENTORY_SHARE_QUERY_KEY);
      history.push({ pathname: location.pathname, search: `?${params.toString()}` });
    },
    [
      restoreSectionAlertsFilter,
      savedViewsApi,
      history,
      location.pathname,
      location.search,
      withStoredTime,
    ]
  );

  // Apply a saved view. Two flows:
  //   1. Same category  — mutate this mount's state in place and update
  //                        localStorage (via `applyViewToStorage`) so a
  //                        later remount hydrates from the same values.
  //   2. Different cat. — `applyViewToStorage` writes every persisted
  //                        slot synchronously (dodging the batched-setState
  //                        vs. router-unmount race), then we navigate.
  //                        The destination mount reads from localStorage
  //                        and consumes the parked search string.
  const handleApplyView = useCallback(
    (view: SavedView) => {
      applyViewToStorage(view);
      const targetCategory = view.state.category ?? null;
      const targetProvider = view.state.cloudProvider ?? null;
      const targetService = view.state.cloudService ?? null;
      const sourceCategory = categoryScope ?? null;
      const sourceProvider = cloudProviderScope ?? null;
      const sourceService = cloudServiceScope ?? null;
      // The full route identity includes the cloud sub-scope — otherwise a jump
      // between two cloud services (both `category: 'cloud'`) would be treated as
      // "same route" and never navigate.
      const isSameRoute =
        sourceCategory === targetCategory &&
        sourceProvider === targetProvider &&
        sourceService === targetService;
      if (isSameRoute) {
        // Same route → keep the mount, but sync in-memory state so the
        // UI updates without waiting for a remount. Also clear the
        // pending-search slot we just wrote — no navigation means no
        // destination mount to consume it.
        applyViewStateSnapshot(view.state);
        consumePendingSearch();
        if (isLatest) {
          const params = new URLSearchParams(location.search);
          params.delete(ALERTS_FILTER_QUERY_PARAM);
          params.set('loadView', view.id);
          params.set(
            INVENTORY_SHARE_QUERY_KEY,
            encodeInventorySharePayload({
              ...view.state,
              storeTime: view.state.storeTime,
              timeRange: view.state.timeRange,
            })
          );
          appliedInventoryPayloadRef.current = params.get(INVENTORY_SHARE_QUERY_KEY);
          history.replace({
            pathname: location.pathname,
            search: `?${params.toString()}`,
          });
        }
        return;
      }
      const loadViewQuery: Record<string, string> = {};
      if (isLatest) {
        loadViewQuery.loadView = view.id;
        loadViewQuery[INVENTORY_SHARE_QUERY_KEY] = encodeInventorySharePayload(view.state);
      }
      if (targetCategory === null) {
        router.push('/entities', { path: {}, query: loadViewQuery });
      } else if (targetCategory === 'cloud' && targetProvider && targetService) {
        router.push('/entities/cloud/{provider}/{service}', {
          path: { provider: targetProvider, service: targetService },
          query: loadViewQuery,
        });
      } else if (targetCategory === 'cloud' && targetProvider) {
        router.push('/entities/cloud/{provider}', {
          path: { provider: targetProvider },
          query: loadViewQuery,
        });
      } else {
        router.push('/entities/{category}', {
          path: { category: targetCategory },
          query: loadViewQuery,
        });
      }
    },
    [
      categoryScope,
      cloudProviderScope,
      cloudServiceScope,
      isLatest,
      history,
      location.pathname,
      location.search,
      router,
      applyViewStateSnapshot,
    ]
  );

  // ElasticOn drops the Geomap view mode. Hide its toggle option and, if a
  // previously-persisted `geomap` selection is still around, fall back to the
  // grid so the body doesn't render an unavailable view.
  const viewModeOptions = isElasticOn
    ? VIEW_MODE_OPTIONS.filter((option) => option.id !== 'geomap')
    : VIEW_MODE_OPTIONS;
  const effectiveViewMode: ViewMode = isElasticOn && viewMode === 'geomap' ? 'grid' : viewMode;

  const sectionTitle =
    headerLabel ??
    (isElasticOn
      ? i18n.translate('xpack.streams.entityCentricLab.entities.titleResources', {
          defaultMessage: 'All entities',
        })
      : i18n.translate('xpack.streams.entityCentricLab.entities.title', {
          defaultMessage: 'All entities',
        }));
  const inventoryTitle = loadedView
    ? i18n.translate('xpack.streams.entityCentricLab.entities.titleWithView', {
        defaultMessage: '{section} - {viewName}',
        values: { section: sectionTitle, viewName: loadedView.name },
      })
    : sectionTitle;

  const inventoryTabs = useMemo<AppHeaderTab[] | undefined>(() => {
    if (isLatest) return undefined;
    return [
      {
        id: 'inventory',
        label: i18n.translate('xpack.streams.entityCentricLab.entities.tabs.inventory', {
          defaultMessage: 'Inventory ({count})',
          values: { count: scopedEntities.length.toLocaleString() },
        }),
        isSelected: categoryTab === 'inventory',
        onClick: () => setCategoryTab('inventory'),
        'data-test-subj': 'entityCentricLabInventoryTab',
      },
      {
        id: 'monitoring',
        label: i18n.translate('xpack.streams.entityCentricLab.entities.tabs.monitoringAssets', {
          defaultMessage: 'Monitoring',
        }),
        isSelected: categoryTab === 'monitoring',
        onClick: () => setCategoryTab('monitoring'),
        'data-test-subj': 'entityCentricLabMonitoringAssetsTab',
      },
    ];
  }, [categoryTab, isLatest, scopedEntities.length]);

  const openSaveViewModal = useCallback((mode?: 'update' | 'new') => {
    setSaveViewOpenMode(mode);
    setSaveViewRequest((current) => current + 1);
  }, []);

  const handleResetLoadedView = useCallback(() => {
    if (!loadedView) return;
    applyViewStateSnapshot(loadedView.state);
  }, [applyViewStateSnapshot, loadedView]);

  const inventoryMenu = useMemo<AppHeaderMenu | undefined>(() => {
    if (isInfraShortTerm) return undefined;
    const items: NonNullable<AppHeaderMenu['items']> = [];
    if (isElasticOn) {
      if (savedViewsInHeader && savedViewsList.length > 0) {
        items.push({
          id: 'savedViews',
          order: 0,
          label: loadedView
            ? i18n.translate('xpack.streams.entityCentricLab.savedViews.headerSelector.loaded', {
                defaultMessage: 'View: {viewName}',
                values: { viewName: loadedView.name },
              })
            : i18n.translate('xpack.streams.entityCentricLab.savedViews.headerSelector.label', {
                defaultMessage: 'View: -',
              }),
          iconType: 'chevronSingleDown',
          iconSide: 'right',
          testId: 'entityCentricLabSavedViewsSelector',
          popoverWidth: 320,
          popoverTestId: 'entityCentricLabSavedViewsSelectorPopover',
          searchable: true,
          searchPlaceholder: i18n.translate(
            'xpack.streams.entityCentricLab.savedViews.headerSelector.search',
            { defaultMessage: 'Search views' }
          ),
          items: [
            ...savedViewsList.map((view) => ({
              id: `savedView-${view.id}`,
              label: view.name,
              description: isPhase1 ? undefined : view.description,
              isSelected: loadedView?.id === view.id,
              labelBadgeText:
                !isPhase1 && defaultViewId === view.id
                  ? i18n.translate(
                      'xpack.streams.entityCentricLab.savedViews.headerSelector.default',
                      { defaultMessage: 'Default' }
                    )
                  : undefined,
              run: () => handleApplyView(view),
              testId: `entityCentricLabSavedViewsSelector-${view.id}`,
            })),
            {
              id: 'manageSavedViews',
              label: i18n.translate(
                'xpack.streams.entityCentricLab.savedViews.headerSelector.manage',
                { defaultMessage: 'Manage saved views' }
              ),
              iconType: 'gear',
              separator: 'above',
              pinned: true,
              run: () =>
                openManageSavedViews({
                  showDefault: !isPhase1,
                  showExtendedFields: !isPhase1,
                  getTime: () => ({ from: rangeFrom, to: rangeTo }),
                }),
              testId: 'entityCentricLabSavedViewsSelectorManage',
            },
          ],
        });
      }
      items.push(
        {
          id: 'saveView',
          order: 1,
          label: i18n.translate('xpack.streams.entityCentricLab.savedViews.saveViewButton.label', {
            defaultMessage: 'Save view',
          }),
          iconType: 'save',
          run: () => openSaveViewModal(),
          disableButton: isCategoryEmptyState,
          testId: 'entityCentricLabSaveViewButton',
          popoverWidth: 240,
          popoverTestId: 'entityCentricLabSaveViewMenu',
          splitButtonProps: {
            secondaryButtonAriaLabel: i18n.translate(
              'xpack.streams.entityCentricLab.savedViews.saveViewButton.moreOptions',
              { defaultMessage: 'More save options' }
            ),
            items: [
              {
                id: 'saveAs',
                label: i18n.translate(
                  'xpack.streams.entityCentricLab.savedViews.saveViewButton.saveAs',
                  { defaultMessage: 'Save as' }
                ),
                iconType: 'save',
                run: () => openSaveViewModal('new'),
                testId: 'entityCentricLabSaveViewSaveAs',
              },
              {
                id: 'resetChanges',
                label: i18n.translate(
                  'xpack.streams.entityCentricLab.savedViews.saveViewButton.resetChanges',
                  { defaultMessage: 'Reset changes' }
                ),
                iconType: 'undo',
                disableButton: !loadedView || !isLoadedViewModified,
                run: () => handleResetLoadedView(),
                testId: 'entityCentricLabSaveViewReset',
              },
            ],
          },
          badge:
            loadedView && isLoadedViewModified
              ? {
                  label: i18n.translate(
                    'xpack.streams.entityCentricLab.savedViews.saveViewButton.unsaved',
                    {
                      defaultMessage: 'Unsaved changes in {viewName}',
                      values: { viewName: loadedView.name },
                    }
                  ),
                  color: 'warning',
                  'data-test-subj': 'entityCentricLabSaveViewUnsavedBadge',
                }
              : undefined,
        },
        {
          id: 'playTour',
          order: 2,
          label: i18n.translate('xpack.streams.entityCentricLab.entities.moreActions.playTour', {
            defaultMessage: 'Play feature tour',
          }),
          iconType: 'play',
          overflow: true,
          run: () => startScenarioTour(),
          testId: 'entityCentricLabMoreActionsPlayTour',
        }
      );
    }
    const menu: AppHeaderMenu = {};
    if (items.length > 0) menu.items = items;
    if (!isPhase1) {
      menu.primaryActionItem = {
        id: 'manageEntityTypes',
        label: i18n.translate('xpack.streams.entityCentricLab.entities.manageButton', {
          defaultMessage: 'Manage {thing} types',
          values: { thing: labThing(isElasticOn) },
        }),
        iconType: 'gear',
        run: () => {
          router.push('/manage-entity-types', { path: {}, query: {} });
        },
        testId: 'entityCentricLabManageEntityTypesButton',
      };
    }
    if (isElasticOn && canRevertToClassicUx) {
      menu.switch = {
        id: 'newExperience',
        label: i18n.translate('xpack.streams.entityCentricLab.entities.moreActions.newExperience', {
          defaultMessage: 'New experience',
        }),
        checked: newInfraEnabled,
        onChange: handleToggleNewExperience,
        overflow: true,
        'data-test-subj': 'entityCentricLabNewExperienceSwitch',
      };
    }
    if (!menu.items && !menu.primaryActionItem && !menu.switch) return undefined;
    return menu;
  }, [
    canRevertToClassicUx,
    defaultViewId,
    handleApplyView,
    handleResetLoadedView,
    handleToggleNewExperience,
    isCategoryEmptyState,
    isLoadedViewModified,
    isElasticOn,
    loadedView,
    rangeFrom,
    rangeTo,
    savedViewsInHeader,
    savedViewsList,
    isInfraShortTerm,
    isPhase1,
    newInfraEnabled,
    openSaveViewModal,
    router,
    startScenarioTour,
  ]);

  const turnOffNewExperienceModal = confirmTurnOffNewExperience ? (
    <EuiConfirmModal
      title={
        isPersonalSwitch
          ? i18n.translate(
              'xpack.streams.entityCentricLab.entities.turnOffNewExperience.personalTitle',
              { defaultMessage: 'Turn off the new experience?' }
            )
          : i18n.translate('xpack.streams.entityCentricLab.entities.turnOffNewExperience.title', {
              defaultMessage: 'Turn off the new experience for this space?',
            })
      }
      onCancel={() => setConfirmTurnOffNewExperience(false)}
      onConfirm={turnOffNewExperience}
      cancelButtonText={i18n.translate(
        'xpack.streams.entityCentricLab.entities.turnOffNewExperience.cancel',
        { defaultMessage: 'Cancel' }
      )}
      confirmButtonText={i18n.translate(
        'xpack.streams.entityCentricLab.entities.turnOffNewExperience.confirm',
        { defaultMessage: 'Turn off' }
      )}
      defaultFocusedButton="confirm"
      data-test-subj="entityCentricLabTurnOffNewExperienceModal"
    >
      <p>
        {isPersonalSwitch
          ? i18n.translate(
              'xpack.streams.entityCentricLab.entities.turnOffNewExperience.personalBody',
              {
                defaultMessage:
                  'This only changes what you see. You can turn it back on from the three dots menu.',
              }
            )
          : i18n.translate('xpack.streams.entityCentricLab.entities.turnOffNewExperience.body', {
              defaultMessage:
                'As an admin, you can turn this off. Everyone using this space will go back to the classic experience. You can toggle it back from the three dots menu or from Advanced Settings > Observability.',
            })}
      </p>
    </EuiConfirmModal>
  ) : null;

  const [saveViewTourBox, setSaveViewTourBox] = useState<{
    top: number;
    left: number;
    width: number;
    height: number;
  } | null>(null);
  const showSaveViewTour = isElasticOn && isTourActive && tourStep === 4;

  useLayoutEffect(() => {
    if (!showSaveViewTour) return;
    const measure = () => {
      const button = document.querySelector('[data-test-subj="entityCentricLabSaveViewButton"]');
      if (!(button instanceof HTMLElement)) return;
      // The test id sits on the primary action. Anchor the whole split button.
      const target = button.closest('.euiSplitButton') ?? button;
      const rect = target.getBoundingClientRect();
      setSaveViewTourBox({
        top: rect.top,
        left: rect.left,
        width: rect.width,
        height: rect.height,
      });
    };
    measure();
    const frame = window.requestAnimationFrame(measure);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [showSaveViewTour]);

  if (showOldExperiencePage) {
    return (
      <>
        <OldExperiencePage
          onSwitch={handleTransitionSwitch}
          onToggleNewExperience={canRevertToClassicUx ? handleToggleNewExperience : undefined}
          showTransitionModal={showOldPageTransitionModal}
          onDeclineSwitch={declineNewExperience}
          newExperienceEnabled={newInfraEnabled}
          showRevertFeedback={revertFeedbackRequested}
          personalSwitch={isPersonalSwitch}
          mvp={scenarioVariation === 'mvp'}
          ga={scenarioVariation === 'ga'}
        />
        {turnOffNewExperienceModal}
        {isElasticOn ? <VariationSwitcher /> : null}
      </>
    );
  }

  const inventoryHeaderNode = (
    <StreamsAppHeader
      title={inventoryTitle}
      tabs={inventoryTabs}
      menu={inventoryMenu}
      docLink={isElasticOn ? 'https://ela.st/entity-centric-docs' : undefined}
    />
  );
  const inventoryHeader =
    showSaveViewTour && saveViewTourBox ? (
      <EuiTourStep
        step={4}
        stepsTotal={tourStepCount}
        isStepOpen
        subtitle="New infrastructure inventory"
        title="Save and share views"
        content={
          <p>
            Capture your current filters, grouping, and layout as a saved view. Access it from the{' '}
            {savedViewsInHeader ? 'header' : 'left nav'} or share the link with your team.
          </p>
        }
        onFinish={closeTour}
        footerAction={
          <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty size="s" onClick={closeTour}>
                Close tour
              </EuiButtonEmpty>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButton size="s" onClick={advanceTour}>
                Next
              </EuiButton>
            </EuiFlexItem>
          </EuiFlexGroup>
        }
        anchorPosition="downCenter"
      >
        <span
          css={css`
            display: block;
            width: ${saveViewTourBox.width}px;
            height: ${saveViewTourBox.height}px;
          `}
        />
      </EuiTourStep>
    ) : isElasticOn && isTourActive && tourStep === 5 ? (
      <EuiTourStep
        step={5}
        stepsTotal={tourStepCount}
        isStepOpen
        subtitle="New infrastructure inventory"
        title="Help us improve"
        content={
          <p>
            Have feedback? Found something that could work better? Let us know — your input shapes
            what comes next.
            {scenarioVariation === 'deprecated' ? null : isPersonalSwitch ? (
              <>
                {' '}
                You can switch back anytime from the three dots menu at the top right of the page.
              </>
            ) : scenarioVariation !== 'banner-user' ? (
              <>
                {' '}
                You can switch back to the classic view anytime from{' '}
                <strong>Advanced Settings &gt; Observability</strong>.
              </>
            ) : null}
          </p>
        }
        onFinish={closeTour}
        footerAction={
          <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiButtonEmpty size="s" onClick={closeTour}>
                Close tour
              </EuiButtonEmpty>
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiButton size="s" onClick={closeTour}>
                Done
              </EuiButton>
            </EuiFlexItem>
          </EuiFlexGroup>
        }
        anchorPosition="downRight"
      >
        <span
          css={css`
            display: block;
            width: 32px;
            height: 32px;
          `}
        />
      </EuiTourStep>
    ) : null;

  return (
    <>
      <div css={inventoryPushShellCss} data-test-subj="entityCentricLabInventoryPushShell">
        <div
          css={css`
            position: relative;
          `}
        >
          {inventoryHeaderNode}
          {inventoryHeader ? (
            <div
              css={
                showSaveViewTour && saveViewTourBox
                  ? css`
                      position: fixed;
                      top: ${saveViewTourBox.top}px;
                      left: ${saveViewTourBox.left}px;
                      width: ${saveViewTourBox.width}px;
                      height: ${saveViewTourBox.height}px;
                      z-index: 2;
                      pointer-events: none;
                    `
                  : css`
                      position: absolute;
                      top: 8px;
                      right: 12px;
                      z-index: 2;
                    `
              }
            >
              {inventoryHeader}
            </div>
          ) : null}
        </div>
        {isElasticOn ? (
          <SaveViewButton
            hideButton
            openRequest={saveViewRequest}
            openMode={saveViewOpenMode}
            currentState={currentViewState}
            loadedView={loadedView}
            isModified={isLoadedViewModified}
            onUpdate={handleUpdateLoadedView}
            onSaveAsNew={handleSaveAsNewView}
            showMakeDefault={!isPhase1}
            showExtendedFields={!isPhase1}
            inHeader={savedViewsInHeader}
            existingViews={savedViewsApi.views}
            isLoadedViewDefault={
              Boolean(loadedView) && savedViewsApi.defaultViewId === loadedView?.id
            }
            disabled={isCategoryEmptyState}
          />
        ) : null}
        <StreamsAppPageTemplate.Body css={inventoryPushBodyCss}>
          {dataset.totalBeforeTruncation && filteredEntities.length >= dataset.totalEntities ? (
            <>
              <LabTruncationCallout />
              <EuiSpacer size="s" />
            </>
          ) : null}
          <EuiFlexGroup
            gutterSize="l"
            alignItems="flexStart"
            responsive={false}
            css={inventoryPushFlexItemCss}
          >
            <EuiFlexItem css={inventoryPushFlexItemCss}>
              {showOverviewTab ? (
                categoryScope ? (
                  isDemoEmptyCategoryPage ? (
                    <AddObservabilityDataEmptyPrompt categoryScope={categoryScope} />
                  ) : (
                    <MonitoringAssetsView
                      category={categoryScope}
                      onSelectEntity={openEntity}
                      scopeLabel={cloudProviderScope ? headerLabel : undefined}
                      dataStreamNameIncludes={cloudStreamMatch}
                    />
                  )
                ) : (
                  <AllEntitiesOverviewView onSelectEntity={openEntity} />
                )
              ) : showAddDataEmptyPrompt ? (
                <AddObservabilityDataEmptyPrompt categoryScope={categoryScope} />
              ) : isElasticOn ? (
                <>
                  {/*
                  ElasticOn Inventory toolbar (3 rows):
                    1. Unified KQL search bar — the same "multidimensional
                       filter" used on Hosts / Infrastructure inventory (query
                       + "+ Add filter" + time range + auto-refresh). There's
                       no backing index, so the KQL / filters are evaluated
                       in-memory against the seeded entities (see entity_kql).
                       `search` doubles as the query string so saved views keep
                       working unchanged.
                    2. Independent facet filters (region, environment, …).
                       Rows 1–2 stick to the top of the scrolling body.
                    3. Summary cards, when that variation is on, sit under the filters.
                    4. Count + Group-by + view-mode toggle.
                */}
                  <div
                    css={inventoryStickyFiltersCss}
                    data-test-subj="entityCentricLabStickyFilters"
                  >
                    <EuiTourStep
                      display="block"
                      step={1}
                      stepsTotal={tourStepCount}
                      isStepOpen={isTourActive && tourStep === 1}
                      subtitle="New infrastructure inventory"
                      title="Search and filter"
                      content={
                        <p>
                          {isPhase1
                            ? 'Filter entities by name, team, or category-specific attributes using KQL. Add structured filters with the + button.'
                            : 'Filter entities by name, health, team, or category-specific attributes using KQL. Add structured filters with the + button.'}
                        </p>
                      }
                      onFinish={closeTour}
                      footerAction={
                        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
                          <EuiFlexItem grow={false}>
                            <EuiButtonEmpty size="s" onClick={closeTour}>
                              Close tour
                            </EuiButtonEmpty>
                          </EuiFlexItem>
                          <EuiFlexItem grow={false}>
                            <EuiButton size="s" onClick={advanceTour}>
                              Next
                            </EuiButton>
                          </EuiFlexItem>
                        </EuiFlexGroup>
                      }
                      anchorPosition="downCenter"
                    >
                      <div css={[NO_GROW, inventorySearchBarShellCss]}>
                        <EuiFlexGroup
                          gutterSize="xs"
                          alignItems="center"
                          responsive={false}
                          wrap
                          css={INVENTORY_TOOLBAR_WRAP}
                        >
                          <EuiFlexItem css={inventorySearchBarRowCss}>
                            <unifiedSearch.ui.SearchBar
                              appName="streamsApp"
                              indexPatterns={labDataView ? [labDataView] : []}
                              showQueryInput
                              showQueryMenu
                              showFilterBar
                              showDatePicker
                              showTimeWindowButtons={false}
                              isAutoRefreshDisabled={false}
                              displayStyle="inPage"
                              query={{ query: search, language: 'kuery' } as Query}
                              filters={labFilters}
                              dateRangeFrom={rangeFrom}
                              dateRangeTo={rangeTo}
                              onQuerySubmit={(payload, isUpdate) => {
                                const nextQuery = payload.query?.query;
                                setSearch(typeof nextQuery === 'string' ? nextQuery : '');
                                if (payload.dateRange) {
                                  handleTimeChange({
                                    start: payload.dateRange.from,
                                    end: payload.dateRange.to,
                                  });
                                }
                                if (!isUpdate) handleLiveRefresh();
                              }}
                              onFiltersUpdated={setLabFilters}
                              onRefresh={handleLiveRefresh}
                              commonlyUsedRanges={inventoryCommonlyUsedRanges}
                              placeholder={i18n.translate(
                                'xpack.streams.entityCentricLab.entities.searchBarPlaceholder',
                                {
                                  defaultMessage: 'Search {things} — e.g. {example}',
                                  values: {
                                    things: labThings(isElasticOn),
                                    example:
                                      effectiveCategoryScope === 'kubernetes'
                                        ? 'cluster:prod* AND namespace:payments'
                                        : effectiveCategoryScope === 'hosts'
                                          ? isPhase1
                                            ? 'os:linux AND type:host'
                                            : 'os:linux AND health:unhealthy'
                                          : effectiveCategoryScope === 'cloud' &&
                                              cloudProviderScope !== 'aws'
                                            ? isPhase1
                                              ? 'cloud.provider:aws'
                                              : 'cloud.provider:aws AND health:unhealthy'
                                            : isPhase1
                                              ? 'environment:production'
                                              : 'health:unhealthy AND environment:production',
                                  },
                                }
                              )}
                            />
                          </EuiFlexItem>
                        </EuiFlexGroup>
                      </div>
                    </EuiTourStep>
                    <EuiSpacer size="s" />
                    <EuiFlexGroup
                      gutterSize="s"
                      alignItems="center"
                      responsive={false}
                      wrap
                      css={INVENTORY_TOOLBAR_WRAP}
                    >
                      {getVisibleTagKeys(isElasticOn, isPhase1).length > 0 ? (
                        <EuiFlexItem
                          grow={false}
                          css={css`
                            flex: 0 1 auto;
                            max-width: 100%;
                          `}
                        >
                          <EntitiesTagFilters
                            facets={tagFacets}
                            activeFilters={activeTagFilters}
                            onChange={setActiveTagFilters}
                            compressed
                            hideClear
                            isElasticOn
                            isPhase1={isPhase1}
                          />
                        </EuiFlexItem>
                      ) : null}
                      {isCrossCategoryPage && categoriesWithEntities.length >= 2 ? (
                        <EuiFlexItem
                          grow={false}
                          css={css`
                            flex: 0 1 auto;
                            max-width: 100%;
                            min-width: min(100%, 180px);
                          `}
                        >
                          <EuiComboBox
                            compressed
                            singleSelection={{ asPlainText: true }}
                            options={categoriesWithEntities.map((c) => ({
                              label: c.label,
                              value: c.id,
                            }))}
                            selectedOptions={
                              categoryFilter === CATEGORY_FILTER_ALL
                                ? []
                                : categoriesWithEntities
                                    .filter((c) => c.id === categoryFilter)
                                    .map((c) => ({
                                      label: `Entity category: ${c.label}`,
                                      value: c.id,
                                    }))
                            }
                            onChange={(selected) => {
                              handleCategoryFilterChange(
                                selected.length > 0
                                  ? (selected[0].value as string)
                                  : CATEGORY_FILTER_ALL
                              );
                            }}
                            placeholder={i18n.translate(
                              'xpack.streams.entityCentricLab.entities.categoryFilter.placeholder',
                              { defaultMessage: 'All entity categories' }
                            )}
                            isClearable
                            aria-label={i18n.translate(
                              'xpack.streams.entityCentricLab.entities.categoryFilter.ariaLabel',
                              { defaultMessage: 'Filter by entity category' }
                            )}
                            data-test-subj="entityCentricLabCategoryFilter"
                            fullWidth
                          />
                        </EuiFlexItem>
                      ) : null}
                      {extraFilterDefs.length > 0 ? (
                        <EuiFlexItem grow={false}>
                          <EntityExtraFilters
                            defs={extraFilterDefs}
                            facets={extraFacets}
                            activeFilters={activeExtraFilters}
                            onChange={setActiveExtraFilters}
                            compressed
                          />
                        </EuiFlexItem>
                      ) : null}
                      {isCloudCategoryPage ? (
                        <EuiFlexItem grow={false}>
                          <CloudProviderFilter
                            value={cloudProviderFilter}
                            onChange={setCloudProviderFilter}
                          />
                        </EuiFlexItem>
                      ) : null}
                      {showK8sFilters ? (
                        <EuiFlexItem grow={false}>
                          <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
                            <EuiFlexItem grow={false}>
                              <KubernetesResourceTypeFilter
                                value={k8sResourceType}
                                onChange={handleK8sResourceTypeChange}
                              />
                            </EuiFlexItem>
                            {k8sFilterVisibility.showCluster && k8sClusterNames.length > 0 ? (
                              <EuiFlexItem grow={false}>
                                <KubernetesClusterFilter
                                  clusterNames={k8sClusterNames}
                                  value={k8sClusterFilter}
                                  onChange={handleK8sClusterChange}
                                />
                              </EuiFlexItem>
                            ) : null}
                            {k8sFilterVisibility.showNode && k8sNodeNames.length > 0 ? (
                              <EuiFlexItem grow={false}>
                                <KubernetesNodeFilter
                                  nodeNames={k8sNodeNames}
                                  value={effectiveK8sNodeFilter}
                                  onChange={setK8sNodeFilter}
                                />
                              </EuiFlexItem>
                            ) : null}
                            {k8sFilterVisibility.showNamespace && k8sNamespaceNames.length > 0 ? (
                              <EuiFlexItem grow={false}>
                                <KubernetesNamespaceFilter
                                  namespaceNames={k8sNamespaceNames}
                                  value={effectiveK8sNamespaceFilter}
                                  onChange={handleK8sNamespaceChange}
                                />
                              </EuiFlexItem>
                            ) : null}
                            {k8sFilterVisibility.showDeployment && k8sDeploymentNames.length > 0 ? (
                              <EuiFlexItem grow={false}>
                                <KubernetesDeploymentFilter
                                  deploymentNames={k8sDeploymentNames}
                                  value={effectiveK8sDeploymentFilter}
                                  onChange={setK8sDeploymentFilter}
                                />
                              </EuiFlexItem>
                            ) : null}
                          </EuiFlexGroup>
                        </EuiFlexItem>
                      ) : null}
                      {showCategoryTypeFilter ? (
                        <EuiFlexItem grow={false}>
                          <CategoryResourceTypeFilter
                            typeLabels={categoryTypeLabels}
                            value={categoryTypeFilter}
                            onChange={setCategoryTypeFilter}
                          />
                        </EuiFlexItem>
                      ) : null}
                      {isElasticOn ? (
                        <EuiFlexItem grow={false}>
                          <EntityAlertsFilter
                            value={alertsFilter}
                            onChange={handleAlertsFilterChange}
                          />
                        </EuiFlexItem>
                      ) : null}
                      {hasActiveFilters ? (
                        <EuiFlexItem grow={false}>
                          <EuiButtonEmpty
                            size="xs"
                            flush="left"
                            iconType="cross"
                            onClick={handleClearFilters}
                            data-test-subj="entityCentricLabClearFilters"
                          >
                            {i18n.translate(
                              'xpack.streams.entityCentricLab.entities.clearFilters',
                              {
                                defaultMessage: 'Clear filters',
                              }
                            )}
                          </EuiButtonEmpty>
                        </EuiFlexItem>
                      ) : null}
                    </EuiFlexGroup>
                    <EuiSpacer size="s" />
                  </div>
                  {showSummaryCards ? (
                    <>
                      <InventorySummaryCards
                        entities={filteredEntitiesAfterCategoryType}
                        thingsLabel={labThingsLabel(isElasticOn)}
                        scopeKey={inventorySummaryScopeKey}
                        alertsFilter={alertsFilter}
                        onAlertsFilterChange={handleAlertsFilterChange}
                        charts={charts}
                        density={effectiveListDensity}
                      />
                      <EuiSpacer size="s" />
                    </>
                  ) : null}
                  <EuiFlexGroup
                    alignItems="center"
                    gutterSize="s"
                    responsive={false}
                    wrap
                    css={INVENTORY_TOOLBAR_WRAP}
                  >
                    <EuiFlexItem
                      grow={false}
                      css={css`
                        flex: 1 1 200px;
                        min-width: 0;
                      `}
                    >
                      <EuiTitle size="xxs">
                        <h3>
                          {i18n.translate('xpack.streams.entityCentricLab.entities.summary', {
                            defaultMessage: '{count} {things} · {groups} Groups',
                            values: {
                              count: entityCountLabel,
                              things: labThingsLabel(isElasticOn),
                              groups: isElasticOn
                                ? elasticOnGroupCount
                                : categoryScope
                                  ? filteredEntities.length > 0
                                    ? 1
                                    : 0
                                  : dataset.totalGroups,
                            },
                          })}
                        </h3>
                      </EuiTitle>
                    </EuiFlexItem>
                    <EuiFlexItem
                      grow={false}
                      css={css`
                        flex: 0 1 auto;
                        max-width: 100%;
                      `}
                    >
                      <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
                        <EuiFlexItem grow={false}>
                          <EuiTourStep
                            step={2}
                            stepsTotal={tourStepCount}
                            isStepOpen={isTourActive && tourStep === 2}
                            subtitle="New infrastructure inventory"
                            title="Toggle between views"
                            content={
                              <p>
                                Switch between the list view when you need to find something
                                specific and the hexagon map for an at-a-glance overview.
                              </p>
                            }
                            onFinish={closeTour}
                            footerAction={
                              <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
                                <EuiFlexItem grow={false}>
                                  <EuiButtonEmpty size="s" onClick={closeTour}>
                                    Close tour
                                  </EuiButtonEmpty>
                                </EuiFlexItem>
                                <EuiFlexItem grow={false}>
                                  <EuiButton size="s" onClick={advanceTour}>
                                    Next
                                  </EuiButton>
                                </EuiFlexItem>
                              </EuiFlexGroup>
                            }
                            anchorPosition="downCenter"
                          >
                            <EuiButtonGroup
                              legend={i18n.translate(
                                'xpack.streams.entityCentricLab.entities.viewMode.legend',
                                { defaultMessage: 'View mode' }
                              )}
                              options={viewModeOptions}
                              idSelected={effectiveViewMode}
                              onChange={(id) => {
                                persistViewModeRef.current = !loadViewId;
                                setViewMode(id as ViewMode);
                              }}
                              isIconOnly
                              buttonSize="compressed"
                              color="text"
                              data-test-subj="entityCentricLabEntitiesViewModeToggle"
                            />
                          </EuiTourStep>
                        </EuiFlexItem>
                        {showDensityPicker &&
                        (effectiveViewMode === 'list' || effectiveViewMode === 'grid') ? (
                          <EuiFlexItem grow={false}>
                            <ListDisplayOptionsPopover
                              density={effectiveListDensity}
                              onChange={setListDensity}
                            />
                          </EuiFlexItem>
                        ) : null}
                        <EuiFlexItem grow={false}>
                          <EntityGroupByControls
                            fields={viewGroupByFields}
                            groupBy={groupBy}
                            onChange={setGroupBy}
                            lockedFieldIds={categoryScope ? ['category'] : []}
                            variant="link"
                            linkPrefix={i18n.translate(
                              'xpack.streams.entityCentricLab.entities.groupBy.linkLabel',
                              {
                                defaultMessage: 'Group {things} by',
                                values: { things: labThingsLabel(isElasticOn) },
                              }
                            )}
                          />
                        </EuiFlexItem>
                      </EuiFlexGroup>
                    </EuiFlexItem>
                  </EuiFlexGroup>
                  <EuiHorizontalRule margin="s" />
                  {isBannerScenario && !bannerDismissed ? (
                    <>
                      <InfrastructureExperienceBanner
                        scenarioVariation={scenarioVariation}
                        canRevert={canRevertToClassicUx}
                        personalSwitch={isPersonalSwitch}
                        onTakeTour={startScenarioTour}
                        onRevert={openRevertSettings}
                        onDismiss={dismissScenarioBanner}
                      />
                      <EuiSpacer size="s" />
                    </>
                  ) : null}
                  <EntityErrorBoundary section="Entity view">
                    {effectiveViewMode === 'grid' ? (
                      <GroupedGridView
                        key={`grid-${phaseVariation}`}
                        entities={filteredEntities}
                        onSelectEntity={openEntity}
                        selectedEntityName={selectedEntityName}
                        groupCloudByProvider={false}
                        enablePaletteColoring={isElasticOn}
                        refreshTick={refreshTick}
                        customGroupBy={viewCustomGroupBy}
                        hideCategoryHeader={!!categoryScope}
                        density={effectiveListDensity}
                        onHexTileFilterFor={handleHexTileFilterFor}
                        onHexTileRelatedFilter={
                          enableK8sAddToFilterActions ? handleHexTileRelatedFilter : undefined
                        }
                        k8sRelatedInventory={
                          enableK8sAddToFilterActions ? k8sRelatedInventory : undefined
                        }
                        colorByTourStep={
                          isTourActive && tourStep === 3
                            ? {
                                isOpen: true,
                                step: 3,
                                stepsTotal: tourStepCount,
                                onNext: advanceTour,
                                onClose: closeTour,
                              }
                            : undefined
                        }
                      />
                    ) : (
                      <SecurityGroupingView
                        key={`${groupBy.join(',')}-${phaseVariation}`}
                        entities={filteredEntities}
                        onSelectEntity={openEntity}
                        onSelectEntityAlerts={openEntityOnAlertsTab}
                        groupByFields={viewGroupByFields}
                        activeGroupBy={viewGroupBy}
                        refreshTick={refreshTick}
                        density={effectiveListDensity}
                        onK8sCellFilter={
                          enableK8sAddToFilterActions ? handleK8sInventoryCellFilter : undefined
                        }
                      />
                    )}
                  </EntityErrorBoundary>
                </>
              ) : (
                <>
                  {/*
              Saved views: a compact toolbar row above the search/filters
              row. Lets the user snapshot the current category + tab +
              view mode + tag filters + search under a name, and re-load
              it later (potentially on a different category, in which
              case the apply handler routes to the target page).

              Latest relocates this list into the left nav (a "Saved views"
              section), so it renders only the compact "Save view" button in
              the filters row below instead of this full bar.
            */}
                  {isLatest ? null : (
                    <>
                      <SavedViewsBar
                        currentState={currentViewState}
                        onApplyView={handleApplyView}
                        savedViews={savedViewsApi}
                      />
                      <EuiSpacer size="s" />
                    </>
                  )}
                  {/*
          Search, tag filters and time picker share one row to keep the
          page top compact. `NO_GROW` is applied to the wrapper so the row
          stays at content height when the body shrinks (same trick as the
          toolbar below — see the `NO_GROW` definition for the rationale).
        */}
                  <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} css={NO_GROW}>
                    <EuiFlexItem>
                      <EuiFieldSearch
                        fullWidth
                        incremental
                        placeholder={i18n.translate(
                          'xpack.streams.entityCentricLab.entities.searchPlaceholder',
                          { defaultMessage: 'Filter entities by name' }
                        )}
                        value={search}
                        onChange={(event) => setSearch(event.target.value)}
                        data-test-subj="entityCentricLabEntitiesSearch"
                      />
                    </EuiFlexItem>
                    <EuiFlexItem grow={false}>
                      <EntitiesTagFilters
                        facets={tagFacets}
                        activeFilters={activeTagFilters}
                        onChange={setActiveTagFilters}
                        isPhase1={isPhase1}
                      />
                    </EuiFlexItem>
                    <EuiFlexItem grow={false}>
                      <EuiSuperDatePicker
                        start={rangeFrom}
                        end={rangeTo}
                        onTimeChange={handleTimeChange}
                        onRefresh={handleTimeRefresh}
                        showUpdateButton={false}
                        width="auto"
                        commonlyUsedRanges={inventoryCommonlyUsedRanges}
                        data-test-subj="entityCentricLabEntitiesTimePicker"
                      />
                    </EuiFlexItem>
                    {isLatest ? (
                      <EuiFlexItem grow={false}>
                        {/*
                        Latest: the saved-views list lives in the left nav, so
                        the toolbar only carries the save action. When a view is
                        loaded, Save offers to update it or fork a new one; the
                        new/updated view shows up under "Saved views" in the nav
                        (same localStorage store).
                      */}
                        <SaveViewButton
                          currentState={currentViewState}
                          loadedView={loadedView}
                          isModified={isLoadedViewModified}
                          onUpdate={handleUpdateLoadedView}
                          onSaveAsNew={handleSaveAsNewView}
                          showMakeDefault={isElasticOn && !isPhase1}
                          showExtendedFields={!isElasticOn || !isPhase1}
                          inHeader={savedViewsInHeader}
                          existingViews={savedViewsApi.views}
                          isLoadedViewDefault={
                            Boolean(loadedView) && savedViewsApi.defaultViewId === loadedView?.id
                          }
                          disabled={isCategoryEmptyState}
                        />
                      </EuiFlexItem>
                    ) : null}
                  </EuiFlexGroup>
                  <EuiSpacer size="s" />
                  <EuiFlexGroup
                    alignItems="center"
                    gutterSize="s"
                    responsive={false}
                    wrap
                    css={NO_GROW}
                  >
                    <EuiFlexItem grow={false}>
                      <EuiTitle size="xxs">
                        <h3>
                          {i18n.translate('xpack.streams.entityCentricLab.entities.summary', {
                            defaultMessage: '{count} {things} · {groups} Groups',
                            values: {
                              count: entityCountLabel,
                              things: labThingsLabel(isElasticOn),
                              // On the cross-category page the dataset-wide group
                              // total is the right summary. When scoped to one
                              // category the grid only ever renders that single
                              // section, so collapse the count to 1 (or 0 if the
                              // category is empty).
                              groups: categoryScope
                                ? filteredEntities.length > 0
                                  ? 1
                                  : 0
                                : dataset.totalGroups,
                            },
                          })}
                        </h3>
                      </EuiTitle>
                    </EuiFlexItem>
                    <EuiFlexItem />
                    <EuiFlexItem grow={false}>
                      <EuiButtonGroup
                        legend={i18n.translate(
                          'xpack.streams.entityCentricLab.entities.viewMode.legend',
                          {
                            defaultMessage: 'View mode',
                          }
                        )}
                        options={viewModeOptions}
                        idSelected={effectiveViewMode}
                        onChange={(id) => {
                          persistViewModeRef.current = !loadViewId;
                          setViewMode(id as ViewMode);
                        }}
                        isIconOnly
                        data-test-subj="entityCentricLabEntitiesViewModeToggle"
                      />
                    </EuiFlexItem>
                    {showDensityPicker &&
                    (effectiveViewMode === 'list' || effectiveViewMode === 'grid') ? (
                      <EuiFlexItem grow={false}>
                        <ListDisplayOptionsPopover
                          density={effectiveListDensity}
                          onChange={setListDensity}
                        />
                      </EuiFlexItem>
                    ) : null}
                  </EuiFlexGroup>
                  <EuiHorizontalRule margin="s" />
                  {isBannerScenario && !bannerDismissed ? (
                    <>
                      <InfrastructureExperienceBanner
                        scenarioVariation={scenarioVariation}
                        canRevert={canRevertToClassicUx}
                        personalSwitch={isPersonalSwitch}
                        onTakeTour={startScenarioTour}
                        onRevert={openRevertSettings}
                        onDismiss={dismissScenarioBanner}
                      />
                      <EuiSpacer size="s" />
                    </>
                  ) : null}
                  <EntityErrorBoundary section="Entity view">
                    {effectiveViewMode === 'grid' ? (
                      <GroupedGridView
                        entities={filteredEntities}
                        onSelectEntity={openEntity}
                        selectedEntityName={selectedEntityName}
                        groupCloudByProvider={false}
                        enablePaletteColoring={isElasticOn}
                        refreshTick={refreshTick}
                        density={effectiveListDensity}
                        onHexTileFilterFor={handleHexTileFilterFor}
                        onHexTileRelatedFilter={
                          enableK8sAddToFilterActions ? handleHexTileRelatedFilter : undefined
                        }
                        k8sRelatedInventory={
                          enableK8sAddToFilterActions ? k8sRelatedInventory : undefined
                        }
                      />
                    ) : effectiveViewMode === 'geomap' ? (
                      <GeomapView
                        entities={filteredEntities}
                        onSelectEntity={openEntity}
                        onSelectRegion={handleSelectRegion}
                      />
                    ) : (
                      <EntitiesListView
                        entities={filteredEntities}
                        onSelectEntity={openEntity}
                        onSelectEntityAlerts={openEntityOnAlertsTab}
                        groupCloudByProvider={false}
                        density={effectiveListDensity}
                        onK8sCellFilter={
                          enableK8sAddToFilterActions ? handleK8sInventoryCellFilter : undefined
                        }
                      />
                    )}
                  </EntityErrorBoundary>
                </>
              )}
            </EuiFlexItem>
          </EuiFlexGroup>
        </StreamsAppPageTemplate.Body>
      </div>
      {selectedEntityName || inventoryDashboardPreview ? (
        <EntityErrorBoundary section="Entity detail">
          <EntityFlyoutServicesProvider services={flyoutServices}>
            {selectedEntityName ? (
              <>
                <EntityFlyout
                  key={flyoutPresentation}
                  session="start"
                  size={flyoutSize}
                  flyoutType={flyoutPresentation}
                  entityName={selectedEntityName}
                  entityType={selectedEntityType}
                  entityHealth={selectedEntityHealth}
                  headerBadgeLabels={inventoryHeaderBadges(
                    selectedEntity?.category,
                    selectedEntity
                      ? getCategoryDescriptor(selectedEntity.category)?.label
                      : undefined,
                    selectedEntityType,
                    awsReinventOn
                  )}
                  region={selectedEntityRegion}
                  environment={selectedEntityEnvironment}
                  onClose={closeEntity}
                  onSelectEntity={openChildEntity}
                  onNavigateEntity={openEntity}
                  onManageEntityType={
                    isInfraShortTerm || isPhase1
                      ? undefined
                      : () => manageEntityType(selectedEntity)
                  }
                  minimalTabs={isInfraShortTerm}
                  onExpand={
                    detailVariation === 'flyoutExpandable' ? handleExpandToFullPage : undefined
                  }
                  hideHealthBadge={isPhase1}
                  alertsBadge={isPhase1 ? computeAlertsBadge(selectedEntity) : undefined}
                  alertsActiveCount={
                    isPhase1 ? inventoryAlertsActiveOverride(selectedEntity) : undefined
                  }
                  alertsInMaintenance={entityInMaintenanceCount(selectedEntity)}
                  podPhaseBadge={podPhaseBadgeForEntity(selectedEntity)}
                  timeRange={flyoutTimeRange}
                  hideAiSummary={isPhase1}
                  hideOwnership={isPhase1}
                  hideEvents={isPhase1}
                  hiddenTabIds={hiddenTabIds}
                  dashboardStyle={dashboardStyleVariation}
                  showDashboardThumbnails={showDashboardThumbnails}
                  tabIntent={flyoutTabIntent}
                  onTabChange={handleParentFlyoutTabChange}
                  onTimeRangeChange={handleFlyoutTimeRangeChange}
                  onAddToFilter={
                    enableK8sAddToFilterActions && selectedEntity?.category === 'kubernetes'
                      ? () => handleAddToK8sFilter(selectedEntity)
                      : undefined
                  }
                  hostedApmServiceNames={selectedHostedApmServiceNames}
                />
                {childEntityName ? (
                  <EntityFlyout
                    session="inherit"
                    size="fill"
                    flyoutType={flyoutPresentation}
                    entityName={childEntityName}
                    entityType={childEntityType}
                    entityHealth={childEntityHealth}
                    headerBadgeLabels={inventoryHeaderBadges(
                      childEntity?.category,
                      childEntity ? getCategoryDescriptor(childEntity.category)?.label : undefined,
                      childEntityType,
                      awsReinventOn
                    )}
                    region={childEntityRegion}
                    environment={childEntityEnvironment}
                    hostedApmServiceNames={childHostedApmServiceNames}
                    onClose={closeChildEntity}
                    onSelectEntity={openChildEntity}
                    onNavigateEntity={openChildEntity}
                    onManageEntityType={
                      isInfraShortTerm || isPhase1 ? undefined : () => manageEntityType(childEntity)
                    }
                    minimalTabs={isInfraShortTerm}
                    hideHealthBadge={isPhase1}
                    alertsBadge={isPhase1 ? computeAlertsBadge(childEntity) : undefined}
                    alertsActiveCount={
                      isPhase1 ? inventoryAlertsActiveOverride(childEntity) : undefined
                    }
                    alertsInMaintenance={entityInMaintenanceCount(childEntity)}
                    podPhaseBadge={podPhaseBadgeForEntity(childEntity)}
                    timeRange={flyoutTimeRange}
                    onTimeRangeChange={handleFlyoutTimeRangeChange}
                    hideAiSummary={isPhase1}
                    hideOwnership={isPhase1}
                    hideEvents={isPhase1}
                    hiddenTabIds={hiddenTabIds}
                    dashboardStyle={dashboardStyleVariation}
                    showDashboardThumbnails={showDashboardThumbnails}
                    tabIntent={childFlyoutTabIntent}
                    onTabChange={handleChildFlyoutTabChange}
                  />
                ) : null}
              </>
            ) : null}
            {inventoryDashboardPreview ? (
              <InventoryDashboardPreviewFlyout
                preview={inventoryDashboardPreview.preview}
                entityName={inventoryDashboardPreview.entityName}
                entityType={inventoryDashboardPreview.entityType}
                onBack={restoreInventoryFlyoutsFromDashboardPreview}
                onClose={dismissInventoryDashboardPreview}
              />
            ) : null}
            {selectedEntityName && alertDetailRequest && renderAlertDetailFlyout ? (
              <EntityLabAlertDetailFlyoutHost
                request={alertDetailRequest}
                onClose={closeAlertDetail}
                renderAlertDetailFlyout={renderAlertDetailFlyout}
              />
            ) : null}
            {selectedEntityName && alertDetailRequest && !renderAlertDetailFlyout ? (
              <EntityLabAlertDetailMockFlyout
                alertRow={alertDetailRequest.alertRow}
                entityName={alertDetailRequest.entityName}
                onClose={closeAlertDetail}
              />
            ) : null}
            {selectedEntityName && ruleDetailRequest ? (
              <EntityLabRuleSummaryFlyout
                key={ruleDetailRequest.ruleId}
                request={ruleDetailRequest}
                onClose={closeRuleDetail}
              />
            ) : null}
          </EntityFlyoutServicesProvider>
        </EntityErrorBoundary>
      ) : null}
      {showAddDataOverlay ? <AddDataOverlay onClose={() => setShowAddDataOverlay(false)} /> : null}
      {turnOffNewExperienceModal}
      {isElasticOn ? <VariationSwitcher /> : null}
    </>
  );
};

/**
 * Public wrapper that places the {@link VariationProvider} above the
 * view so `useVariation` hooks inside can read URL-backed variation
 * state. The provider must be above the inner component because React
 * context requires providers to be ancestors of consumers.
 */
export const AllEntitiesView = (props: AllEntitiesViewProps) => (
  <VariationProvider>
    <AllEntitiesViewInner {...props} />
  </VariationProvider>
);
