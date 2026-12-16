/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Observable } from 'rxjs';
import type { SharedGlobalConfig } from '@kbn/core/server';
import type { EmbeddableSetup } from '@kbn/embeddable-plugin/server';
import type { HomeServerPluginSetup } from '@kbn/home-plugin/server';
import type { SavedObjectsManagementPluginSetup } from '@kbn/saved-objects-management-plugin/server';
import type { UsageCollectionSetup } from '@kbn/usage-collection-plugin/server';
import type { VisualizationsServerSetup } from '@kbn/visualizations-plugin/server';

export type ConfigObservable = Observable<SharedGlobalConfig>;

export interface VegaSavedObjectAttributes {
  title: string;
  type: string;
  params: {
    spec: string;
  };
}

export interface VisTypeVegaPluginSetupDependencies {
  embeddable: EmbeddableSetup;
  savedObjectsManagement: SavedObjectsManagementPluginSetup;
  visualizations: VisualizationsServerSetup;
  usageCollection?: UsageCollectionSetup;
  home?: HomeServerPluginSetup;
}

// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface VisTypeVegaPluginSetup {}
// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface VisTypeVegaPluginStart {}
