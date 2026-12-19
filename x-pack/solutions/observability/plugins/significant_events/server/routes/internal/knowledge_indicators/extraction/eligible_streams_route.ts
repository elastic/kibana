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
import { FeatureNotEnabledError } from '../../../../lib/errors/feature_not_enabled_error';
import {
  classifySources,
  type SourceCandidate,
  type SourceClassificationResult,
} from './classify_sources';
import { reconcileSourceCatalog } from '../reconcile_source_catalog';
import { selectSupportedCandidates, type UnsupportedSource } from './select_supported_candidates';

const DEFAULT_LOOKBACK_HOURS = 24;

export interface EligibleStreamsResponse {
  candidates: Array<SourceCandidate & { sourceRevision: string }>;
  alreadyRunning: SourceClassificationResult['alreadyRunning'];
  upToDate: SourceCandidate[];
  /** Probed candidates left out because feature identification could not sample them. */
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
      'Classifies sources into eligible candidates, already-running, up-to-date, unsupported, skipped, and disabled buckets based on extraction settings, workflow execution state, and whether the source can be sampled. While continuous onboarding is off in the space, every bucket is empty and, unless the space is paused, the schedule of its onboarding workflow is stopped.',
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
    continuousOnboardingWorkflowService,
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

    // Settings are cached per Kibana node, so an "off" can be behind a change another node
    // just made. The off branch below disables the workflow, so "off" is read again from the
    // stored settings before the route acts on it. The settings client answers a read that
    // failed on an unavailable Elasticsearch with no stored values at all, which also looks
    // like "off". A stored settings document always holds some value, so that answer is
    // reported as unreadable instead.
    const readContinuousOnboardingSetting = async (): Promise<'on' | 'off' | 'unreadable'> => {
      if (
        await uiSettingsClient.get<boolean>(OBSERVABILITY_NIGHTSHIFT_CONTINUOUS_ONBOARDING_ENABLED)
      ) {
        return 'on';
      }
      const stored = await uiSettingsClient.getUserProvided<boolean>(true);
      if (stored[OBSERVABILITY_NIGHTSHIFT_CONTINUOUS_ONBOARDING_ENABLED]?.userValue === true) {
        return 'on';
      }
      const wasRead = Object.values(stored).some(({ isOverridden }) => !isOverridden);
      return wasRead ? 'off' : 'unreadable';
    };
    const continuousOnboarding = await readContinuousOnboardingSetting();
    const intervalHoursSetting = await uiSettingsClient.get<number>(
      OBSERVABILITY_NIGHTSHIFT_CONTINUOUS_ONBOARDING_INTERVAL_HOURS
    );

    const maxStreams = query.maxScheduledStreams ?? MAX_SCHEDULED_STREAMS;
    const lookbackHours = query.lookbackHours ?? DEFAULT_LOOKBACK_HOURS;

    if (continuousOnboarding !== 'on') {
      // The continuous onboarding workflow calls this route, so a call with the setting off
      // means the workflow outlived its setting. Stop its schedule and let this run end with
      // nothing to do, instead of failing on every run. Running executions are left alone:
      // the caller is one of them. A paused space is skipped because Pause and Resume own the
      // workflow there, and Resume re-enables it just before it writes the setting back.
      const stopWorkflowSchedule = async (): Promise<void> => {
        if (continuousOnboarding === 'unreadable') {
          throw new Error('the stored settings could not be read');
        }
        if ((await maintenanceService.getState({ request })) === 'paused') {
          return;
        }
        await continuousOnboardingWorkflowService?.ensureWorkflow({
          enabled: false,
          request,
          spaceId: request.spaceId,
          skipExecutionDrain: true,
        });
      };
      await stopWorkflowSchedule().catch((error) =>
        logger.warn(
          `Continuous KI onboarding reads as off in space ${request.spaceId} but its workflow was not disabled: ${error}`
        )
      );

      const now = Date.now();
      return {
        candidates: [],
        alreadyRunning: [],
        upToDate: [],
        unsupported: [],
        skipped: [],
        disabled: [],
        settings: {
          enabled: false,
          intervalHours: intervalHoursSetting ?? DEFAULT_EXTRACTION_INTERVAL_HOURS,
        },
        timeRange: {
          from: new Date(now - lookbackHours * 3_600_000).toISOString(),
          to: new Date(now).toISOString(),
        },
      };
    }

    const kiClient = await getKnowledgeIndicatorClient();
    const { sources } = await reconcileSourceCatalog({
      sourcesClient,
      kiClient,
      sourceKnowledgeState,
      scheduleSourceOnboarding,
      getDetectionClient,
      maxScheduled: maxStreams,
      onboardingClient: streamsKIsOnboardingClient,
      maintenanceService,
      request,
      logger,
    });
    const executions = await streamsKIsOnboardingClient.getRecentExecutions(request);

    const intervalHours =
      query.extractionIntervalHours ?? intervalHoursSetting ?? DEFAULT_EXTRACTION_INTERVAL_HOURS;

    const { alreadyRunning, candidates, upToDate, disabled } = classifySources({
      sources,
      executions,
      intervalHours,
    });

    const now = Date.now();
    const start = now - lookbackHours * 3_600_000;

    const availableSlots = Math.max(0, maxStreams - alreadyRunning.length);
    const { toSchedule, skipped, unsupported } = await selectSupportedCandidates({
      candidates,
      availableSlots,
      viewNames: new Map(sources.map(({ id, view_name: viewName }) => [id, viewName])),
      window: { start, end: now },
      esClient: streamDataEsClient,
      logger: logger.get('continuous_onboarding', 'eligible'),
    });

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
        enabled: true,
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
