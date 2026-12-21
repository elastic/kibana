/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup, CoreStart, KibanaRequest } from '@kbn/core/server';
import { SavedObjectsClient } from '@kbn/core/server';
import type { CPSServerSetup } from '@kbn/cps/server';
import { getScopedClusterClientWithInspect } from '../lib/inspect/create_inspectable_scoped_cluster_client';
import type { SloTelemetryService } from '../lib/telemetry';
import { toEventOrigin } from '../lib/telemetry';
import type { GetScopedClients } from '../routes/utils/types';
import {
  SO_SLO_COMPOSITE_TYPE,
  SO_SLO_GLOBAL_SETTINGS_TYPE,
  SO_SLO_TEMPLATE_TYPE,
} from '../saved_objects';
import { DefaultSLODefinitionRepository, TransformManager } from '../services';
import { DefaultCompositeSLORepository } from '../services/composites/composite_slo_repository';
import { DefaultSLOGlobalSettingsRepository } from '../services/global_settings';
import { DefaultSLOSettingsRepository } from '../services/slo_settings_repository';
import { DefaultSLOTemplateRepository } from '../services/slo_template_repository';
import { generateSummaryTransform } from '../services/summary_transform_generator/summary_transform_generator';
import { generateRollupTransform } from '../services/transform_generators';
import { REQUEST_RETRY_OPTIONS } from '../utils/retry';
import type { SLOPluginStartDependencies } from '../types';

/** Builds the request-scoped saved objects and inspectable cluster clients. */
export const getRequestScopedClients = async ({
  coreStart,
  request,
  isDev,
}: {
  coreStart: CoreStart;
  request: KibanaRequest;
  isDev: boolean;
}) => {
  const soClient = coreStart.savedObjects.getScopedClient(request, {
    includedHiddenTypes: [SO_SLO_TEMPLATE_TYPE, SO_SLO_COMPOSITE_TYPE, SO_SLO_GLOBAL_SETTINGS_TYPE],
  });
  const scopedClusterClient = await getScopedClusterClientWithInspect({
    scopedClusterClient: coreStart.elasticsearch.client.asScoped(request),
    uiSettingsClient: coreStart.uiSettings.asScopedToClient(soClient),
    request,
    isDev,
  });

  return { soClient, scopedClusterClient };
};

interface Params {
  core: CoreSetup<SLOPluginStartDependencies>;
  cps?: CPSServerSetup;
  isServerless: boolean;
  isCpsEnabled: boolean;
  isDev: boolean;
  telemetryService: SloTelemetryService;
}

export const createGetScopedClients = ({
  core,
  cps,
  isServerless,
  isCpsEnabled,
  isDev,
  telemetryService,
}: Params): GetScopedClients => {
  return async ({ request, logger }) => {
    const [coreStart, pluginsStart] = await core.getStartServices();

    const internalSoClient = new SavedObjectsClient(
      coreStart.savedObjects.createInternalRepository()
    );

    const { soClient, scopedClusterClient } = await getRequestScopedClients({
      coreStart,
      request,
      isDev,
    });

    const [dataViewsService, rulesClient, { id: spaceId }, racClient, isCpsAvailable] =
      await Promise.all([
        pluginsStart.dataViews.dataViewsServiceFactory(soClient, scopedClusterClient.asCurrentUser),
        pluginsStart.alerting.getRulesClientWithRequest(request),
        pluginsStart.spaces?.spacesService.getActiveSpace(request) ?? { id: 'default' },
        pluginsStart.ruleRegistry.getRacClientWithRequest(request),
        isCpsEnabled ? (cps?.isTierEligible() ?? false) : false,
      ]);

    const repository = new DefaultSLODefinitionRepository(soClient, logger);
    const compositeRepository = new DefaultCompositeSLORepository(soClient, logger);
    const settingsRepository = new DefaultSLOSettingsRepository(soClient);
    const globalSettingsRepository = new DefaultSLOGlobalSettingsRepository(soClient, logger);
    const templateRepository = new DefaultSLOTemplateRepository(soClient);

    const transformManager = new TransformManager(
      {
        generate: (sloDefinition) =>
          generateRollupTransform(sloDefinition, {
            spaceId,
            dataViewsService,
            isServerless,
            isCpsAvailable,
          }),
      },
      scopedClusterClient,
      logger,
      { transformType: 'rollup', retryOptions: REQUEST_RETRY_OPTIONS }
    );
    const summaryTransformManager = new TransformManager(
      {
        generate: (sloDefinition) =>
          generateSummaryTransform(sloDefinition, {
            isServerless,
            isCpsAvailable,
          }),
      },
      scopedClusterClient,
      logger,
      { transformType: 'summary', retryOptions: REQUEST_RETRY_OPTIONS }
    );

    return {
      scopedClusterClient,
      soClient,
      internalSoClient,
      dataViewsService,
      rulesClient,
      spaceId,
      isCpsAvailable,
      repository,
      compositeRepository,
      settingsRepository,
      globalSettingsRepository,
      templateRepository,
      transformManager,
      summaryTransformManager,
      racClient,
      telemetry: telemetryService.getReporter(toEventOrigin(request)),
      username: coreStart.security.authc.getCurrentUser(request)?.username,
      basePath: coreStart.http.basePath,
    };
  };
};
