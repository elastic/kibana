/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { RulesClientApi } from '@kbn/alerting-plugin/server/types';
import type {
  CoreSetup,
  IScopedClusterClient,
  KibanaRequest,
  Logger,
  SavedObjectsClientContract,
} from '@kbn/core/server';
import type { DataViewsService } from '@kbn/data-views-plugin/common/data_views';
import type { AlertsClient } from '@kbn/rule-registry-plugin/server/alert_data_client/alerts_client';
import type { DefaultRouteHandlerResources } from '@kbn/server-route-repository';
import type {
  ResourceInstallState,
  SLODefinitionRepository,
  ITransformManager,
} from '../../services';
import type { CompositeSLORepository } from '../../services/composites/composite_slo_repository';
import type {
  SLOConfig,
  SLOPluginSetupDependencies,
  SLOPluginStartDependencies,
} from '../../types';
import type { SLOGlobalSettingsRepository } from '../../services/global_settings';
import type { SLOSettingsRepository } from '../../services/slo_settings_repository';
import type { SLOTemplateRepository } from '../../services/slo_template_repository';
import type { EsqlRollupApiKeyService } from '../../services/esql_rollup/esql_rollup_api_key';
import type { EsqlRollupStateRepository } from '../../services/esql_rollup/esql_rollup_state_repository';
import type { SloTelemetryReporter } from '../../lib/telemetry';

export type GetScopedClients = ({
  request,
  logger,
}: {
  request: KibanaRequest;
  logger: Logger;
}) => Promise<RouteHandlerScopedClients>;

export interface RouteHandlerScopedClients {
  scopedClusterClient: IScopedClusterClient;
  soClient: SavedObjectsClientContract;
  internalSoClient: SavedObjectsClientContract;
  spaceId: string;
  isCpsAvailable: boolean;
  dataViewsService: DataViewsService;
  rulesClient: RulesClientApi;
  racClient: AlertsClient;
  repository: SLODefinitionRepository;
  compositeRepository: CompositeSLORepository;
  settingsRepository: SLOSettingsRepository;
  globalSettingsRepository: SLOGlobalSettingsRepository;
  templateRepository: SLOTemplateRepository;
  esqlRollupStateRepository: EsqlRollupStateRepository;
  esqlRollupApiKeyService: EsqlRollupApiKeyService;
  transformManager: ITransformManager;
  summaryTransformManager: ITransformManager;
  telemetry: SloTelemetryReporter;
}

export interface SLORoutesDependencies {
  plugins: {
    [key in keyof SLOPluginSetupDependencies]: {
      setup: Required<SLOPluginSetupDependencies>[key];
    };
  } & {
    [key in keyof SLOPluginStartDependencies]: {
      start: () => Promise<Required<SLOPluginStartDependencies>[key]>;
    };
  };
  corePlugins: CoreSetup;
  getScopedClients: GetScopedClients;
  resourceInstallState: Pick<ResourceInstallState, 'ensureInstalled'>;
  config: {
    isServerless: boolean;
    isCpsEnabled: boolean;
    compositeSloSummaryTaskEnabled: boolean;
    sliRetention?: SLOConfig['sliRetention'];
  };
}

export type SLORouteHandlerResources = SLORoutesDependencies & DefaultRouteHandlerResources;
