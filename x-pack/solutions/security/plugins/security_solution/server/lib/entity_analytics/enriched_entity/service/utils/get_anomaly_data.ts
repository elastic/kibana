/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  ElasticsearchClient,
  IUiSettingsClient,
  Logger,
  KibanaRequest,
  SavedObjectsClientContract,
} from '@kbn/core/server';
import type { Entity } from '@kbn/entity-store/common';
import type { MlPluginSetup, MlSummaryJob } from '@kbn/ml-plugin/server';
import { euid, getBuiltInEntityDefinition } from '@kbn/entity-store/common/euid_helpers';
import type { MitreAttackDataClient } from '@kbn/mitre-attack-plugin/server';

import type { entity_analytics_types_EntityType as EntityType } from '@kbn/security-solution-entity-analytics-common';
import type { ExperimentalFeatures } from '../../../../../../common';
import type { EntityAnalyticsRoutesDeps } from '../../../types';
import { getThreshold } from '../../../../../../common/utils/ml';
import { isSecurityJob } from '../../../../../../common/machine_learning/is_security_job';
import { DEFAULT_ANOMALY_SCORE } from '../../../../../../common/constants';
import { getEntityAnomalies } from '../../../anomaly_summary';

type Ml = EntityAnalyticsRoutesDeps['ml'];

export interface AnomalyRecord {
  source: Record<string, unknown>;
  job?: {
    name: string;
    description?: string;
  };
}

interface GetAnomalyDataOptions {
  entities: Entity[];
  esClient: ElasticsearchClient;
  experimentalFeatures: ExperimentalFeatures;
  fromDate: number;
  toDate: number;
  logger: Logger;
  mitreDataClient?: MitreAttackDataClient;
  ml: Ml;
  request: KibanaRequest;
  soClient: SavedObjectsClientContract;
  uiSettingsClient: IUiSettingsClient;
}

const getSecurityJobIds = async (
  ml: MlPluginSetup,
  soClient: SavedObjectsClientContract,
  request: KibanaRequest
): Promise<{
  securityJobIds: string[];
  jobMetaById: Record<string, { name: string; description: string }>;
}> => {
  const jobs: MlSummaryJob[] = await ml.jobServiceProvider(request, soClient).jobsSummary();
  const securityJobIds = jobs.filter(isSecurityJob).map((j) => j.id);

  const jobMetaById = jobs.reduce<Record<string, { name: string; description: string }>>(
    (acc, job) => {
      acc[job.id] = {
        name: job.customSettings?.security_app_display_name ?? job.id,
        description: job.description,
      };
      return acc;
    },
    {}
  );

  return { securityJobIds, jobMetaById };
};

type GetAnomalyDataFromApiOpts = Omit<
  GetAnomalyDataOptions,
  'experimentalFeatures' | 'spaceId' | 'uiSettingsClient'
>;
const getAnomalyDataFromApi = async ({
  entities,
  esClient,
  fromDate,
  logger,
  mitreDataClient,
  ml,
  request,
  soClient,
  toDate,
}: GetAnomalyDataFromApiOpts): Promise<AnomalyRecord[][]> => {
  if (!ml) {
    return entities.map(() => []);
  }

  const { jobMetaById } = await getSecurityJobIds(ml, soClient, request);

  return Promise.all(
    entities.map(async (entityRecord) => {
      const entityIdentifier = entityRecord?.entity?.id;
      const entityType = entityRecord?.entity?.EngineMetadata?.Type as EntityType | undefined;
      if (!entityIdentifier || !entityType) {
        return [];
      }

      const anomaliesWithBaseline = await getEntityAnomalies({
        entityIds: [entityIdentifier],
        entityType,
        entityRecords: [entityRecord],
        esClient,
        logger,
        fromMs: fromDate,
        mitreDataClient,
        ml,
        toMs: toDate,
        request,
        soClient,
      });

      return anomaliesWithBaseline.anomalies.map((anomaly) => ({
        source: anomaly,
        job: jobMetaById[anomaly.jobId],
      }));
    })
  );
};

type GetAnomalyDataFromMlOpts = Omit<
  GetAnomalyDataOptions,
  'esClient' | 'experimentalFeatures' | 'logger' | 'spaceId'
>;
const getAnomalyDataFromMl = async ({
  entities,
  fromDate,
  ml,
  request,
  soClient,
  toDate,
  uiSettingsClient,
}: GetAnomalyDataFromMlOpts) => {
  if (!ml) {
    return entities.map(() => []);
  }

  const { securityJobIds, jobMetaById } = await getSecurityJobIds(ml, soClient, request);
  const { getAnomaliesTableData } = ml.resultsServiceProvider(request, soClient);
  const anomalyScore = await uiSettingsClient.get<number>(DEFAULT_ANOMALY_SCORE);

  return Promise.all(
    entities.map(async (entity) => {
      const entityIdentifier = entity?.entity?.id;
      const entityType = entity?.entity?.EngineMetadata?.Type as EntityType | undefined;
      if (!entityIdentifier || !entityType) {
        return [];
      }

      const euidEntityFilter = euid.dsl.getEuidFilterBasedOnDocument(
        getBuiltInEntityDefinition(entityType),
        entity
      );
      if (!euidEntityFilter) {
        return [];
      }

      const anomaliesData = await getAnomaliesTableData(
        securityJobIds,
        [],
        [],
        'auto',
        [{ min: getThreshold(anomalyScore, -1) }],
        fromDate,
        toDate,
        Intl.DateTimeFormat().resolvedOptions().timeZone,
        500,
        10,
        { bool: { filter: [euidEntityFilter] } }
      );

      return anomaliesData.anomalies.map((anomaly) => ({
        source: anomaly.source,
        job: jobMetaById[anomaly.jobId],
      }));
    })
  );
};

export const getAnomalyData = async ({
  entities,
  esClient,
  experimentalFeatures,
  fromDate,
  toDate,
  logger,
  mitreDataClient,
  ml,
  request,
  soClient,
  uiSettingsClient,
}: GetAnomalyDataOptions): Promise<AnomalyRecord[][]> => {
  if (entities.length === 0) {
    return [];
  }

  try {
    return await (experimentalFeatures.entityAnalyticsAnomalyDetails
      ? getAnomalyDataFromApi({
          entities,
          esClient,
          fromDate,
          logger,
          mitreDataClient,
          ml,
          request,
          soClient,
          toDate,
        })
      : getAnomalyDataFromMl({
          entities,
          fromDate,
          ml,
          request,
          soClient,
          toDate,
          uiSettingsClient,
        }));
  } catch (error) {
    logger.error(
      `Failed to get anomaly data: ${error instanceof Error ? error.message : String(error)}`
    );
    return entities.map(() => []);
  }
};
