/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PanelOpenerChildDefinition } from '@kbn/core-chrome-browser';
import type { InventoryType } from '@kbn/entity-inventory-plugin/common';
import type { ChartsPluginStart } from '@kbn/charts-plugin/public';
import type { DataViewsPublicPluginStart } from '@kbn/data-views-plugin/public';
import type { ObservabilitySharedPluginStart } from '@kbn/observability-shared-plugin/public';
import type { SharePluginStart } from '@kbn/share-plugin/public';
import type { UnifiedSearchPublicPluginStart } from '@kbn/unified-search-plugin/public';

export type EntityInventoryEntityCategory = 'all' | NonNullable<InventoryType['category']>;

/** The `xpack.entityInventoryApp` settings exposed to the browser. */
export interface EntityInventoryAppPublicConfig {
  readonly timeRangeLimit: { readonly disabled: boolean };
}

// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface EntityInventoryAppSetupDependencies {}

export interface EntityInventoryAppStartDependencies {
  charts: ChartsPluginStart;
  dataViews: DataViewsPublicPluginStart;
  observabilityShared: ObservabilitySharedPluginStart;
  share: SharePluginStart;
  unifiedSearch: UnifiedSearchPublicPluginStart;
}

// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface EntityInventoryAppPublicSetup {}

export interface EntityInventoryAppPublicStart {
  navTreeGroup: PanelOpenerChildDefinition;
}
