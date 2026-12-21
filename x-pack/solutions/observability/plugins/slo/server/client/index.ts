/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type {
  IScopedClusterClient,
  KibanaRequest,
  Logger,
  SavedObjectsClientContract,
} from '@kbn/core/server';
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
import type { GetScopedClients } from '../routes/utils/types';
import { FindSLO } from '../services/find_slo';
import { FindSLODefinitions } from '../services/find_slo_definitions';
import { GetSLOGroupedStats } from '../services/get_slo_grouped_stats';
import { DefaultSLODefinitionRepository } from '../services/slo_definition_repository';
import { DefaultSLOSettingsRepository } from '../services/slo_settings_repository';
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

export interface CreateSloClientParams {
  request: KibanaRequest;
  logger: Logger;
  spaceId: string;
  scopedClusterClient: IScopedClusterClient;
  soClient: SavedObjectsClientContract;
  getScopedClients: GetScopedClients;
  resourceInstallState: Pick<ResourceInstallState, 'ensureInstalled'>;
  licensing: LicensingPluginStart;
  authz?: SecurityPluginSetup['authz'];
}

export const createSloClient = ({
  request,
  logger,
  spaceId,
  scopedClusterClient,
  soClient,
  getScopedClients,
  resourceInstallState,
  licensing,
  authz,
}: CreateSloClientParams): SloClient => {
  const settingsRepository = new DefaultSLOSettingsRepository(soClient);
  const repository = new DefaultSLODefinitionRepository(soClient, logger);

  const getSummaryIndicesOnce = once(async () => {
    const settings = await settingsRepository.get();
    const { indices } = await getSummaryIndices(scopedClusterClient.asInternalUser, settings);

    return indices;
  });

  let scopedClientsPromise: ReturnType<GetScopedClients> | undefined;
  const getScopedClientsOnce = (): ReturnType<GetScopedClients> => {
    scopedClientsPromise ??= getScopedClients({ request, logger }).catch((error) => {
      scopedClientsPromise = undefined;
      throw error;
    });
    return scopedClientsPromise;
  };

  const assertAccess = async (privilege: SloApiPrivilege) => {
    await assertSloLicense(licensing);
    await assertSloPrivilege({ authz, request, spaceId, privilege });
  };

  const prepareWrite = async ({ install }: { install: boolean }) => {
    await assertAccess('slo_write');
    if (install) {
      await resourceInstallState.ensureInstalled();
    }
    return await getScopedClientsOnce();
  };

  return {
    getSummaryIndices: async () => {
      return await getSummaryIndicesOnce();
    },

    getGroupedStats: async (params: GetSLOGroupedStatsParams) => {
      const settings = await settingsRepository.get();
      const service = new GetSLOGroupedStats(scopedClusterClient, spaceId, settings);
      return await service.execute(params);
    },

    findSlos: async (params: FindSLOParams) => {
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
      const {
        scopedClusterClient: scopedClient,
        internalSoClient,
        repository: writeRepository,
        transformManager,
        summaryTransformManager,
        telemetry,
        username,
        basePath,
      } = await prepareWrite({ install: true });

      const createSLO = new CreateSLO(
        scopedClient,
        writeRepository,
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
      const {
        scopedClusterClient: scopedClient,
        repository: writeRepository,
        transformManager,
        summaryTransformManager,
        telemetry,
        username,
        basePath,
      } = await prepareWrite({ install: true });

      const updateSLO = new UpdateSLO(
        writeRepository,
        transformManager,
        summaryTransformManager,
        scopedClient,
        logger,
        spaceId,
        basePath,
        username,
        telemetry
      );

      return await updateSLO.execute(sloId, params);
    },

    delete: async (sloId: string) => {
      const {
        scopedClusterClient: scopedClient,
        repository: writeRepository,
        transformManager,
        summaryTransformManager,
        rulesClient,
        telemetry,
      } = await prepareWrite({ install: false });

      const deleteSLO = new DeleteSLO(
        writeRepository,
        transformManager,
        summaryTransformManager,
        scopedClient,
        rulesClient,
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
