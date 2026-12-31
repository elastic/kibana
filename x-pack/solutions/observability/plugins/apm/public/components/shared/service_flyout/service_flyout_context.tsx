/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { createContext, useContext } from 'react';
import type { CoreStart } from '@kbn/core/public';
import type { SharePublicStart } from '@kbn/share-plugin/public/plugin';
import type { LensPublicStart } from '@kbn/lens-plugin/public';
import type { DataPublicPluginStart } from '@kbn/data-plugin/public';
import type { DataViewsPublicPluginStart } from '@kbn/data-views-plugin/public';
import type {
  PluginSetupContract as AlertingPluginPublicSetup,
  PluginStartContract as AlertingPluginPublicStart,
} from '@kbn/alerting-plugin/public';
import type { APMIndices } from '@kbn/apm-sources-access-plugin/common/config_schema';
import type { TimeRange } from '@kbn/es-query';
import type { ServiceSchemaType } from '@kbn/apm-types';
import type { Environment } from '../../../../common/environment_rt';
import type { LatencyAggregationType } from '../../../../common/latency_aggregation_types';
import type { ServiceFlyoutService } from './types';

export interface ServiceFlyoutCapabilities {
  loading: boolean;
  error: Error | undefined;
  schema: ServiceSchemaType | undefined;
  header: { serviceNameLink: boolean; badges: boolean } | undefined;
  overview:
    | { transactions: boolean; transactionTypeFilter: boolean; infraMetrics: boolean }
    | undefined;
  footer: { alerts: boolean; slos: boolean } | undefined;
}

export interface ServiceFlyoutContextValue {
  // Plugin deps provided once by the flyout host — stable across the flyout's lifetime
  deps: {
    core: CoreStart;
    share: SharePublicStart;
    lens: LensPublicStart;
    dataViews: DataViewsPublicPluginStart;
    /** Runs the ES|QL of the latency map of a service without transaction metrics. */
    data: DataPublicPluginStart;
    // Union: service map reads alerting from ApmPluginContextValue.plugins (typed as setup deps),
    // while plugin.ts start() has the start contract. Only !!alerting is used inside the flyout.
    alerting?: AlertingPluginPublicSetup | AlertingPluginPublicStart;
  };
  contextActions?: {
    openInNewDiscoverTab?: (params: {
      esqlQuery: string;
      timeRange: TimeRange;
      tabLabel: string;
    }) => void;
  };
  // The service this flyout is showing
  service: ServiceFlyoutService;
  // Resolved once on open — drives conditional rendering throughout the flyout
  capabilities: ServiceFlyoutCapabilities;
  // APM index patterns — fetched once at the top level and shared to avoid duplicate requests
  // undefined = still loading, null = fetch failed or no indices, APMIndices = ready
  indices: APMIndices | null | undefined;
  /** Shared EUI flyout history key for nested flyouts opened from this service flyout. */
  flyoutHistoryKey: symbol;
  // Set by hosts whose surrounding UI is computed from raw documents (Discover):
  // the key metric charts then stay ES|QL over raw documents for every schema,
  // instead of the rollup-based APM chart components, so they agree with the host.
  preferDocumentBasedCharts?: boolean;
  // Mutable query scope — changes stay local to the flyout and do not propagate to the host
  filters: {
    environment: Environment;
    setEnvironment: (environment: Environment) => void;
    rangeFrom: string;
    rangeTo: string;
    /** Resolved from rangeFrom/rangeTo once at the flyout root so nested UI shares the same window. */
    start: string;
    end: string;
    setRange: (range: { rangeFrom: string; rangeTo: string }) => void;
    refreshToken: number;
    onRefresh: () => void;
    // OTel-optional: APM services have transaction types, OTel services do not
    transactionType?: string;
    setTransactionType?: (transactionType: string) => void;
    // Initial values inherited from the host (read-only — the flyout owns changes)
    latencyAggregationType?: LatencyAggregationType;
  };
}

const ServiceFlyoutContext = createContext<ServiceFlyoutContextValue | null>(null);

export function ServiceFlyoutContextProvider({
  value,
  children,
}: {
  value: ServiceFlyoutContextValue;
  children: React.ReactNode;
}) {
  return <ServiceFlyoutContext.Provider value={value}>{children}</ServiceFlyoutContext.Provider>;
}

export function useServiceFlyoutContext(): ServiceFlyoutContextValue {
  const ctx = useContext(ServiceFlyoutContext);
  if (!ctx)
    throw new Error('useServiceFlyoutContext must be used within a ServiceFlyoutContextProvider');
  return ctx;
}
