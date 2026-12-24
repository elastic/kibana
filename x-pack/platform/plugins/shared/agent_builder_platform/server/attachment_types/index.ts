/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  getFileUploaderCandidate,
  type AttachmentTypeDefinition,
} from '@kbn/agent-builder-server/attachments';
import type { CoreSetup } from '@kbn/core-lifecycle-server';
import type { KibanaRequest } from '@kbn/core-http-server';
import type { Logger } from '@kbn/logging';
import type { FilesStart } from '@kbn/files-plugin/server';
import { DISCOVER_APP_LOCATOR } from '@kbn/deeplinks-analytics';
import { createTextAttachmentType } from './text';
import { createEsqlAttachmentType, type DiscoverEsqlLocatorParams } from './esql';
import { createScreenContextAttachmentType } from './screen_context';
import { createGraphAttachmentType } from './graph';
import { createConnectorAttachmentType } from './connector';
import { createConnectorSetupAttachmentType } from './connector_setup';
import { createSkillAttachmentType } from './skill';
import { createImageAttachmentType } from './image';
import { createBinaryAttachmentType } from './binary/binary';
import { createReportDocumentRead } from './binary/document_events';
import type { BinaryConverters } from './binary/converters';
import type {
  AgentBuilderPlatformPluginStart,
  PluginSetupDependencies,
  PluginStartDependencies,
} from '../types';

export const registerAttachmentTypes = ({
  coreSetup,
  setupDeps,
  binaryConverters,
  logger,
}: {
  coreSetup: CoreSetup<PluginStartDependencies, AgentBuilderPlatformPluginStart>;
  setupDeps: PluginSetupDependencies;
  binaryConverters: BinaryConverters;
  logger: Logger;
}) => {
  const { agentBuilder } = setupDeps;

  const getFilesPlugin = async (): Promise<FilesStart> => {
    const [, startDeps] = await coreSetup.getStartServices();
    return startDeps.files;
  };

  const getUploaderCandidate = async (request: KibanaRequest) => {
    const [coreStart] = await coreSetup.getStartServices();
    return getFileUploaderCandidate({
      request,
      security: coreStart.security,
      esClient: coreStart.elasticsearch.client.asScoped(request).asCurrentUser,
    });
  };

  const getActionSavedObjectsClient = async (request: KibanaRequest) => {
    const [coreStart] = await coreSetup.getStartServices();
    return coreStart.savedObjects.getScopedClient(request, { includedHiddenTypes: ['action'] });
  };

  const getAgentsStart = async () => {
    const [, startDeps] = await coreSetup.getStartServices();
    return startDeps.agentBuilder.agents;
  };

  const getActionsStart = async () => {
    const [, startDeps] = await coreSetup.getStartServices();
    return startDeps.actions;
  };

  const attachmentTypes: AttachmentTypeDefinition<any, any>[] = [
    createTextAttachmentType(),
    createScreenContextAttachmentType(),
    createEsqlAttachmentType({
      getDiscoverLocator: () =>
        setupDeps.share.url.locators.get<DiscoverEsqlLocatorParams>(DISCOVER_APP_LOCATOR),
    }),
    createGraphAttachmentType(),
    createConnectorAttachmentType({ getActionSavedObjectsClient, getActionsStart }),
    createConnectorSetupAttachmentType({
      getAgentsStart,
      getActionsStart,
      logger: logger.get('connector-setup'),
    }),
    createSkillAttachmentType(),
    createImageAttachmentType({ getFilesPlugin, getUploaderCandidate }),
    createBinaryAttachmentType({
      getFilesPlugin,
      getUploaderCandidate,
      binaryConverters,
      reportDocumentRead: createReportDocumentRead({ analytics: coreSetup.analytics, logger }),
    }),
  ];

  attachmentTypes.forEach((attachmentType) => {
    agentBuilder.attachments.registerType(attachmentType);
  });
};
