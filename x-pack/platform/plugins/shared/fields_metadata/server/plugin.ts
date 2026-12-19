/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PluginInitializerContext, CoreStart, Plugin, Logger } from '@kbn/core/server';

import type {
  FieldsMetadataPluginCoreSetup,
  FieldsMetadataServerSetup,
  FieldsMetadataServerStart,
  FieldsMetadataServerPluginSetupDeps,
  FieldsMetadataServerPluginStartDeps,
} from './types';
import { initFieldsMetadataServer } from './fields_metadata_server';
import { FieldsMetadataService } from './services/fields_metadata';
import type { FieldsMetadataBackendLibs } from './lib/shared_types';
import type { FieldsMetadataConfig } from './config';
import { SemanticCatalog } from './services/fields_metadata/semantic_catalog';

export class FieldsMetadataPlugin implements Plugin<
  FieldsMetadataServerSetup,
  FieldsMetadataServerStart,
  FieldsMetadataServerPluginSetupDeps,
  FieldsMetadataServerPluginStartDeps
> {
  private readonly logger: Logger;
  private libs!: FieldsMetadataBackendLibs;
  private fieldsMetadataService: FieldsMetadataService;
  private readonly semanticCatalog: SemanticCatalog;

  constructor(context: PluginInitializerContext) {
    this.logger = context.logger.get();

    this.fieldsMetadataService = new FieldsMetadataService(this.logger);
    this.semanticCatalog = new SemanticCatalog(
      context.config.get<FieldsMetadataConfig>().semanticRegistries
    );
  }

  public setup(core: FieldsMetadataPluginCoreSetup, plugins: FieldsMetadataServerPluginSetupDeps) {
    const fieldsMetadata = this.fieldsMetadataService.setup();

    this.libs = {
      getStartServices: () => core.getStartServices(),
      logger: this.logger,
      plugins,
      router: core.http.createRouter(),
    };

    // Register server side APIs
    initFieldsMetadataServer(this.libs);

    return {
      registerIntegrationFieldsExtractor: fieldsMetadata.registerIntegrationFieldsExtractor,
      registerIntegrationListExtractor: fieldsMetadata.registerIntegrationListExtractor,
      registerStreamsFieldsExtractor: fieldsMetadata.registerStreamsFieldsExtractor,
    };
  }

  public start(core: CoreStart, _plugins: FieldsMetadataServerPluginStartDeps) {
    const fieldsMetadata = this.fieldsMetadataService.start(core);

    return {
      getClient: fieldsMetadata.getClient,
      findSemanticDefinitions: (fieldNames: string[]) => this.semanticCatalog.find(fieldNames),
    };
  }
}
