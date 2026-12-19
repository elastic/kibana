/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { WorkflowsExtensionsServerPluginSetup } from '@kbn/workflows-extensions/server';
import type { EntityStoreCoreSetup } from '../../types';
import { RelationshipsClient } from '../../domain/relationships';
import { createReportEvent } from '../../telemetry/events';
import { getClearRelationshipsStepDefinition } from './clear_relationships';
import { getEsqlQueryStepDefinition } from './esql_query';
import { getReportMaintainerRunStepDefinition } from './report_maintainer_run';
import { getUpdateAssetCriticalityStepDefinition } from './update_asset_criticality';
import { getUpdateRelationshipsStepDefinition } from './update_relationships';

export const registerSteps = (
  workflowsExtensions: WorkflowsExtensionsServerPluginSetup,
  core: EntityStoreCoreSetup,
  logger: Logger
): void => {
  const startServices = core.getStartServices();

  workflowsExtensions.registerStepDefinition(
    getUpdateAssetCriticalityStepDefinition(
      () => startServices.then(([, , startContract]) => startContract.createCRUDClient),
      () => startServices.then(([, pluginsStart]) => pluginsStart.workflowsExtensions),
      () => startServices.then(([, pluginsStart]) => pluginsStart.licensing),
      () => startServices.then(([, pluginsStart]) => pluginsStart.security)
    )
  );

  workflowsExtensions.registerStepDefinition(getEsqlQueryStepDefinition());

  workflowsExtensions.registerStepDefinition(
    getUpdateRelationshipsStepDefinition({
      getCreateCRUDClient: () =>
        startServices.then(([, , startContract]) => startContract.createCRUDClient),
      getCreateEntityMetadataClient: () =>
        startServices.then(([, , startContract]) => startContract.createEntityMetadataClient),
      getInternalEsClient: () =>
        startServices.then(([coreStart]) => coreStart.elasticsearch.client.asInternalUser),
      getWorkflowsExtensionsStart: () =>
        startServices.then(([, pluginsStart]) => pluginsStart.workflowsExtensions),
      getSecurityStart: () => startServices.then(([, pluginsStart]) => pluginsStart.security),
    })
  );

  workflowsExtensions.registerStepDefinition(
    getClearRelationshipsStepDefinition({
      createRelationshipsClient: (esClient, namespace) =>
        new RelationshipsClient({ logger, esClient, namespace }),
      getSecurityStart: () => startServices.then(([, pluginsStart]) => pluginsStart.security),
    })
  );

  workflowsExtensions.registerStepDefinition(
    getReportMaintainerRunStepDefinition(createReportEvent(core.analytics))
  );
};
