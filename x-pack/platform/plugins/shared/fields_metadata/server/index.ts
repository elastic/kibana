/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PluginConfigDescriptor, PluginInitializerContext } from '@kbn/core/server';
import { configSchema, type FieldsMetadataConfig } from './config';

export const config: PluginConfigDescriptor<FieldsMetadataConfig> = { schema: configSchema };

export type { FieldsMetadataServerSetup, FieldsMetadataServerStart } from './types';
export type {
  IntegrationName,
  DatasetName,
  ExtractedIntegrationFields,
  ExtractedDatasetFields,
  IFieldsMetadataClient,
} from './services/fields_metadata/types';

export async function plugin(context: PluginInitializerContext) {
  const { FieldsMetadataPlugin } = await import('./plugin');
  return new FieldsMetadataPlugin(context);
}
