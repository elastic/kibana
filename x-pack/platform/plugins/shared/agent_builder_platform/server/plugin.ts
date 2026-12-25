/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup, CoreStart, Plugin, PluginInitializerContext } from '@kbn/core/server';
import type { Logger } from '@kbn/logging';
import type { PluginConfig } from './config';
import type {
  PluginSetupDependencies,
  PluginStartDependencies,
  AgentBuilderPlatformPluginSetup,
  AgentBuilderPlatformPluginStart,
} from './types';
import { registerTools } from './tools';
import { registerAttachmentTypes } from './attachment_types';
import { registerConversationEventTypes } from './conversation_events';
import { registerConversationTemplates } from './conversation_templates';
import { registerSkills } from './skills';
import { createConnectorSmlType } from './sml_types/connector';
import { createConnectorLifecycleHandler } from './connector_lifecycle/connector_lifecycle_handler';
import { setAgentBuilderDashboard } from './dashboard/install_dashboard';
import { createBinaryConverters } from './attachment_types/binary/converters';
import type { DocumentExtractionAvailability } from './attachment_types/binary/extraction/extraction_availability';
import { createDocumentExtractionAvailability } from './attachment_types/binary/extraction/extraction_availability';
import { registerBinarySupportedTypesRoute } from './routes/binary_supported_types';

export class AgentBuilderPlatformPlugin implements Plugin<
  AgentBuilderPlatformPluginSetup,
  AgentBuilderPlatformPluginStart,
  PluginSetupDependencies,
  PluginStartDependencies
> {
  private logger: Logger;
  private documentExtractionAvailability?: DocumentExtractionAvailability;
  private readonly isServerless: boolean;
  private readonly config: PluginConfig;
  private readonly kibanaVersion: string;

  constructor(context: PluginInitializerContext<PluginConfig>) {
    this.logger = context.logger.get();
    this.isServerless = context.env.packageInfo.buildFlavor === 'serverless';
    this.config = context.config.get();
    this.kibanaVersion = context.env.packageInfo.version;
  }

  setup(
    coreSetup: CoreSetup<PluginStartDependencies, AgentBuilderPlatformPluginStart>,
    setupDeps: PluginSetupDependencies
  ): AgentBuilderPlatformPluginSetup {
    registerTools({
      coreSetup,
      setupDeps,
      isServerless: this.isServerless,
      elasticDocs: {
        config: this.config.elasticDocs,
        logger: this.logger.get('elastic-docs'),
        kibanaVersion: this.kibanaVersion,
      },
    });
    const getEsClient = async () => {
      const [coreStart] = await coreSetup.getStartServices();
      return coreStart.elasticsearch.client.asInternalUser;
    };
    const documentExtractionLogger = this.logger.get('document-extraction');
    const extractionAvailability = createDocumentExtractionAvailability({
      logger: documentExtractionLogger,
    });
    this.documentExtractionAvailability = extractionAvailability;
    const binaryConverters = createBinaryConverters({
      getEsClient,
      extractionAvailability,
      logger: documentExtractionLogger,
    });
    registerAttachmentTypes({
      coreSetup,
      setupDeps,
      binaryConverters,
      logger: this.logger,
    });
    registerBinarySupportedTypesRoute({
      router: coreSetup.http.createRouter(),
      binaryConverters,
    });
    registerConversationTemplates({ setupDeps });
    registerConversationEventTypes({ setupDeps });
    const getActionsStart = async () => {
      const [, startDeps] = await coreSetup.getStartServices();
      return startDeps.actions;
    };
    registerSkills(setupDeps.agentBuilder, getActionsStart, this.logger);

    const connectorSmlType = createConnectorSmlType({
      getActionsStart,
      getActionSavedObjectsClient: async (request) => {
        const [coreStart] = await coreSetup.getStartServices();
        return coreStart.savedObjects.getScopedClient(request, { includedHiddenTypes: ['action'] });
      },
      logger: this.logger.get('sml-connector'),
    });
    setupDeps.agentBuilderSml.registerType(connectorSmlType);

    const connectorLifecycleHandler = createConnectorLifecycleHandler({
      logger: this.logger.get('connector-lifecycle'),
      getStartServices: coreSetup.getStartServices,
    });

    setupDeps.actions.registerConnectorLifecycleListener({
      connectorTypes: '*',
      onPostCreate: connectorLifecycleHandler.onPostCreate,
      onPostDelete: connectorLifecycleHandler.onPostDelete,
    });

    return {};
  }

  start(coreStart: CoreStart): AgentBuilderPlatformPluginStart {
    this.documentExtractionAvailability?.start(coreStart.elasticsearch.client.asInternalUser);

    return {
      tracingFeatures: {
        setDashboard: ({ enabled, spaceId }) =>
          setAgentBuilderDashboard(coreStart, enabled, spaceId, this.logger),
      },
    };
  }

  stop() {
    this.documentExtractionAvailability?.stop();
  }
}
