/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Full-page entity detail view — the `v_detail=fullPage` alternative to the
 * flyout. Renders the same tab content (Overview, Metrics, Logs, …) in a
 * full-width page layout with a header, health badge, and back navigation.
 *
 * Child entity clicks (from the Relationships tab) open a flyout on top of
 * this page, mirroring the APM service detail pattern.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useHistory } from 'react-router-dom';
import {
  EuiBadge,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyoutResizable,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiHorizontalRule,
  EuiPanel,
  EuiSpacer,
  EuiSuperDatePicker,
  EuiText,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { css } from '@emotion/react';
import {
  EntityFlyout,
  pushFlyoutChromeCss,
  EntityFlyoutServicesProvider,
  useEntityFlyoutServices,
  buildFakeEntityOverview,
  buildFakeEntityTabsData,
  isEntityTypeEnabled,
  entityShowsHostRuntimeFlyoutTabs,
  entityShowsKubernetesPodEventsTab,
  resolveEntityTypeIdForName,
  resolveHostedApmServiceNames,
  useFlyoutTemplateOverride,
  useEntityDisplayName,
  OverviewTab,
  MetricsTab,
  LogsTab,
  AlertsTab,
  RelationshipsTab,
  TracesTab,
  ProfilingTab,
  DashboardsTab,
  DashboardsListTab,
  SlosTab,
  ServicesTab,
  ProcessesTab,
  KubernetesEventsTab,
  labThing,
  FlyoutTimeRangeProvider,
  alertRowToStableRuleUuid,
  entityTypeToKind,
  inferEntityKind,
  type EntitySelectionContext,
  type OnSelectEntity,
  type DashboardPreviewRequest,
  type FlyoutCustomLink,
  type LinkedDashboardOverride,
} from '@kbn/entity-centric-lab-flyout';
import { StreamsFlyoutChartPanel } from './flyout_chart_panel';

import type { AppHeaderBadge, AppHeaderMenu, AppHeaderTab } from '@kbn/app-header';
import { StreamsAppHeader, StreamsAppPageTemplate } from '../../streams_app_page_template';
import { useStreamsAppParams } from '../../../hooks/use_streams_app_params';
import { useStreamsAppRouter } from '../../../hooks/use_streams_app_router';
import { useKibana } from '../../../hooks/use_kibana';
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
import { DEFAULT_LIST_DENSITY, isListDensity } from './list_density';
import { LIST_DENSITY_STORAGE_KEY } from './storage_keys';
import { useTimeRange } from '../../../hooks/use_time_range';
import { useTimeRangeUpdate } from '../../../hooks/use_time_range_update';
import { FAKE_ENTITY_TYPES } from '../fake_entity_types';
import { K8sDetailDashboard } from './k8s_detail_dashboard';
import { podPhaseBadgeForEntity } from './bucket_metrics';
import {
  buildK8sFlyoutRelatedResources,
  enrichK8sFlyoutOverviewDetails,
} from './flyout_k8s_related_resources';
import { buildFakeEntities, getCategoryDescriptor } from './fake_entities';
import { inventoryHeaderBadges } from './cloud_providers';
import { entityTypeLogo } from './entity_type_logo';
import { entityAlertBadgePresentation, entityInMaintenanceCount } from './entity_alert_badge';
import { VariationProvider, useVariation } from './variation_context';
import { VariationSwitcher } from './variation_switcher';
import type { DataVariation } from './variation_registry';
import {
  getInventoryPushShellCss,
  inventoryPushBodyCss,
  useInventoryPushInsetPx,
} from './inventory_push_inset';

// ---------------------------------------------------------------------------
// Health badge colours (mirrors flyout)
// ---------------------------------------------------------------------------

const HEALTH_BADGE_COLOR: Record<string, string> = {
  Healthy: 'success',
  'At risk': 'warning',
  Unhealthy: 'danger',
  Degraded: 'danger',
};

const HEALTH_TAG_LABELS: ReadonlySet<string> = new Set([
  'Healthy',
  'At risk',
  'Degraded',
  'Unhealthy',
]);

// ---------------------------------------------------------------------------
// Tab definitions (same set as the flyout)
// ---------------------------------------------------------------------------

type BuiltInTabId =
  | 'overview'
  | 'metrics'
  | 'logs'
  | 'traces'
  | 'alerts'
  | 'slos'
  | 'services'
  | 'processes'
  | 'kubernetesEvents'
  | 'relationships'
  | 'dashboards'
  | 'custom'
  | 'profiling';

type TabId = BuiltInTabId | string;

const BUILT_IN_TAB_IDS: readonly BuiltInTabId[] = [
  'overview',
  'dashboards',
  'alerts',
  'slos',
  'logs',
  'traces',
  'services',
  'kubernetesEvents',
  'processes',
  'relationships',
  'metrics',
  'custom',
  'profiling',
];

const isBuiltInTabId = (id: string): id is BuiltInTabId =>
  (BUILT_IN_TAB_IDS as readonly string[]).includes(id);

const FULL_TAB_IDS: readonly string[] = [...BUILT_IN_TAB_IDS];

/** Matches the flyout: show up to 4 badges inline, collapse the rest into "+N". */
const APP_HEADER_BADGE_COLORS = new Set([
  'hollow',
  'default',
  'primary',
  'success',
  'warning',
  'danger',
  'accent',
]);

const toAppHeaderBadgeColor = (color: string): AppHeaderBadge['color'] =>
  APP_HEADER_BADGE_COLORS.has(color) ? (color as AppHeaderBadge['color']) : 'default';
const PREFERRED_TAB_KEY = 'entityCentricLab_activeTab';

// ---------------------------------------------------------------------------
// Tab content (reuses flyout tab components)
// ---------------------------------------------------------------------------

const PageTabContent = ({
  activeTab,
  activeTabLabel,
  entityName,
  entityType,
  overview,
  tabsData,
  customLinks,
  linkedDashboards,
  onSelectEntity,
  hideAiSummary = false,
  hideOwnership = false,
  hideEvents = false,
  dashboardStyle = 'embedded',
  showDashboardThumbnails = false,
  onPreviewDashboard,
  hostedApmServiceNames,
}: {
  readonly activeTab: TabId;
  readonly activeTabLabel: string;
  readonly entityName: string;
  readonly entityType?: string;
  readonly overview: ReturnType<typeof buildFakeEntityOverview>;
  readonly tabsData: ReturnType<typeof buildFakeEntityTabsData>;
  readonly customLinks?: readonly FlyoutCustomLink[];
  readonly linkedDashboards?: readonly LinkedDashboardOverride[];
  readonly onSelectEntity?: OnSelectEntity;
  readonly hideAiSummary?: boolean;
  readonly hideOwnership?: boolean;
  readonly hideEvents?: boolean;
  readonly dashboardStyle?: 'embedded' | 'list' | 'listWithPreview';
  readonly showDashboardThumbnails?: boolean;
  readonly onPreviewDashboard?: (request: DashboardPreviewRequest) => void;
  readonly hostedApmServiceNames?: readonly string[];
}) => {
  const {
    resourceCopy = false,
    renderTabDashboard: renderDash,
    renderAlertsTab,
  } = useEntityFlyoutServices();

  const placeholder = (
    <EuiEmptyPrompt
      iconType="document"
      title={<h2>{activeTabLabel}</h2>}
      body={
        <EuiText size="s" color="subdued">
          <p>
            {i18n.translate('xpack.streams.entityCentricLab.detailPage.customTabPlaceholder', {
              defaultMessage:
                'This tab was added from "Manage {thing} types". Configure its content for {entityName} to surface domain-specific data here.',
              values: { entityName, thing: labThing(resourceCopy) },
            })}
          </p>
        </EuiText>
      }
    />
  );

  switch (activeTab) {
    case 'overview':
      return (
        <OverviewTab
          overview={overview}
          entityName={entityName}
          onSelectEntity={onSelectEntity}
          metrics={tabsData.metrics}
          hideAiSummary={hideAiSummary}
          hideOwnership={hideOwnership}
          hideEvents={hideEvents}
        />
      );
    case 'metrics':
      return <MetricsTab metrics={tabsData.metrics} hideEvents={hideEvents} />;
    case 'logs':
      return <LogsTab entityName={entityName} logs={tabsData.logs} />;
    case 'traces':
      return tabsData.traces ? <TracesTab traces={tabsData.traces} /> : placeholder;
    case 'alerts':
      return renderAlertsTab ? (
        renderAlertsTab({ alerts: tabsData.alerts, entityName })
      ) : (
        <AlertsTab alerts={tabsData.alerts} entityName={entityName} />
      );
    case 'slos':
      return <SlosTab slos={tabsData.slos} />;
    case 'services':
      return <ServicesTab entityName={entityName} hostedApmServiceNames={hostedApmServiceNames} />;
    case 'processes':
      return <ProcessesTab entityName={entityName} />;
    case 'kubernetesEvents':
      return <KubernetesEventsTab podName={entityName} />;
    case 'relationships':
      return (
        <RelationshipsTab relationships={tabsData.relationships} onSelectEntity={onSelectEntity} />
      );
    case 'dashboards':
      return dashboardStyle === 'list' || dashboardStyle === 'listWithPreview' ? (
        <DashboardsListTab
          entityName={entityName}
          entityType={entityType}
          onPreviewDashboard={onPreviewDashboard}
          showThumbnails={showDashboardThumbnails}
        />
      ) : (
        <DashboardsTab
          entityName={entityName}
          entityType={entityType}
          renderDashboard={renderDash}
          linkedDashboards={linkedDashboards}
        />
      );
    case 'profiling':
      return <ProfilingTab />;
    default:
      return placeholder;
  }
};

/**
 * Compute the Phase 1 alerts badge from an entity's `alerts` field.
 */
const computeChildAlertsBadge = (
  entity: { alerts?: { total: number; active: number; inMaintenance?: number } } | undefined
):
  | { label: string; color: string; tooltip?: string; showMaintenanceIcon?: boolean }
  | undefined => {
  if (!entity) return undefined;
  const presentation = entityAlertBadgePresentation(entity);
  const maintenance =
    presentation.inMaintenance > 0
      ? { tooltip: presentation.tooltip, showMaintenanceIcon: true as const }
      : {};
  if (!entity.alerts) return { label: 'N/A', color: 'hollow' };
  const { active } = entity.alerts;
  if (active > 0) {
    return {
      label: `${active} active alert${active > 1 ? 's' : ''}`,
      color: 'danger',
      ...maintenance,
    };
  }
  return { label: '0 active alerts', color: 'success' };
};

const inventoryAlertsActiveOverride = (
  entity: { alerts?: { active: number } } | undefined
): number | null | undefined => {
  if (!entity) {
    return undefined;
  }
  if (entity.alerts === undefined) {
    return null;
  }
  return entity.alerts.active;
};

// ---------------------------------------------------------------------------
// Main page component
// ---------------------------------------------------------------------------

const EntityDetailPageInner = () => {
  const {
    path: { entityName: rawEntityName },
  } = useStreamsAppParams('/entities/detail/{entityName}');
  const entityName = decodeURIComponent(rawEntityName);
  const router = useStreamsAppRouter();
  const {
    core: { notifications },
    dependencies: {
      start: { agentBuilder, charts, observability },
    },
  } = useKibana();

  const history = useHistory();
  const detailVariation = useVariation('detail');
  const flyoutPresentation = useVariation('flyoutPresentation') as 'overlay' | 'push';
  const { euiTheme } = useEuiTheme();
  const pushChrome = flyoutPresentation === 'push' ? pushFlyoutChromeCss(euiTheme) : undefined;
  const dataVariation = useVariation('data') as DataVariation;
  const phaseVariation = useVariation('phase');
  const dashboardStyleVariation = useVariation('dashboardStyle') as
    | 'embedded'
    | 'list'
    | 'listWithPreview';
  const showDashboardThumbnails = useVariation('dashboardThumbnails') === 'show';
  const isPhase1 = phaseVariation === 'phase1';
  const awsReinventOn = useVariation('awsReinvent') === 'on';
  const showDensityPicker = useVariation('densityPicker') === 'on';
  const flyoutTabSize = useVariation('tableFontSize') === 'medium' ? 'm' : 's';

  const listDensity = useMemo(() => {
    if (!showDensityPicker) return DEFAULT_LIST_DENSITY;
    if (typeof window === 'undefined') return DEFAULT_LIST_DENSITY;
    try {
      const raw = window.localStorage.getItem(LIST_DENSITY_STORAGE_KEY);
      return isListDensity(raw) ? raw : DEFAULT_LIST_DENSITY;
    } catch {
      return DEFAULT_LIST_DENSITY;
    }
  }, [showDensityPicker]);

  const [dashboardPreview, setDashboardPreview] = useState<DashboardPreviewRequest | null>(null);
  const [alertDetailRequest, setAlertDetailRequest] =
    useState<EntityLabAlertDetailFlyoutRequest | null>(null);
  const [ruleDetailRequest, setRuleDetailRequest] =
    useState<EntityLabRuleDetailFlyoutRequest | null>(null);
  // Track whether we arrived via in-app navigation (expandable flyout) so
  // we can use history.goBack() to restore the flyout on "Back".
  // history.action === 'PUSH' means the user navigated here from another
  // in-app page; 'POP' means a direct URL load, refresh, or browser
  // back/forward — in those cases goBack() is unreliable.
  const cameFromApp = useRef(history.action === 'PUSH');
  const dataset = useMemo(() => buildFakeEntities(dataVariation), [dataVariation]);

  const entityByName = useMemo(() => {
    const map = new Map<string, (typeof dataset.entities)[number]>();
    for (const entity of dataset.entities) {
      map.set(entity.name, entity);
    }
    return map;
  }, [dataset]);

  const k8sRelatedInventory = useMemo(
    () => dataset.entities.filter((candidate) => candidate.category === 'kubernetes'),
    [dataset]
  );

  const entity = entityByName.get(entityName);
  const entityType = entity?.type;
  const entityHealth = entity?.health;
  const entityRegion = entity?.tags.region;
  const entityEnvironment = entity?.tags.environment;

  const kind = useMemo(
    () => entityTypeToKind(entityType) ?? inferEntityKind(entityName),
    [entityType, entityName]
  );

  const hostedApmServiceNames = useMemo(
    () => resolveHostedApmServiceNames(kind, entity?.attributes),
    [kind, entity?.attributes]
  );

  // Fake data builders
  const overview = useMemo(
    () =>
      buildFakeEntityOverview(
        entityName,
        entityType,
        entityHealth,
        entityRegion,
        entityEnvironment
      ),
    [entityName, entityType, entityHealth, entityRegion, entityEnvironment]
  );
  const alertsActiveOverride = inventoryAlertsActiveOverride(entity);
  const tabsData = useMemo(
    () =>
      buildFakeEntityTabsData(
        entityName,
        entityType,
        entityHealth,
        alertsActiveOverride,
        entity ? entityInMaintenanceCount(entity) : undefined,
        podPhaseBadgeForEntity(entity)?.label
      ),
    [entityName, entityType, entityHealth, alertsActiveOverride, entity]
  );

  const displayName = useEntityDisplayName(entityName, entityType);

  // Badge order — Phase 1: category → type → alerts → rest (matches flyout).
  // Non-Phase-1: lead with the health indicator badge.
  const headerBadgeLabels = inventoryHeaderBadges(
    entity?.category,
    entity ? getCategoryDescriptor(entity.category)?.label : undefined,
    entityType,
    awsReinventOn
  );
  const orderedTags = useMemo(() => {
    const sourceTags = headerBadgeLabels
      ? [
          { label: headerBadgeLabels.category, color: 'hollow' },
          { label: headerBadgeLabels.type, color: 'hollow' },
          ...overview.tags.filter((tag) => HEALTH_TAG_LABELS.has(tag.label)),
          ...overview.tags.filter((tag) => !HEALTH_TAG_LABELS.has(tag.label)).slice(2),
        ]
      : overview.tags;
    if (isPhase1) {
      const withoutHealth = sourceTags.filter((tag) => !HEALTH_TAG_LABELS.has(tag.label));
      const primary = withoutHealth.slice(0, 2);
      const rest = withoutHealth.slice(2);
      if (entity?.alerts) {
        const { active } = entity.alerts;
        const presentation = entityAlertBadgePresentation(entity);
        const maintenance =
          presentation.inMaintenance > 0
            ? { tooltip: presentation.tooltip, showMaintenanceIcon: true }
            : {};
        const alertTag =
          active > 0
            ? {
                label: `${active} active alert${active > 1 ? 's' : ''}`,
                color: 'danger',
                ...maintenance,
              }
            : { label: '0 active alerts', color: 'success' };
        return [...primary, alertTag, ...rest];
      }
      return [...primary, { label: 'N/A', color: 'hollow' }, ...rest];
    }
    const healthIndex = sourceTags.findIndex((tag) => HEALTH_TAG_LABELS.has(tag.label));
    if (healthIndex <= 0) return sourceTags;
    const rest = sourceTags.filter((_, index) => index !== healthIndex);
    return [sourceTags[healthIndex], ...rest];
  }, [overview.tags, isPhase1, entity, headerBadgeLabels]);

  const podPhaseBadge = useMemo(() => podPhaseBadgeForEntity(entity), [entity]);

  const headerBadges = useMemo<AppHeaderBadge[]>(() => {
    const badges = orderedTags.map((tag) => ({
      label: tag.label,
      color: toAppHeaderBadgeColor(tag.color),
      ...('tooltip' in tag && tag.tooltip ? { tooltip: tag.tooltip } : {}),
    }));
    if (podPhaseBadge) {
      badges.push({
        label: podPhaseBadge.label,
        color: toAppHeaderBadgeColor(podPhaseBadge.color),
        'data-test-subj': 'entityDetailPagePodPhaseBadge',
      });
    }
    return badges;
  }, [orderedTags, podPhaseBadge]);

  // Tab template override (wizard customisations)
  const entityTypeId = useMemo(
    () => resolveEntityTypeIdForName(entityName, entityType),
    [entityName, entityType]
  );
  const templateOverride = useFlyoutTemplateOverride(entityTypeId);

  // Tab list
  const tabs = useMemo<Array<{ id: TabId; label: string; appendBadge?: number }>>(() => {
    const isAllowedTabId = (id: string): boolean => FULL_TAB_IDS.includes(id);
    // Default tab order must match the flyout (entity_flyout.tsx) so that
    // expanding / collapsing never shuffles the tab bar.
    const defaultTabs: Array<{ id: TabId; label: string; appendBadge?: number }> = [
      {
        id: 'overview',
        label: i18n.translate('xpack.streams.entityCentricLab.detailPage.tabs.overview', {
          defaultMessage: 'Overview',
        }),
      },
      {
        id: 'dashboards',
        label: i18n.translate('xpack.streams.entityCentricLab.detailPage.tabs.dashboards', {
          defaultMessage: 'Dashboards',
        }),
      },
      {
        id: 'alerts',
        label: i18n.translate('xpack.streams.entityCentricLab.detailPage.tabs.alerts', {
          defaultMessage: 'Alerts',
        }),
        appendBadge: (() => {
          const count = entity?.alerts?.active;
          return count && count > 0 ? count : undefined;
        })(),
      },
      {
        id: 'slos',
        label: i18n.translate('xpack.streams.entityCentricLab.detailPage.tabs.slos', {
          defaultMessage: 'SLOs',
        }),
        appendBadge: (() => {
          const breaching = tabsData.slos.slos.filter((s) => s.status === 'Breaching').length;
          return breaching > 0 ? breaching : undefined;
        })(),
      },
      {
        id: 'logs',
        label: i18n.translate('xpack.streams.entityCentricLab.detailPage.tabs.logs', {
          defaultMessage: 'Logs',
        }),
      },
      ...(tabsData.traces
        ? [
            {
              id: 'traces' as TabId,
              label: i18n.translate('xpack.streams.entityCentricLab.detailPage.tabs.traces', {
                defaultMessage: 'Traces',
              }),
            },
          ]
        : []),
      ...(entityShowsHostRuntimeFlyoutTabs(kind, entityTypeId)
        ? [
            {
              id: 'services' as TabId,
              label: i18n.translate('xpack.streams.entityCentricLab.detailPage.tabs.services', {
                defaultMessage: 'APM services',
              }),
            },
            ...(entityShowsKubernetesPodEventsTab(kind, entityTypeId)
              ? [
                  {
                    id: 'kubernetesEvents' as TabId,
                    label: i18n.translate(
                      'xpack.streams.entityCentricLab.detailPage.tabs.kubernetesEvents',
                      {
                        defaultMessage: 'Events',
                      }
                    ),
                  },
                ]
              : []),
            {
              id: 'processes' as TabId,
              label: i18n.translate('xpack.streams.entityCentricLab.detailPage.tabs.processes', {
                defaultMessage: 'Processes',
              }),
            },
          ]
        : []),
      {
        id: 'relationships',
        label: i18n.translate('xpack.streams.entityCentricLab.detailPage.tabs.relationships', {
          defaultMessage: 'Relationships',
        }),
      },
      {
        id: 'custom',
        label: i18n.translate('xpack.streams.entityCentricLab.detailPage.tabs.custom', {
          defaultMessage: 'Custom',
        }),
      },
      {
        id: 'profiling',
        label: i18n.translate('xpack.streams.entityCentricLab.detailPage.tabs.profiling', {
          defaultMessage: 'Profiling',
        }),
      },
    ].filter((tab) => isAllowedTabId(tab.id));

    if (!templateOverride) return defaultTabs;

    const overrideTabs = templateOverride.flyoutTabs
      .filter((tab) => tab.enabled && isAllowedTabId(tab.id))
      .map((tab) => {
        const builtIn = isBuiltInTabId(tab.id)
          ? defaultTabs.find((candidate) => candidate.id === tab.id)
          : undefined;
        return {
          id: tab.id,
          label: tab.label,
          appendBadge: builtIn?.appendBadge,
        };
      });

    if (!overrideTabs.some((tab) => tab.id === 'relationships')) {
      const relationshipsTab = defaultTabs.find((tab) => tab.id === 'relationships');
      if (relationshipsTab) return [...overrideTabs, relationshipsTab];
    }

    return overrideTabs;
  }, [
    templateOverride,
    tabsData.traces,
    tabsData.slos,
    entity?.alerts?.active,
    kind,
    entityTypeId,
  ]);

  // Phase-1 exclusion: drop Custom and Relationships tabs.
  const visibleTabs = useMemo(
    () =>
      isPhase1
        ? tabs.filter(
            (tab) => tab.id !== 'custom' && tab.id !== 'relationships' && tab.id !== 'profiling'
          )
        : tabs,
    [tabs, isPhase1]
  );

  const rememberTab = useCallback((tab: TabId) => {
    try {
      sessionStorage.setItem(PREFERRED_TAB_KEY, tab);
    } catch {
      // sessionStorage unavailable
    }
  }, []);

  const [activeTab, setActiveTab] = useState<TabId>(() => {
    try {
      const fromUrl = new URLSearchParams(history.location.search).get('tab');
      if (fromUrl) return fromUrl as TabId;
      const stored = sessionStorage.getItem(PREFERRED_TAB_KEY);
      if (stored) return stored as TabId;
    } catch {
      // sessionStorage unavailable
    }
    return 'overview';
  });

  const syncDetailTabParam = useCallback(
    (tab: string) => {
      const params = new URLSearchParams(history.location.search);
      if (params.get('tab') === tab) return;
      params.set('tab', tab);
      history.replace({ ...history.location, search: params.toString() });
    },
    [history]
  );

  const selectDetailTab = useCallback(
    (tab: TabId) => {
      setActiveTab(tab);
      rememberTab(tab);
      syncDetailTabParam(tab);
    },
    [rememberTab, syncDetailTabParam]
  );

  const detailTabs = useMemo<AppHeaderTab[]>(
    () =>
      visibleTabs.map((tab) => ({
        id: tab.id,
        label: tab.label,
        isSelected: tab.id === activeTab,
        onClick: () => {
          selectDetailTab(tab.id);
          setDashboardPreview(null);
        },
        'data-test-subj': `entityDetailPageTab-${tab.id}`,
        ...(tab.appendBadge !== undefined
          ? { badge: { count: tab.appendBadge, color: 'accent' as const } }
          : {}),
      })),
    [activeTab, selectDetailTab, visibleTabs]
  );

  // Ensure a shared/opened detail URL always carries `tab` once we know it.
  useEffect(() => {
    syncDetailTabParam(activeTab);
  }, [activeTab, syncDetailTabParam]);

  // Fall back when active tab disappears (and remember the fallback).
  useEffect(() => {
    if (visibleTabs.length === 0) return;
    if (!visibleTabs.some((tab) => tab.id === activeTab)) {
      selectDetailTab(visibleTabs[0].id);
    }
  }, [visibleTabs, activeTab, selectDetailTab]);

  // Child entity flyout (opened from Relationships tab)
  const [childEntityName, setChildEntityName] = useState<string | null>(null);
  const [childEntityContext, setChildEntityContext] = useState<EntitySelectionContext | null>(null);

  const openChildEntity = useCallback(
    (name: string, context?: EntitySelectionContext) => {
      const matched = entityByName.get(name);
      const resolvedTypeId = resolveEntityTypeIdForName(name, matched?.type);
      if (!isEntityTypeEnabled(resolvedTypeId)) return;
      setChildEntityName(name);
      setChildEntityContext(context ?? null);
    },
    [entityByName]
  );

  const closeChildEntity = useCallback(() => {
    setChildEntityName(null);
    setChildEntityContext(null);
  }, []);

  const handleK8sFlyoutSelectRelatedEntity = useCallback(
    (sourceEntityName: string, targetEntityName: string, context?: EntitySelectionContext) => {
      const matched = entityByName.get(targetEntityName);
      const resolvedTypeId = resolveEntityTypeIdForName(targetEntityName, matched?.type);
      if (!isEntityTypeEnabled(resolvedTypeId)) return;
      if (childEntityName && sourceEntityName === childEntityName) {
        closeChildEntity();
        const params = new URLSearchParams(history.location.search);
        history.push({
          pathname: `/entities/detail/${encodeURIComponent(targetEntityName)}`,
          search: params.toString() ? `?${params.toString()}` : '',
        });
        return;
      }
      openChildEntity(targetEntityName, context);
    },
    [childEntityName, closeChildEntity, entityByName, history, openChildEntity]
  );

  const childEntity = childEntityName ? entityByName.get(childEntityName) : undefined;
  const childEntityType = childEntityContext?.entityType ?? childEntity?.type;
  const childEntityHealth = childEntityContext?.health ?? childEntity?.health;
  const childEntityRegion = childEntityContext?.region ?? childEntity?.tags.region;
  const childEntityEnvironment = childEntity?.tags.environment;

  const childHostedApmServiceNames = useMemo(() => {
    if (!childEntity) return undefined;
    const childKind =
      entityTypeToKind(childEntityType) ?? inferEntityKind(childEntityName ?? childEntity.name);
    return resolveHostedApmServiceNames(childKind, childEntity.attributes);
  }, [childEntity, childEntityType, childEntityName]);

  const detailPushRequested = flyoutPresentation === 'push' && Boolean(dashboardPreview);
  const detailPushInsetPx = useInventoryPushInsetPx(detailPushRequested);
  const detailPushActive = detailPushRequested && detailPushInsetPx > 0;
  const detailPushShellCss = getInventoryPushShellCss(detailPushActive, detailPushInsetPx);

  const { rangeFrom, rangeTo } = useTimeRange();
  const { updateTimeRange } = useTimeRangeUpdate();
  const handleTimeChange = useCallback(
    ({ start, end }: { start: string; end: string }) => {
      updateTimeRange({ from: start, to: end });
    },
    [updateTimeRange]
  );
  const detailCommonlyUsedRanges = useMemo(
    () => [
      { start: 'now/d', end: 'now/d', label: 'Today' },
      { start: 'now-1m', end: 'now', label: 'Last 1 minute' },
      { start: 'now-15m', end: 'now', label: 'Last 15 minutes' },
      { start: 'now-30m', end: 'now', label: 'Last 30 minutes' },
      { start: 'now-1h', end: 'now', label: 'Last 1 hour' },
      { start: 'now-24h', end: 'now', label: 'Last 24 hours' },
      { start: 'now-3d', end: 'now', label: 'Last 3 days' },
    ],
    []
  );

  // Dashboards tab: embed a specific dashboard by its saved-object title.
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
      name: string
    ) => (
      <K8sDetailDashboard
        config={{
          dashboardTitle: dashboard.savedObjectTitle,
          scopeField: dashboard.scopeField,
          hiddenPanelIds: dashboard.hiddenPanelIds ?? new Set(),
        }}
        resourceName={name}
        rangeFrom={rangeFrom}
        rangeTo={rangeTo}
        directSavedObjectId={dashboard.savedObjectId}
      />
    ),
    [rangeFrom, rangeTo]
  );

  // Flyout services for child flyout + tab components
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
      resourceCopy: true,
      density: listDensity,
      tabSize: flyoutTabSize,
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
      enrichK8sFlyoutOverviewDetails: (name: string, rows) => {
        const matched = entityByName.get(name);
        return enrichK8sFlyoutOverviewDetails(matched, rows);
      },
      getK8sFlyoutRelatedResources: (name: string) => {
        const matched = entityByName.get(name);
        if (!matched || matched.category !== 'kubernetes') {
          return [];
        }
        return buildK8sFlyoutRelatedResources(matched, k8sRelatedInventory);
      },
      getK8sInventoryEntity: (name: string) => {
        const matched = entityByName.get(name);
        if (!matched) {
          return undefined;
        }
        return {
          name: matched.name,
          subType: matched.subType,
          attributes: matched.attributes,
          alerts: matched.alerts,
        };
      },
      onK8sFlyoutSelectRelatedEntity: handleK8sFlyoutSelectRelatedEntity,
    }),
    [
      agentBuilder,
      notifications,
      charts,
      renderTabDashboard,
      listDensity,
      flyoutTabSize,
      renderAlertDetailFlyout,
      onOpenAlertDetail,
      onOpenRuleDetail,
      entityByName,
      k8sRelatedInventory,
      handleK8sFlyoutSelectRelatedEntity,
    ]
  );

  // Navigate back to inventory, restoring the flyout for the current entity.
  // When we arrived from an expandable flyout (in-app navigation), use
  // history.goBack() so the list view URL — including the `flyoutEntity`
  // query param — is restored and the flyout re-opens automatically.
  // Otherwise navigate to the category page with `?entity=` so the flyout
  // opens on arrival rather than just closing.
  const handleBack = useCallback(() => {
    rememberTab(activeTab);
    if (detailVariation === 'flyoutExpandable' && cameFromApp.current) {
      history.goBack();
      return;
    }
    const basePath = entity?.category ? `/entities/${entity.category}` : '/entities';
    const params = new URLSearchParams(history.location.search);
    params.set('entity', entityName);
    params.set('tab', activeTab);
    history.push({ pathname: basePath, search: `?${params.toString()}` });
  }, [entity, entityName, detailVariation, history, activeTab, rememberTab]);

  const detailBack = useMemo(() => {
    const label = entity?.category
      ? (getCategoryDescriptor(entity.category)?.label ??
        i18n.translate('xpack.streams.entityCentricLab.entities.title', {
          defaultMessage: 'All entities',
        }))
      : i18n.translate('xpack.streams.entityCentricLab.entities.title', {
          defaultMessage: 'All entities',
        });
    const path = entity?.category
      ? router.link('/entities/{category}', { path: { category: entity.category } })
      : router.link('/entities', { path: {}, query: {} });
    const params = new URLSearchParams();
    params.set('entity', entityName);
    params.set('tab', activeTab);
    return {
      href: `${path}?${params.toString()}`,
      label,
      onClick: (event: React.MouseEvent) => {
        rememberTab(activeTab);
        if (detailVariation === 'flyoutExpandable' && cameFromApp.current) {
          event.preventDefault();
          history.goBack();
        }
      },
    };
  }, [activeTab, detailVariation, entity, entityName, history, rememberTab, router]);

  // "Add to filter" — stashes the entity's K8s context in sessionStorage
  // and navigates back to the inventory so the main page can apply filters.
  const isK8sEntity = entity?.category === 'kubernetes';
  const handleAddToFilter = useCallback(() => {
    if (!entity || entity.category !== 'kubernetes') return;
    try {
      sessionStorage.setItem(
        'entityCentricLab_addToFilter',
        JSON.stringify({
          cluster: entity.subType === 'Clusters' ? entity.name : (entity.attributes?.cluster ?? ''),
          namespace:
            entity.subType === 'Namespaces' ? entity.name : (entity.attributes?.namespace ?? ''),
          deployment:
            entity.subType === 'Deployments' ? entity.name : (entity.attributes?.deployment ?? ''),
          node: entity.subType === 'Nodes' ? entity.name : (entity.attributes?.node ?? ''),
        })
      );
    } catch {
      // ignore
    }
    router.push('/entities/{category}', {
      path: { category: 'kubernetes' },
      query: {},
    });
  }, [entity, router]);

  const handleActionClick = useCallback(
    (actionLabel: string) => {
      notifications.toasts.addSuccess({
        title: i18n.translate('xpack.streams.entityCentricLab.detailPage.actionToast', {
          defaultMessage: '{actionLabel} — coming soon',
          values: { actionLabel },
        }),
      });
    },
    [notifications]
  );

  // Manage entity type — moved before actionPanels to avoid TDZ.
  const handleManageEntityType = useCallback(() => {
    const managedType = FAKE_ENTITY_TYPES.find(
      (ft) => ft.name.toLowerCase() === entityType?.toLowerCase()
    );
    if (managedType) {
      router.push('/manage-entity-types', {
        path: {},
        query: { edit: managedType.id },
      });
    } else {
      router.push('/manage-entity-types', { path: {}, query: {} });
    }
  }, [entityType, router]);

  const handleAddToChat = useCallback(() => {
    if (!agentBuilder?.openChat) return;
    agentBuilder.openChat({
      attachments: [
        {
          type: 'observability-service',
          data: { serviceName: entityName },
        },
      ],
    });
  }, [agentBuilder, entityName]);

  const detailMenu = useMemo<AppHeaderMenu>(() => {
    const viewInApm = i18n.translate(
      'xpack.streams.entityCentricLab.detailPage.actions.viewInApm',
      {
        defaultMessage: 'View in APM',
      }
    );
    const viewMetrics = i18n.translate(
      'xpack.streams.entityCentricLab.detailPage.actions.viewMetrics',
      { defaultMessage: 'View metrics in Discover' }
    );
    const viewLogs = i18n.translate('xpack.streams.entityCentricLab.detailPage.actions.viewLogs', {
      defaultMessage: 'View logs in Discover',
    });
    const viewTraces = i18n.translate(
      'xpack.streams.entityCentricLab.detailPage.actions.viewTraces',
      { defaultMessage: 'View traces in Discover' }
    );
    const viewInIntegrations = i18n.translate(
      'xpack.streams.entityCentricLab.detailPage.actions.viewInIntegrations',
      { defaultMessage: 'View in Integrations' }
    );
    const addToFilter = i18n.translate(
      'xpack.streams.entityCentricLab.detailPage.actions.addToFilter',
      { defaultMessage: 'Add to filter' }
    );
    const addToCase = i18n.translate(
      'xpack.streams.entityCentricLab.detailPage.actions.addToCase',
      {
        defaultMessage: 'Add to case',
      }
    );
    const createAlertRule = i18n.translate(
      'xpack.streams.entityCentricLab.detailPage.actions.createAlertRule',
      { defaultMessage: 'Create alert rule' }
    );
    const createSlo = i18n.translate(
      'xpack.streams.entityCentricLab.detailPage.actions.createSlo',
      {
        defaultMessage: 'Create SLO',
      }
    );
    const takeActionItems: NonNullable<NonNullable<AppHeaderMenu['primaryActionItem']>['items']> = [
      {
        id: 'viewInApm',
        label: viewInApm,
        iconType: 'apmApp',
        run: () => handleActionClick(viewInApm),
      },
      {
        id: 'viewMetrics',
        label: viewMetrics,
        iconType: 'discoverApp',
        run: () => handleActionClick(viewMetrics),
      },
      {
        id: 'viewLogs',
        label: viewLogs,
        iconType: 'discoverApp',
        run: () => handleActionClick(viewLogs),
      },
      {
        id: 'viewTraces',
        label: viewTraces,
        iconType: 'discoverApp',
        run: () => handleActionClick(viewTraces),
      },
      {
        id: 'viewInIntegrations',
        label: viewInIntegrations,
        iconType: 'package',
        run: () => handleActionClick(viewInIntegrations),
      },
    ];
    if (isK8sEntity) {
      takeActionItems.push({
        id: 'addToFilter',
        label: addToFilter,
        iconType: 'filter',
        separator: 'above',
        run: () => handleAddToFilter(),
      });
    }
    takeActionItems.push(
      {
        id: 'addToCase',
        label: addToCase,
        iconType: 'casesApp',
        ...(isK8sEntity ? {} : { separator: 'above' as const }),
        run: () => handleActionClick(addToCase),
      },
      {
        id: 'createAlertRule',
        label: createAlertRule,
        iconType: 'bell',
        run: () => handleActionClick(createAlertRule),
      },
      {
        id: 'createSlo',
        label: createSlo,
        iconType: 'visGauge',
        run: () => handleActionClick(createSlo),
      }
    );
    const addToChatLabel = i18n.translate('xpack.streams.entityCentricLab.detailPage.addToChat', {
      defaultMessage: 'Add to chat',
    });
    return {
      ...(agentBuilder?.openChat
        ? {
            items: [
              {
                id: 'addToChat',
                label: addToChatLabel,
                iconType: 'addToChat' as const,
                run: () => handleAddToChat(),
                testId: 'entityDetailPageAddToChat',
              },
            ],
          }
        : {}),
      primaryActionItem: {
        id: 'takeAction',
        label: i18n.translate('xpack.streams.entityCentricLab.detailPage.takeAction', {
          defaultMessage: 'Take action',
        }),
        iconType: 'wrench',
        testId: 'entityDetailPageTakeAction',
        popoverTestId: 'entityDetailPageTakeActionMenu',
        items: takeActionItems,
      },
    };
  }, [agentBuilder?.openChat, handleActionClick, handleAddToChat, handleAddToFilter, isK8sEntity]);

  // Manage entity type
  // Unknown entity
  if (!entity) {
    return (
      <StreamsAppPageTemplate>
        <StreamsAppHeader title={entityName} back={detailBack} />
        <StreamsAppPageTemplate.Body>
          <EuiEmptyPrompt
            iconType="alert"
            title={
              <h2>
                {i18n.translate('xpack.streams.entityCentricLab.detailPage.unknownEntity.title', {
                  defaultMessage: 'Entity not found',
                })}
              </h2>
            }
            body={
              <EuiText size="s" color="subdued">
                <p>
                  {i18n.translate('xpack.streams.entityCentricLab.detailPage.unknownEntity.body', {
                    defaultMessage: '"{entityName}" could not be found in the current dataset.',
                    values: { entityName },
                  })}
                </p>
              </EuiText>
            }
            actions={
              <EuiButtonEmpty iconType="sortLeft" onClick={handleBack}>
                {i18n.translate(
                  'xpack.streams.entityCentricLab.detailPage.unknownEntity.backButton',
                  { defaultMessage: 'Back to inventory' }
                )}
              </EuiButtonEmpty>
            }
          />
        </StreamsAppPageTemplate.Body>
      </StreamsAppPageTemplate>
    );
  }

  return (
    <EntityFlyoutServicesProvider services={flyoutServices}>
      <div css={detailPushShellCss} data-test-subj="entityCentricLabDetailPushShell">
        <StreamsAppPageTemplate>
          <StreamsAppHeader
            title={displayName}
            back={detailBack}
            badges={headerBadges}
            tabs={detailTabs}
            menu={detailMenu}
          />
          <StreamsAppPageTemplate.Body css={detailPushActive ? inventoryPushBodyCss : undefined}>
            <EuiPanel hasBorder={false} hasShadow={false} paddingSize="none">
              {activeTab === 'dashboards' &&
              (dashboardStyleVariation === 'list' ||
                dashboardStyleVariation === 'listWithPreview') ? null : (
                <>
                  <EuiFlexGroup responsive={false}>
                    <EuiFlexItem grow>
                      <EuiSuperDatePicker
                        start={rangeFrom}
                        end={rangeTo}
                        onTimeChange={handleTimeChange}
                        isAutoRefreshOnly={false}
                        compressed
                        width="full"
                        commonlyUsedRanges={detailCommonlyUsedRanges}
                        updateButtonProps={{ iconOnly: true, fill: false, color: 'text' }}
                        data-test-subj="entityDetailPageTimePicker"
                      />
                    </EuiFlexItem>
                  </EuiFlexGroup>
                  <EuiSpacer size="s" />
                </>
              )}
              <FlyoutTimeRangeProvider from={rangeFrom} to={rangeTo}>
                <PageTabContent
                  activeTab={activeTab}
                  activeTabLabel={
                    visibleTabs.find((tab) => tab.id === activeTab)?.label ?? activeTab
                  }
                  entityName={entityName}
                  entityType={entityType}
                  overview={overview}
                  tabsData={tabsData}
                  customLinks={templateOverride?.customLinks}
                  linkedDashboards={templateOverride?.linkedDashboards}
                  onSelectEntity={openChildEntity}
                  hideAiSummary={isPhase1}
                  hideOwnership={isPhase1}
                  hideEvents={isPhase1}
                  dashboardStyle={dashboardStyleVariation}
                  showDashboardThumbnails={showDashboardThumbnails}
                  onPreviewDashboard={
                    dashboardStyleVariation === 'listWithPreview' ? setDashboardPreview : undefined
                  }
                  hostedApmServiceNames={hostedApmServiceNames}
                />
              </FlyoutTimeRangeProvider>
            </EuiPanel>
          </StreamsAppPageTemplate.Body>
          <VariationSwitcher />
        </StreamsAppPageTemplate>
      </div>

      {childEntityName ? (
        <EntityFlyout
          session="never"
          size="l"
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
          hideHealthBadge={isPhase1}
          alertsBadge={isPhase1 ? computeChildAlertsBadge(childEntity) : undefined}
          alertsActiveCount={inventoryAlertsActiveOverride(childEntity)}
          alertsInMaintenance={entityInMaintenanceCount(childEntity)}
          podPhaseBadge={podPhaseBadgeForEntity(childEntity)}
          timeRange={{ from: rangeFrom, to: rangeTo }}
          onTimeRangeChange={({ from, to }) => handleTimeChange({ start: from, end: to })}
          hideAiSummary={isPhase1}
          hideOwnership={isPhase1}
          hideEvents={isPhase1}
          hiddenTabIds={isPhase1 ? ['custom', 'relationships', 'profiling'] : undefined}
          dashboardStyle={dashboardStyleVariation}
          showDashboardThumbnails={showDashboardThumbnails}
        />
      ) : null}

      {dashboardPreview ? (
        <EuiFlyoutResizable
          ownFocus={false}
          css={pushChrome}
          onClose={() => setDashboardPreview(null)}
          hideCloseButton
          size="l"
          data-test-subj="entityDetailPageDashboardPreview"
        >
          <EuiFlyoutHeader
            hasBorder
            css={css`
              padding-bottom: 0;
            `}
          >
            <EuiFlexGroup
              justifyContent="spaceBetween"
              alignItems="center"
              responsive={false}
              css={css`
                margin-bottom: -4px;
              `}
            >
              <EuiFlexItem grow={false}>
                <EuiButtonEmpty
                  iconType="undo"
                  size="xs"
                  flush="left"
                  color="text"
                  onClick={() => setDashboardPreview(null)}
                  data-test-subj="entityDetailPageDashboardPreviewBack"
                >
                  {i18n.translate(
                    'xpack.streams.entityCentricLab.detailPage.dashboardPreview.back',
                    {
                      defaultMessage: 'Back',
                    }
                  )}
                </EuiButtonEmpty>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiButtonIcon
                  iconType="cross"
                  size="xs"
                  aria-label={i18n.translate(
                    'xpack.streams.entityCentricLab.detailPage.dashboardPreview.closeAriaLabel',
                    { defaultMessage: 'Close' }
                  )}
                  color="text"
                  display="empty"
                  onClick={() => setDashboardPreview(null)}
                  data-test-subj="entityDetailPageDashboardPreviewClose"
                />
              </EuiFlexItem>
            </EuiFlexGroup>
            <EuiHorizontalRule
              margin="xs"
              css={css`
                margin-left: -24px;
                margin-right: -24px;
                width: auto;
              `}
            />
            <EuiFlexGroup alignItems="center" gutterSize="s" responsive={false}>
              <EuiFlexItem grow={false}>
                <EuiTitle size="xs">
                  <h2>{dashboardPreview.title}</h2>
                </EuiTitle>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiButtonEmpty
                  iconType="external"
                  size="xs"
                  href={dashboardPreview.href}
                  target="_blank"
                  data-test-subj="entityDetailPageDashboardPreviewOpenNewTab"
                >
                  {i18n.translate(
                    'xpack.streams.entityCentricLab.detailPage.dashboardPreview.viewInNewTab',
                    { defaultMessage: 'View in new tab' }
                  )}
                </EuiButtonEmpty>
              </EuiFlexItem>
            </EuiFlexGroup>
            <EuiSpacer size="s" />
            <EuiBadge color="hollow" data-test-subj="entityDetailPageDashboardPreviewResourceBadge">
              {displayName}
            </EuiBadge>
            <EuiSpacer size="s" />
          </EuiFlyoutHeader>
          <EuiFlyoutBody>
            {renderTabDashboard(
              {
                savedObjectTitle: dashboardPreview.dashboard.savedObjectTitle,
                scopeField: dashboardPreview.dashboard.scopeField,
                savedObjectId: dashboardPreview.dashboard.savedObjectId,
              },
              entityName
            )}
          </EuiFlyoutBody>
        </EuiFlyoutResizable>
      ) : null}
      {alertDetailRequest && renderAlertDetailFlyout ? (
        <EntityLabAlertDetailFlyoutHost
          request={alertDetailRequest}
          onClose={closeAlertDetail}
          renderAlertDetailFlyout={renderAlertDetailFlyout}
        />
      ) : null}
      {alertDetailRequest && !renderAlertDetailFlyout ? (
        <EntityLabAlertDetailMockFlyout
          alertRow={alertDetailRequest.alertRow}
          entityName={alertDetailRequest.entityName}
          onClose={closeAlertDetail}
        />
      ) : null}
      {ruleDetailRequest ? (
        <EntityLabRuleSummaryFlyout
          key={ruleDetailRequest.ruleId}
          request={ruleDetailRequest}
          onClose={closeRuleDetail}
        />
      ) : null}
    </EntityFlyoutServicesProvider>
  );
};

/**
 * Public wrapper that places the {@link VariationProvider} above the
 * page so `useVariation` hooks inside can read URL-backed variation
 * state.
 */
export const EntityDetailPage = () => (
  <VariationProvider>
    <EntityDetailPageInner />
  </VariationProvider>
);
