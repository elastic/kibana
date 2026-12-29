/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup, CoreStart } from '@kbn/core/server';
import { SavedObjectsClient } from '@kbn/core/server';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import type { CPSServerSetup } from '@kbn/cps/server';
import { once } from 'lodash';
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
  const getInternalSoClient = once(
    (coreStart: CoreStart) =>
      new SavedObjectsClient(coreStart.savedObjects.createInternalRepository())
  );

  return async ({ request, logger }) => {
    const [coreStart, pluginsStart] = await core.getStartServices();
    const internalSoClient = getInternalSoClient(coreStart);

    const soClient = coreStart.savedObjects.getScopedClient(request, {
      includedHiddenTypes: [
        SO_SLO_TEMPLATE_TYPE,
        SO_SLO_COMPOSITE_TYPE,
        SO_SLO_GLOBAL_SETTINGS_TYPE,
      ],
    });
    const [scopedClusterClient, { id: spaceId }, isCpsAvailable] = await Promise.all([
      getScopedClusterClientWithInspect({
        scopedClusterClient: coreStart.elasticsearch.client.asScoped(request),
        uiSettingsClient: coreStart.uiSettings.asScopedToClient(soClient),
        request,
        isDev,
      }),
      pluginsStart.spaces?.spacesService.getActiveSpace(request) ?? { id: DEFAULT_SPACE_ID },
      isCpsEnabled ? (cps?.isTierEligible() ?? false) : false,
    ]);

    const getDataViewsService = once(() =>
      pluginsStart.dataViews.dataViewsServiceFactory(soClient, scopedClusterClient.asCurrentUser)
    );
    const getRulesClient = once(() => pluginsStart.alerting.getRulesClientWithRequest(request));
    const getRacClient = once(() => pluginsStart.ruleRegistry.getRacClientWithRequest(request));

    const repository = new DefaultSLODefinitionRepository(soClient, logger);
    const compositeRepository = new DefaultCompositeSLORepository(soClient, logger);
    const settingsRepository = new DefaultSLOSettingsRepository(soClient);
    const globalSettingsRepository = new DefaultSLOGlobalSettingsRepository(soClient, logger);
    const templateRepository = new DefaultSLOTemplateRepository(soClient);

    const transformManager = new TransformManager(
      {
        generate: async (sloDefinition) =>
          generateRollupTransform(sloDefinition, {
            spaceId,
            dataViewsService: await getDataViewsService(),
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
      getDataViewsService,
      getRulesClient,
      spaceId,
      isCpsAvailable,
      repository,
      compositeRepository,
      settingsRepository,
      globalSettingsRepository,
      templateRepository,
      transformManager,
      summaryTransformManager,
      getRacClient,
      telemetry: telemetryService.getReporter(toEventOrigin(request)),
      username: coreStart.security.authc.getCurrentUser(request)?.username,
      basePath: coreStart.http.basePath,
    };
  };
};
