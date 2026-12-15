/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FeaturesPluginSetup } from '@kbn/features-plugin/server';
import type { UsageCollectionSetup } from '@kbn/usage-collection-plugin/server';
import type { HomeServerPluginSetup } from '@kbn/home-plugin/server';
import type { LicensingPluginSetup } from '@kbn/licensing-plugin/server';
import type { MapsEmsPluginServerSetup } from '@kbn/maps-ems-plugin/server';
import type { EmbeddableSetup } from '@kbn/embeddable-plugin/server';
import type {
  PluginSetup as DataPluginSetup,
  PluginStart as DataPluginStart,
} from '@kbn/data-plugin/server';
import type { CustomIntegrationsPluginSetup } from '@kbn/custom-integrations-plugin/server';
import type { Observable } from 'rxjs';
import type { MapsXPackConfig } from './config';
import type { SourceRegistryEntry } from '../common/content_management/source_registry';

export interface SetupDeps {
  data: DataPluginSetup;
  features: FeaturesPluginSetup;
  usageCollection?: UsageCollectionSetup;
  home?: HomeServerPluginSetup;
  licensing: LicensingPluginSetup;
  mapsEms: MapsEmsPluginServerSetup;
  embeddable: EmbeddableSetup;
  customIntegrations: CustomIntegrationsPluginSetup;
}

export interface StartDeps {
  data: DataPluginStart;
}

export interface MapsServerSetup {
  config: Observable<MapsXPackConfig>;
  /**
   * Register a layer source. Register the same source type in the public maps plugin setup.
   * Must be called during plugin setup.
   */
  registerSource<TSourceDescriptor extends object>(
    entry: SourceRegistryEntry<TSourceDescriptor>
  ): void;
}
