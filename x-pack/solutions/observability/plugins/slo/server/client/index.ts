/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { KibanaRequest, Logger } from '@kbn/core/server';
import type { LicensingPluginStart } from '@kbn/licensing-plugin/server';
import type { SecurityPluginSetup } from '@kbn/security-plugin/server';
import type {
  CreateSLOParams,
  CreateSLOResponse,
  FindSLODefinitionsParams,
  FindSLODefinitionsResponse,
  FindSLOParams,
  FindSLOResponse,
  GetSLOGroupedStatsParams,
  GetSLOGroupedStatsResponse,
  GetSLOParams,
  GetSLOResponse,
  SLODefinitionResponse,
  UpdateSLOParams,
  UpdateSLOResponse,
} from '@kbn/slo-schema';
import { sloDefinitionResponseSchema } from '@kbn/slo-schema';
import { once } from 'lodash';
import type { RouteHandlerScopedClients } from '../routes/utils/types';
import { FindSLO } from '../services/find_slo';
import { FindSLODefinitions } from '../services/find_slo_definitions';
import { GetSLOGroupedStats } from '../services/get_slo_grouped_stats';
import { DefaultSummarySearchClient } from '../services/summary_search_client/summary_search_client';
import { getSummaryIndices } from '../services/utils/get_summary_indices';
import type { ResourceInstallState } from '../services';
import {
  CreateSLO,
  DefaultBurnRatesClient,
  DefaultSummaryClient,
  DeleteSLO,
  GetSLO,
  SLODefinitionClient,
  UpdateSLO,
} from '../services';
import { assertSloLicense } from './assert_slo_license';
import type { SloApiPrivilege } from './assert_slo_privilege';
import { assertSloPrivilege } from './assert_slo_privilege';

export interface SloClient {
  getSummaryIndices(): Promise<string[]>;
  getGroupedStats(params: GetSLOGroupedStatsParams): Promise<GetSLOGroupedStatsResponse>;
  findSlos(params: FindSLOParams): Promise<FindSLOResponse>;
  getSlo(sloId: string, params?: GetSLOParams): Promise<GetSLOResponse>;
  create(params: CreateSLOParams): Promise<CreateSLOResponse>;
  update(sloId: string, params: UpdateSLOParams): Promise<UpdateSLOResponse>;
  delete(sloId: string): Promise<void>;
  getDefinition(sloId: string): Promise<SLODefinitionResponse>;
  findDefinitions(params?: FindSLODefinitionsParams): Promise<FindSLODefinitionsResponse>;
}

export type SloClientFactory = (request: KibanaRequest) => Promise<SloClient>;

export type SloClientScopedClients = Pick<
  RouteHandlerScopedClients,
  | 'scopedClusterClient'
  | 'internalSoClient'
  | 'spaceId'
  | 'repository'
  | 'settingsRepository'
  | 'transformManager'
  | 'summaryTransformManager'
  | 'telemetry'
  | 'username'
  | 'basePath'
  | 'getRulesClient'
>;

interface CreateSloClientParams {
  request: KibanaRequest;
  logger: Logger;
  scopedClients: SloClientScopedClients;
  resourceInstallState: Pick<ResourceInstallState, 'ensureInstalled'>;
  licensing: LicensingPluginStart;
  authz?: SecurityPluginSetup['authz'];
}

export const createSloClient = ({
  request,
  logger,
  scopedClients,
  resourceInstallState,
  licensing,
  authz,
}: CreateSloClientParams): SloClient => {
  const {
    scopedClusterClient,
    internalSoClient,
    spaceId,
    repository,
    settingsRepository,
    transformManager,
    summaryTransformManager,
    telemetry,
    username,
    basePath,
    getRulesClient,
  } = scopedClients;

  const getSummaryIndicesOnce = once(async () => {
    const settings = await settingsRepository.get();
    const { indices } = await getSummaryIndices(scopedClusterClient.asInternalUser, settings);

    return indices;
  });

  const assertAccess = async (privilege: SloApiPrivilege) => {
    await assertSloLicense(licensing);
    await assertSloPrivilege({ authz, request, spaceId, privilege });
  };

  const prepareWrite = async () => {
    await assertAccess('slo_write');
    await resourceInstallState.ensureInstalled();
  };

  return {
    getSummaryIndices: async () => {
      await assertAccess('slo_read');

      return await getSummaryIndicesOnce();
    },

    getGroupedStats: async (params: GetSLOGroupedStatsParams) => {
      await assertAccess('slo_read');

      const settings = await settingsRepository.get();
      const service = new GetSLOGroupedStats(scopedClusterClient, spaceId, settings);
      return await service.execute(params);
    },

    findSlos: async (params: FindSLOParams) => {
      await assertAccess('slo_read');

      const settings = await settingsRepository.get();
      const summarySearchClient = new DefaultSummarySearchClient(
        scopedClusterClient,
        logger,
        spaceId,
        settings
      );
      const findSLO = new FindSLO(repository, summarySearchClient);
      return await findSLO.execute(params);
    },

    getSlo: async (sloId: string, params: GetSLOParams = {}) => {
      await assertAccess('slo_read');

      const burnRatesClient = new DefaultBurnRatesClient(scopedClusterClient.asCurrentUser);
      const summaryClient = new DefaultSummaryClient(
        scopedClusterClient.asCurrentUser,
        burnRatesClient
      );
      const definitionClient = new SLODefinitionClient(
        repository,
        scopedClusterClient.asCurrentUser,
        logger
      );
      const getSLO = new GetSLO(definitionClient, summaryClient);

      return await getSLO.execute(sloId, spaceId, params);
    },

    create: async (params: CreateSLOParams) => {
      await prepareWrite();

      const createSLO = new CreateSLO(
        scopedClusterClient,
        repository,
        internalSoClient,
        transformManager,
        summaryTransformManager,
        logger,
        spaceId,
        basePath,
        username,
        telemetry
      );

      return await createSLO.execute(params);
    },

    update: async (sloId: string, params: UpdateSLOParams) => {
      await prepareWrite();

      const updateSLO = new UpdateSLO(
        repository,
        transformManager,
        summaryTransformManager,
        scopedClusterClient,
        logger,
        spaceId,
        basePath,
        username,
        telemetry
      );

      return await updateSLO.execute(sloId, params);
    },

    delete: async (sloId: string) => {
      await assertAccess('slo_write');

      const deleteSLO = new DeleteSLO(
        repository,
        transformManager,
        summaryTransformManager,
        scopedClusterClient,
        await getRulesClient(),
        logger,
        telemetry
      );

      await deleteSLO.execute(sloId);
    },

    getDefinition: async (sloId: string) => {
      await assertAccess('slo_read');

      const definition = await repository.findById(sloId);
      return sloDefinitionResponseSchema.encode(definition);
    },

    findDefinitions: async (params: FindSLODefinitionsParams = {}) => {
      await assertAccess('slo_read');

      const findSloDefinitions = new FindSLODefinitions(repository, scopedClusterClient, logger);
      return await findSloDefinitions.execute(params);
    },
  };
};
