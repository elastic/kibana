/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup } from '@kbn/core/server';

import type {
  FieldsMetadataServiceSetup,
  FieldsMetadataServiceStart,
} from './services/fields_metadata/types';
import type { SemanticCatalogResponse } from '../common/semantic_catalog';

export type FieldsMetadataPluginCoreSetup = CoreSetup<
  FieldsMetadataServerPluginStartDeps,
  FieldsMetadataServerStart
>;
export type FieldsMetadataPluginStartServicesAccessor =
  FieldsMetadataPluginCoreSetup['getStartServices'];

export interface FieldsMetadataServerSetup {
  registerIntegrationFieldsExtractor: FieldsMetadataServiceSetup['registerIntegrationFieldsExtractor'];
  registerIntegrationListExtractor: FieldsMetadataServiceSetup['registerIntegrationListExtractor'];
  registerStreamsFieldsExtractor: FieldsMetadataServiceSetup['registerStreamsFieldsExtractor'];
}

export interface FieldsMetadataServerStart {
  getClient: FieldsMetadataServiceStart['getClient'];
  findSemanticDefinitions(fieldNames: string[]): SemanticCatalogResponse;
}

// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface FieldsMetadataServerPluginSetupDeps {}

// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface FieldsMetadataServerPluginStartDeps {}
