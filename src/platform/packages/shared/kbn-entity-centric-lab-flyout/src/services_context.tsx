/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { createContext, useContext } from 'react';
import type { PropsWithChildren, ReactNode } from 'react';
import type { NotificationsStart } from '@kbn/core-notifications-browser';
import type { ChartsPluginStart } from '@kbn/charts-plugin/public';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-browser';
import type { AlertRow, AlertsTabData, EntitySelectionContext } from './fake_entity_tabs';
import type { EntityDetailRow } from './fake_entity_overview';
import type {
  K8sFlyoutRelatedResource,
  K8sFlyoutInventoryFilterApply,
  K8sInventoryEntitySnapshot,
} from './k8s_flyout_inventory';
import type { DashboardPreviewRequest } from './dashboards_list_tab';

/**
 * Context handed to {@link EntityFlyoutServices.renderEntityDashboard} so the
 * host can decide whether (and how) to embed a dashboard for the open entity.
 * The shared package can't depend on the `dashboard` plugin, so hosting
 * plugins that *can* (e.g. Streams app) inject a renderer instead.
 */
/** Points for one line (or one heatmap lane) on a flyout chart. */
export interface FlyoutChartFrameSeries {
  readonly label: string;
  readonly points: ReadonlyArray<{ readonly x: number; readonly y: number }>;
}

/** What the host needs to turn a flyout chart into a dashboard panel. */
export interface FlyoutChartFrameData {
  readonly series: ReadonlyArray<FlyoutChartFrameSeries>;
  /**
   * Dashboard visualization to create. Golden signal tiles are a single
   * metric; the other charts are lines.
   */
  readonly kind?: 'line' | 'metric';
  /**
   * The number, unit, and trend currently shown on a golden signal tile.
   * The dashboard metric uses these instead of re-aggregating the sparkline.
   */
  readonly metric?: {
    readonly value: number;
    readonly decimals: number;
    readonly unit: string;
    readonly trend: string;
    readonly color: string;
  };
  /** When set, `y` is an index into these labels (phase heatmap). */
  readonly yLabels?: readonly string[];
}

export interface EntityDashboardRenderContext {
  readonly entityName: string;
  readonly entityType?: string;
  /** Canonical kind resolved by the flyout (e.g. `'pod'`, `'service'`). */
  readonly kind?: string;
}

/**
 * Services consumed by the entity-centric lab flyout and its tabs. Hosting
 * plugins (Discover, Streams app) build this object from their own start
 * dependencies and pass it through {@link EntityFlyoutServicesProvider}.
 *
 * `agentBuilder` is optional — when not provided, the "Add to chat" button
 * is hidden and the flyout does not register any chat config.
 *
 * `renderEntityDashboard` is optional — hosts that can render a Kibana
 * dashboard (the shared package cannot depend on the `dashboard` plugin)
 * return a node to embed in the Overview tab. Returning `null`/`undefined`
 * (e.g. for non-pod entities) renders nothing.
 */
export interface EntityFlyoutServices {
  readonly agentBuilder?: AgentBuilderPluginStart;
  readonly notifications: NotificationsStart;
  readonly charts: ChartsPluginStart;
  readonly renderEntityDashboard?: (context: EntityDashboardRenderContext) => ReactNode;
  /**
   * Optional renderer for the Dashboards tab. Hosts that can embed a Kibana
   * dashboard by title return a node for the given dashboard descriptor
   * scoped to the entity name. Returning `null` renders a fallback prompt.
   */
  readonly renderTabDashboard?: (
    dashboard: {
      savedObjectTitle: string;
      scopeField: string;
      hiddenPanelIds?: ReadonlySet<string>;
      savedObjectId?: string;
    },
    entityName: string
  ) => ReactNode;
  /**
   * Host wrapper that gives a flyout chart the dashboard panel chrome: header
   * (title and description icon) and hover menu (Add to dashboard, Inspect,
   * and the rest). When omitted, the chart renders on its own.
   */
  readonly renderChartFrame?: (frame: {
    readonly id: string;
    readonly title: string;
    /** Shown beside the title, the same way a dashboard panel description is. */
    readonly description?: string;
    /**
     * Series currently drawn on the chart. The host uses this to add a real
     * dashboard panel that shows the same trend.
     */
    readonly chart?: FlyoutChartFrameData;
    readonly children: ReactNode;
  }) => ReactNode;
  /**
   * Legacy flag; inventory copy always uses "entity/entities".
   * Latest / entity-centric leave this unset (or false).
   */
  readonly resourceCopy?: boolean;
  /**
   * Host-provided renderer for Observability's alert detail flyout (Alerts page
   * UI). When omitted, alert rule links in the Alerts tab stay inert.
   */
  readonly renderAlertDetailFlyout?: (props: {
    readonly alertRow: AlertRow;
    readonly entityName: string;
    readonly onClose: () => void;
  }) => ReactNode;
  /**
   * Preferred host hook: Streams renders the Observability alert flyout as a
   * sibling of the entity flyout (reliable EUI session stacking). When set,
   * {@link AlertsTab} delegates opening to the host instead of in-tab state.
   */
  readonly onOpenAlertDetail?: (props: {
    readonly alertRow: AlertRow;
    readonly entityName: string;
  }) => void;
  /**
   * Host override for the Alerts tab (Streams ElasticOn / Phase 1). When set,
   * replaces the shared {@link AlertsTab} so click + child-flyout wiring lives
   * in the Streams bundle.
   */
  readonly renderAlertsTab?: (props: {
    readonly alerts: AlertsTabData;
    readonly entityName: string;
  }) => ReactNode;
  /**
   * Host-provided renderer for the Observability rule form flyout (rule details).
   * Rule name links in the Alerts tab open this when set.
   */
  readonly renderRuleDetailFlyout?: (props: {
    readonly ruleId: string;
    readonly ruleName: string;
    readonly entityName: string;
    readonly alertRow?: AlertRow;
    readonly onClose: () => void;
  }) => ReactNode;
  readonly onOpenRuleDetail?: (props: {
    readonly ruleId: string;
    readonly ruleName: string;
    readonly entityName: string;
    readonly alertRow?: AlertRow;
  }) => void;
  /**
   * Page-level display density from the inventory Display options popover.
   * When `'compact'`, tables render with `compressed` and tighter spacing.
   */
  readonly density?: 'compact' | 'normal' | 'expanded';
  /**
   * Inventory font-size variant, in data-grid tokens.
   * Small → `s` (12px), Medium → `m` (14px). Flyout tabs and tables follow it.
   */
  readonly tabSize?: 's' | 'm';
  /**
   * Hosting plugin (Streams ElasticOn inventory): patch overview detail rows
   * from live K8s attributes on the open entity.
   */
  readonly enrichK8sFlyoutOverviewDetails?: (
    entityName: string,
    rows: readonly EntityDetailRow[]
  ) => readonly EntityDetailRow[];
  /** Related K8s resources the user can pivot to from the Overview tab. */
  readonly getK8sFlyoutRelatedResources?: (
    entityName: string
  ) => readonly K8sFlyoutRelatedResource[];
  /** Resolve a target row for alert-colored badges in the related panel. */
  readonly getK8sInventoryEntity?: (entityName: string) => K8sInventoryEntitySnapshot | undefined;
  /**
   * Count-based related rows: close flyouts and apply K8s inventory filters
   * (resource type + cluster/namespace/node/…) on the list/hex view.
   */
  readonly onK8sFlyoutApplyInventoryFilter?: (
    sourceEntityName: string,
    apply: K8sFlyoutInventoryFilterApply
  ) => void;
  /**
   * Related-resource entity pivots (not count/filter rows). Host decides
   * child vs replace-parent from {@link sourceEntityName}.
   */
  readonly onK8sFlyoutSelectRelatedEntity?: (
    sourceEntityName: string,
    targetEntityName: string,
    context?: EntitySelectionContext
  ) => void;
  /**
   * Inventory (Streams): when the child flyout previews a dashboard, the host
   * closes the entity stack and opens a standalone dashboard flyout. Back
   * should restore the saved parent + child flyouts.
   */
  readonly onOpenInventoryDashboardPreview?: (
    request: DashboardPreviewRequest,
    meta: { readonly sourceEntityName: string; readonly sourceEntityType?: string }
  ) => void;
}

const EntityFlyoutServicesContext = createContext<EntityFlyoutServices | null>(null);

export const EntityFlyoutServicesProvider = ({
  services,
  children,
}: PropsWithChildren<{ readonly services: EntityFlyoutServices }>) => (
  <EntityFlyoutServicesContext.Provider value={services}>
    {children}
  </EntityFlyoutServicesContext.Provider>
);

export const useEntityFlyoutServices = (): EntityFlyoutServices => {
  const ctx = useContext(EntityFlyoutServicesContext);
  if (!ctx) {
    throw new Error(
      '`useEntityFlyoutServices` must be used inside an `EntityFlyoutServicesProvider`.'
    );
  }
  return ctx;
};
