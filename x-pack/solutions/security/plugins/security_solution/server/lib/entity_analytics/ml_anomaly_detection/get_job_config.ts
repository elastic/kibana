/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger, SavedObjectsClientContract } from '@kbn/core/server';
import type { MlDetector, QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import type { MlPluginSetup } from '@kbn/ml-plugin/server';
import type { ModuleJob } from '@kbn/ml-common-types/modules';
import type { MitreAttackDataClient } from '@kbn/mitre-attack-plugin/server';
import { parseDuration } from '@kbn/alerting-plugin/common/parse_duration';
import { resolveMitreBuckets } from '../../detection_engine/mitre/resolve_mitre_buckets';

export interface JobConfig {
  sourceIndex: string[];
  datafeedQuery: QueryDslQueryContainer;
  detectors: MlDetector[];
  bucketSpanMs: number;
  jobName: string | null;
  threatTactics: string[];
  threatTechniques: string[];
  hasThreatTactics: boolean;
}

interface JobCustomSettings {
  security_app_display_name?: string;
  threat_tactics?: string[];
  threat_techniques?: string[];
}

interface GetJobConfigOpts {
  /** Security jobs from the ML module definitions, as returned by `getSecurityMlModuleJobs`. */
  securityModuleJobs: ModuleJob[];
  logger: Logger;
  ml: MlPluginSetup;
  request: KibanaRequest;
  soClient: SavedObjectsClientContract;
  mitreDataClient?: MitreAttackDataClient;
}

/**
 * Live jobs keep whatever custom_settings they were created with, since job setup
 * only ever creates (never updates) a job that already exists. For jobs whose live
 * custom_settings has no threat_tactics, fall back to the module definitions shipped
 * with the ML plugin, which always reflect the current package version.
 */
const resolveCustomSettings = (
  liveCustomSettings: JobCustomSettings | undefined,
  moduleCustomSettings: JobCustomSettings | undefined
): JobCustomSettings => {
  if (liveCustomSettings && Array.isArray(liveCustomSettings.threat_tactics)) {
    return liveCustomSettings;
  }
  return moduleCustomSettings ?? liveCustomSettings ?? {};
};

interface MitreNameMaps {
  tacticNameById: Map<string, string>;
  techniqueNameById: Map<string, string>;
}

/** How long managed MITRE names are reused before they are read again. */
export const MITRE_NAME_MAPS_TTL_MS = 5 * 60 * 1000;

// Managed MITRE data is only written at Kibana start from the bundled artifact, so its
// id-to-name maps are reused for a short time instead of being read on every request.
const managedMitreNameMapsCache = new WeakMap<
  MitreAttackDataClient,
  { nameMaps: MitreNameMaps; expiresAt: number }
>();

const getMitreNameMaps = async ({
  mitreDataClient,
  logger,
}: Pick<GetJobConfigOpts, 'mitreDataClient' | 'logger'>): Promise<MitreNameMaps> => {
  const cached = mitreDataClient && managedMitreNameMapsCache.get(mitreDataClient);
  if (cached && cached.expiresAt > Date.now()) return cached.nameMaps;

  try {
    // ML job custom settings carry ATT&CK ids only.
    const { tactics, techniques, subtechniques } = await resolveMitreBuckets(
      mitreDataClient,
      'enterprise'
    );
    const nameMaps: MitreNameMaps = {
      tacticNameById: new Map(tactics.map(({ id, name }) => [id, name])),
      techniqueNameById: new Map(
        [...techniques, ...subtechniques].map(({ id, name }) => [id, name])
      ),
    };

    // Only populate on successful read
    if (
      mitreDataClient &&
      nameMaps.tacticNameById.size > 0 &&
      mitreDataClient.getStatus().status === 'ready'
    ) {
      managedMitreNameMapsCache.set(mitreDataClient, {
        nameMaps,
        expiresAt: Date.now() + MITRE_NAME_MAPS_TTL_MS,
      });
    }

    return nameMaps;
  } catch (err) {
    logger.debug(
      `Failed to resolve MITRE buckets; job names will fall back to raw IDs: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
    return { tacticNameById: new Map(), techniqueNameById: new Map() };
  }
};

// Each job is looked up by id, so an installed job is found whatever its groups are. The
// lookups share one provider, so ML capabilities are resolved once per request.
const getInstalledJobs = async ({
  jobIds,
  logger,
  ml,
  request,
  soClient,
}: Pick<GetJobConfigOpts, 'logger' | 'ml' | 'request' | 'soClient'> & { jobIds: string[] }) => {
  const anomalyDetectors = ml.anomalyDetectorsProvider(request, soClient);
  const jobsSettled = await Promise.allSettled(
    jobIds.map(async (jobId) => {
      const { jobs = [] } = await anomalyDetectors.jobs(jobId);
      return jobs;
    })
  );

  return jobsSettled.flatMap((settled) => {
    if (settled.status === 'fulfilled') return settled.value;

    // A job that is not installed in the current space is rejected as not found.
    logger.debug(
      `Failed to fetch job config: ${
        settled.reason instanceof Error ? settled.reason.message : String(settled.reason)
      }`
    );
    return [];
  });
};

export const getJobConfig = async ({
  securityModuleJobs,
  logger,
  ml,
  request,
  soClient,
  mitreDataClient,
}: GetJobConfigOpts): Promise<Map<string, JobConfig>> => {
  const result = new Map<string, JobConfig>();
  if (!securityModuleJobs.length) return result;

  try {
    // The caller's module jobs are reused here, so the modules are listed once per request.
    const moduleCustomSettingsByJobId = new Map(
      securityModuleJobs.map(({ id, config }) => [
        id,
        config.custom_settings as JobCustomSettings | undefined,
      ])
    );
    const jobs = await getInstalledJobs({
      jobIds: [...moduleCustomSettingsByJobId.keys()],
      logger,
      ml,
      request,
      soClient,
    });
    if (!jobs.length) return result;

    const { tacticNameById, techniqueNameById } = await getMitreNameMaps({
      mitreDataClient,
      logger,
    });

    for (const job of jobs) {
      const bucketSpanStr = job.analysis_config?.bucket_span;
      let bucketSpanMs = 60 * 60 * 1000; // default to 1h
      if (typeof bucketSpanStr === 'string') {
        try {
          bucketSpanMs = parseDuration(bucketSpanStr);
        } catch {
          logger.warn(`Invalid bucket_span "${bucketSpanStr}" for job ${job.job_id}`);
        }
      }

      const customSettings = resolveCustomSettings(
        job.custom_settings as JobCustomSettings | undefined,
        moduleCustomSettingsByJobId.get(job.job_id)
      );
      const threatTactics = Array.isArray(customSettings.threat_tactics)
        ? customSettings.threat_tactics
        : [];

      result.set(job.job_id, {
        sourceIndex: (job.datafeed_config?.indices ?? []) as string[],
        datafeedQuery: (job.datafeed_config?.query as QueryDslQueryContainer) ?? { match_all: {} },
        detectors: job.analysis_config?.detectors ?? [],
        bucketSpanMs,
        jobName: customSettings.security_app_display_name ?? null,
        threatTactics: threatTactics.map((id) => tacticNameById.get(id) ?? id),
        threatTechniques: (customSettings.threat_techniques ?? []).map(
          (id) => techniqueNameById.get(id) ?? id
        ),
        hasThreatTactics: Array.isArray(customSettings.threat_tactics),
      });
    }
  } catch (err) {
    logger.error(`Error fetching job configs: ${err instanceof Error ? err.message : String(err)}`);
  }

  return result;
};
