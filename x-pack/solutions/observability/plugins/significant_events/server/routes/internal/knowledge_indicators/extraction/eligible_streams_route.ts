/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import {
  OBSERVABILITY_NIGHTSHIFT_CONTINUOUS_ONBOARDING_ENABLED,
  OBSERVABILITY_NIGHTSHIFT_CONTINUOUS_ONBOARDING_INTERVAL_HOURS,
} from '@kbn/management-settings-ids';
import { MAX_ID_LENGTH } from '@kbn/significant-events-schema';
import { NIGHTSHIFT_API_PRIVILEGES } from '@kbn/nightshift-shared';
import { createServerRoute } from '../../../create_server_route';
import { assertSignificantEventsAccess } from '../../../utils/assert_significant_events_access';
import {
  DEFAULT_EXTRACTION_INTERVAL_HOURS,
  MAX_SCHEDULED_STREAMS,
} from '../../../../../common/constants';
import { StatusError } from '../../../../lib/errors/status_error';
import { FeatureNotEnabledError } from '../../../../lib/errors/feature_not_enabled_error';
import {
  classifySources,
  type SourceCandidate,
  type SourceClassificationResult,
} from './classify_sources';
import { parseError } from '../../../../lib/streams/parse_error';
import { MS_PER_DAY } from '../../../../lib/significant_events/features/iteration_state';
import { findOnboardingBlocker } from '../../../../lib/significant_events/onboarding/find_onboarding_blocker';
import { reconcileSourceCatalog } from '../reconcile_source_catalog';
import { selectSupportedCandidates, type UnsupportedSource } from './select_supported_candidates';

const DEFAULT_LOOKBACK_HOURS = 24;
const MILLISECONDS_PER_HOUR = 3_600_000;

export interface EligibleStreamsResponse {
  candidates: Array<SourceCandidate & { sourceRevision: string }>;
  alreadyRunning: SourceClassificationResult['alreadyRunning'];
  upToDate: SourceCandidate[];
  /** Probed candidates left out because they cannot be onboarded for now, with the reason. */
  unsupported: UnsupportedSource[];
  skipped: SourceCandidate[];
  disabled: SourceClassificationResult['disabled'];
  settings: {
    enabled: boolean;
    intervalHours: number;
  };
  timeRange: {
    from: string;
    to: string;
  };
}

const NumberFromString = z
  .string()
  .max(MAX_ID_LENGTH)
  .optional()
  .transform((value) => {
    if (value === undefined) return undefined;
    const trimmed = value.trim();
    if (trimmed === '') {
      return undefined;
    }
    return Number(trimmed);
  });

const eligibleStreamsRoute = createServerRoute({
  endpoint: 'GET /internal/streams/_extraction/_eligible',
  options: {
    access: 'internal',
    summary: 'List sources eligible for KI extraction',
    description:
      'Classifies sources into eligible candidates, already-running, up-to-date, unsupported, skipped, and disabled buckets based on extraction settings, workflow execution state, and whether the source has something to sample.',
  },
  security: {
    authz: {
      requiredPrivileges: [NIGHTSHIFT_API_PRIVILEGES.manage],
    },
  },
  params: lazySchema(() =>
    z.object({
      query: z
        .object({
          maxScheduledStreams: NumberFromString.pipe(z.number().int().positive().optional()),
          extractionIntervalHours: NumberFromString.pipe(z.number().min(0).optional()),
          lookbackHours: NumberFromString.pipe(z.number().positive().optional()),
        })
        .optional(),
    })
  ),
  handler: async ({
    params,
    request,
    getScopedClients,
    server,
    logger,
    workflowClients,
    maintenanceService,
  }): Promise<EligibleStreamsResponse> => {
    const { streamsKIsOnboardingClient } = workflowClients;
    if (!streamsKIsOnboardingClient) {
      throw new FeatureNotEnabledError('Workflows management is not available');
    }

    const {
      sourcesClient,
      streamDataEsClient,
      uiSettingsClient,
      licensing,
      getKnowledgeIndicatorClient,
      sourceKnowledgeState,
      scheduleSourceOnboarding,
      getDetectionClient,
    } = await getScopedClients({ request });

    await assertSignificantEventsAccess({ server, licensing });

    const query = params?.query ?? {};

    const enabled = await uiSettingsClient.get<boolean>(
      OBSERVABILITY_NIGHTSHIFT_CONTINUOUS_ONBOARDING_ENABLED
    );

    if (!enabled) {
      throw new StatusError('Continuous KI extraction is disabled', 400);
    }

    const intervalHoursSetting = await uiSettingsClient.get<number>(
      OBSERVABILITY_NIGHTSHIFT_CONTINUOUS_ONBOARDING_INTERVAL_HOURS
    );

    const maxStreams = query.maxScheduledStreams ?? MAX_SCHEDULED_STREAMS;
    const lookbackHours = query.lookbackHours ?? DEFAULT_LOOKBACK_HOURS;

    const now = Date.now();
    const start = now - lookbackHours * MILLISECONDS_PER_HOUR;
    const eligibleLogger = logger.get('continuous_onboarding', 'eligible');

    const kiClient = await getKnowledgeIndicatorClient();
    const { sources } = await reconcileSourceCatalog({
      sourcesClient,
      kiClient,
      sourceKnowledgeState,
      // Declining leaves the revision unscheduled, so a later sweep tries again. The window is
      // the one `scheduleSourceOnboarding` gives the run, not this route's lookback.
      scheduleSourceOnboarding: async (source) => {
        const blocker = await findOnboardingBlocker({
          index: source.view_name,
          start: now - MS_PER_DAY,
          end: now,
          esClient: streamDataEsClient,
          logger: eligibleLogger,
        });
        if (blocker) {
          eligibleLogger.debug(
            () => `Not scheduling onboarding of source ${source.id}: ${blocker.reason}`
          );
          return false;
        }
        return scheduleSourceOnboarding(source);
      },
      getDetectionClient,
      maxScheduled: maxStreams,
      onboardingClient: streamsKIsOnboardingClient,
      maintenanceService,
      request,
    });
    const executions = await streamsKIsOnboardingClient.getRecentExecutions(request);

    const intervalHours =
      query.extractionIntervalHours ?? intervalHoursSetting ?? DEFAULT_EXTRACTION_INTERVAL_HOURS;

    const { alreadyRunning, candidates, upToDate, disabled } = classifySources({
      sources,
      executions,
      intervalHours,
    });

    const availableSlots = Math.max(0, maxStreams - alreadyRunning.length);
    const { toSchedule, skipped, unsupported } = await selectSupportedCandidates({
      candidates,
      availableSlots,
      viewNames: new Map(sources.map(({ id, view_name: viewName }) => [id, viewName])),
      timeRange: { start, end: now },
      esClient: streamDataEsClient,
      logger: eligibleLogger,
    });

    // A source left out gets no run, so no keep-alive; the interval cutoff matches a run's cadence.
    const lastRefreshedBefore = new Date(now - intervalHours * MILLISECONDS_PER_HOUR).toISOString();
    await Promise.all(
      unsupported.map(({ sourceId }) =>
        kiClient
          .keepAlivePersistentIndicators(sourceId, { lastRefreshedBefore })
          .catch((error) =>
            eligibleLogger.warn(
              `Could not keep alive the knowledge indicators of source ${sourceId}: ${
                parseError(error).message
              }`
            )
          )
      )
    );

    const revisions = new Map(sources.map((source) => [source.id, source.esql_updated_at]));
    return {
      candidates: toSchedule.map((candidate) => {
        const sourceRevision = revisions.get(candidate.sourceId);
        if (sourceRevision === undefined) {
          throw new Error(`Missing query revision for source ${candidate.sourceId}`);
        }
        return { ...candidate, sourceRevision };
      }),
      alreadyRunning,
      upToDate,
      unsupported,
      skipped,
      disabled,
      settings: {
        enabled,
        intervalHours: intervalHoursSetting ?? DEFAULT_EXTRACTION_INTERVAL_HOURS,
      },
      timeRange: {
        from: new Date(start).toISOString(),
        to: new Date(now).toISOString(),
      },
    };
  },
});

export const internalKIEligibleStreamsRoutes = {
  ...eligibleStreamsRoute,
};
