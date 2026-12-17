/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { registerSource } from './source_registry/source_registry';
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

export interface MapsServerSetup {
  /**
   * Register a source owned by another plugin.
   * Registered sources are validated and transformed when maps are written and read.
   */
  registerSource: typeof registerSource;
}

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
