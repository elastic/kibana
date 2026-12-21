/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { union } from 'lodash';
import type { KibanaRequest, Logger } from '@kbn/core/server';
import type { NightshiftSource } from '@kbn/nightshift-shared';
import type {
  SourceChangeEvent,
  SourceChangeListener,
  SourcesClient,
} from '@kbn/nightshift-sources-plugin/server';
import { TaskAlreadyRunningError } from '@kbn/task-manager-plugin/server';
import { ExecutionStatus, isTerminalStatus } from '@kbn/workflows';
import type { WorkflowExecutionListItemDto } from '@kbn/workflows';
import { nightshiftSpaceGate } from '../../../lib/assert_nightshift_space';
import type { SignificantEventsMaintenanceState } from '../../../../common/maintenance/state_machine';
import type { SignificantEventsMaintenanceService } from '../../../lib/maintenance/maintenance_service';
import type { DetectionClient } from '../../../lib/significant_events/detections/detection_client';
import type { KnowledgeIndicatorClient } from '../../../lib/knowledge_indicators/knowledge_indicator_client/knowledge_indicator_client';
import {
  parseSourceFromKiConcurrencyKey,
  type ISourceRunIdentity,
} from '../../../lib/workflows/onboarding_workflow_client';
import { listAllSources } from '../../utils/list_all_sources';
import type {
  SourceKnowledgeState,
  SourceKnowledgeStateClient,
} from '../../../lib/knowledge_indicators/source_knowledge_state';
import { StatusError } from '../../../lib/errors/status_error';

const ONBOARDING_RESERVATION_MS = 5 * 60_000;

interface OnboardingClient {
  cancelBySource: (args: ISourceRunIdentity & { request: KibanaRequest }) => Promise<unknown>;
  getNonTerminalExecutions?: (args: {
    request: KibanaRequest;
  }) => Promise<WorkflowExecutionListItemDto[]>;
  getLatestExecution?: (
    args: ISourceRunIdentity & { request: KibanaRequest }
  ) => Promise<WorkflowExecutionListItemDto | undefined>;
  isFullOnboardingRun?: (args: { id: string; request: KibanaRequest }) => Promise<boolean>;
}

type CatalogKiClient = Pick<
  KnowledgeIndicatorClient,
  | 'setSourceRulesEnabled'
  | 'findSourceIdsWithOwnedRules'
  | 'findSourceIdsWithRulesInState'
  | 'getSourceIdsToReconcile'
  | 'deleteOwnedRules'
  | 'deleteAllQueries'
  | 'deleteIndicators'
>;

/** The `processed_by` of the markers written for the detections of a deleted source. */
export const SOURCE_DELETED_PROCESSED_BY = 'source-deleted';

type DetectionRetirementClient = Pick<DetectionClient, 'markSourceDetectionsProcessed'>;

/**
 * Marks the unprocessed detections of a deleted source as processed. Deleting a source keeps its
 * detections, and the discovery batch keeps offering them: the agent would write events for a
 * source that is gone, and the whole write is rejected for the unknown source.
 */
export async function retireSourceDetections({
  sourceId,
  getDetectionClient,
}: {
  sourceId: string;
  getDetectionClient?: () => Promise<DetectionRetirementClient>;
}): Promise<void> {
  if (!getDetectionClient) {
    return;
  }
  const detectionClient = await getDetectionClient();
  await detectionClient.markSourceDetectionsProcessed({
    sourceId,
    processedBy: SOURCE_DELETED_PROCESSED_BY,
  });
}

/**
 * Drops the owned rules, queries and knowledge indicators of a source id. Onboarding runs, the view
 * and the saved object are left alone. The reconcile calls it for ids that left the catalog, and
 * `resetSourceKnowledge` or `retireDeletedSource` after cancelling the source's run.
 */
export async function retireSourceKnowledge({
  sourceId,
  kiClient,
}: {
  sourceId: string;
  kiClient: Pick<CatalogKiClient, 'deleteOwnedRules' | 'deleteAllQueries' | 'deleteIndicators'>;
}): Promise<void> {
  await kiClient.deleteOwnedRules(sourceId);
  await kiClient.deleteAllQueries(sourceId);
  await kiClient.deleteIndicators(sourceId);
}

/**
 * Cancels the source's onboarding run, then runs `cleanup` even when the cancel fails: skipping it
 * would leave a deleted or disabled source's rules firing. A cancel error is rethrown after the
 * cleanup, so callers still log it.
 */
async function cancelOnboardingThen({
  onboardingClient,
  source,
  request,
  cleanup,
}: {
  onboardingClient?: Pick<OnboardingClient, 'cancelBySource'>;
  source: Pick<NightshiftSource, 'id' | 'slug'>;
  request: KibanaRequest;
  cleanup: () => Promise<void>;
}): Promise<void> {
  let cancelError: unknown;
  try {
    // Cancel first: a run left going could write indicators or rules back after the cleanup.
    await onboardingClient?.cancelBySource({
      sourceId: source.id,
      sourceSlug: source.slug,
      request,
    });
  } catch (error) {
    cancelError = error;
  }
  // A `finally` would let a cleanup failure replace the cancel error the callers log.
  await cleanup();
  if (cancelError !== undefined) {
    throw cancelError;
  }
}

/**
 * Cancels the source's onboarding run, then drops its owned rules, queries and knowledge
 * indicators, even when the cancel fails. Runs when a source's knowledge is reset; the view and the
 * saved object are left to the caller.
 */
export async function resetSourceKnowledge({
  source,
  kiClient,
  onboardingClient,
  request,
}: {
  source: Pick<NightshiftSource, 'id' | 'slug'>;
  kiClient: Pick<CatalogKiClient, 'deleteOwnedRules' | 'deleteAllQueries' | 'deleteIndicators'>;
  onboardingClient?: Pick<OnboardingClient, 'cancelBySource'>;
  request: KibanaRequest;
}): Promise<void> {
  await cancelOnboardingThen({
    onboardingClient,
    source,
    request,
    cleanup: () => retireSourceKnowledge({ sourceId: source.id, kiClient }),
  });
}

/** Like `resetSourceKnowledge`, for a deleted source: its knowledge state object is deleted too. */
export async function retireDeletedSource({
  source,
  kiClient,
  onboardingClient,
  sourceKnowledgeState,
  request,
}: {
  source: Pick<NightshiftSource, 'id' | 'slug'>;
  kiClient: Pick<CatalogKiClient, 'deleteOwnedRules' | 'deleteAllQueries' | 'deleteIndicators'>;
  onboardingClient?: Pick<OnboardingClient, 'cancelBySource'>;
  sourceKnowledgeState: SourceKnowledgeStateClient;
  request: KibanaRequest;
}): Promise<void> {
  await cancelOnboardingThen({
    onboardingClient,
    source,
    request,
    cleanup: () =>
      sourceKnowledgeState.retire({
        sourceId: source.id,
        run: () => retireSourceKnowledge({ sourceId: source.id, kiClient }),
      }),
  });
}

/** Invalidates an unapplied query revision and defers onboarding until reconciliation finishes. */
export async function reconcileSourceRevision({
  source,
  sourcesClient,
  kiClient,
  onboardingClient,
  sourceKnowledgeState,
  scheduleSourceOnboarding,
  request,
}: {
  source: NightshiftSource;
  sourcesClient: SourcesClient;
  kiClient: CatalogKiClient;
  onboardingClient?: OnboardingClient;
  sourceKnowledgeState: SourceKnowledgeStateClient;
  scheduleSourceOnboarding?: (source: NightshiftSource) => Promise<boolean>;
  request: KibanaRequest;
}): Promise<(() => Promise<void>) | undefined> {
  let latestExecutionPromise: Promise<WorkflowExecutionListItemDto | undefined> | undefined;
  // A reset cancels the runs of the previous query, and a run cancelled this way stays listed as
  // going until it winds down, so it must not pass for a run onboarding the new query.
  let cancelledRunsOfPreviousRevision = false;
  const loadLatestExecution = ({
    id: sourceId,
    slug: sourceSlug,
  }: Pick<NightshiftSource, 'id' | 'slug'>): Promise<WorkflowExecutionListItemDto | undefined> => {
    latestExecutionPromise ??=
      onboardingClient?.getLatestExecution?.({
        sourceId,
        sourceSlug,
        request,
      }) ?? Promise.resolve(undefined);
    return latestExecutionPromise;
  };
  const sourceToSchedule = await sourceKnowledgeState.runExclusive({
    sourceId: source.id,
    run: async (state, checkpoint) => {
      // Another edit may have committed while this event was waiting for a write to finish.
      const { source: current } = await sourcesClient.get(source.id);
      const isRevisionChanged = state.revision !== current.esql_updated_at;
      if (isRevisionChanged) {
        // Every writer establishes the checkpoint before persisting knowledge, so an absent
        // checkpoint means there is no previous revision to clean up.
        if (state.revision !== undefined) {
          cancelledRunsOfPreviousRevision = true;
          await resetSourceKnowledge({ source: current, kiClient, onboardingClient, request });
        }
        await checkpoint({
          revision: current.esql_updated_at,
          onboardingScheduled: false,
          onboardingReservedAt: null,
        });
      }
      if (!current.enabled) {
        return;
      }
      return isRevisionChanged ||
        !(await isOnboardingScheduled(state, () => loadLatestExecution(current)))
        ? current
        : undefined;
    },
  });
  if (!sourceToSchedule || !scheduleSourceOnboarding) {
    return;
  }

  return async () => {
    // Before waiting: a run of this revision that is still going would otherwise fail this step
    // until it ends, then leave a second run to be scheduled for the same query.
    const latestRun = cancelledRunsOfPreviousRevision
      ? undefined
      : await loadLatestExecution(sourceToSchedule);
    // A bulk action can start a run of one step only, which does not onboard the source.
    if (
      latestRun &&
      isRunOfRevision(latestRun, sourceToSchedule.esql_updated_at) &&
      (await onboardingClient?.isFullOnboardingRun?.({ id: latestRun.id, request }))
    ) {
      // Recorded as the reservation only once it completed, so later runs (a denied one, say)
      // cannot make the source look unscheduled again. A run that is going may still fail or be
      // cancelled, and a reservation would then keep the query from ever being onboarded: it is
      // looked at again on the next reconcile instead.
      if (latestRun.status === ExecutionStatus.COMPLETED) {
        await recordRunOfRevision({
          source: sourceToSchedule,
          sourceKnowledgeState,
          startedAt: Date.parse(latestRun.startedAt),
        });
      }
      return;
    }
    const runningSources = await loadRunningSources(onboardingClient, request);
    if (runningSources.has(sourceToSchedule.id)) {
      throw new StatusError('Waiting for the previous onboarding execution to finish', 409);
    }
    const reservedAt = Date.now();
    const reserved = await sourceKnowledgeState.runExclusive({
      sourceId: sourceToSchedule.id,
      run: async (state, checkpoint) => {
        if (
          state.revision !== sourceToSchedule.esql_updated_at ||
          (await isOnboardingScheduled(state, () => loadLatestExecution(sourceToSchedule)))
        ) {
          return false;
        }
        await checkpoint({ onboardingReservedAt: reservedAt });
        return true;
      },
    });
    if (!reserved) {
      return;
    }

    try {
      if (await scheduleSourceOnboarding(sourceToSchedule)) {
        return;
      }
    } catch (error) {
      await clearOnboardingReservation({
        source: sourceToSchedule,
        sourceKnowledgeState,
        reservedAt,
      });
      throw error;
    }
    await clearOnboardingReservation({
      source: sourceToSchedule,
      sourceKnowledgeState,
      reservedAt,
    });
  };
}

const recordRunOfRevision = async ({
  source,
  sourceKnowledgeState,
  startedAt,
}: {
  source: NightshiftSource;
  sourceKnowledgeState: SourceKnowledgeStateClient;
  startedAt: number;
}): Promise<void> => {
  await sourceKnowledgeState.runExclusive({
    sourceId: source.id,
    run: async (state, checkpoint) => {
      const hasReservation =
        state.onboardingReservedAt !== undefined && state.onboardingReservedAt !== null;
      if (state.revision === source.esql_updated_at && !hasReservation) {
        await checkpoint({ onboardingReservedAt: startedAt });
      }
    },
  });
};

const clearOnboardingReservation = async ({
  source,
  sourceKnowledgeState,
  reservedAt,
}: {
  source: NightshiftSource;
  sourceKnowledgeState: SourceKnowledgeStateClient;
  reservedAt: number;
}): Promise<void> => {
  await sourceKnowledgeState.runExclusive({
    sourceId: source.id,
    run: async (state, checkpoint) => {
      if (state.revision === source.esql_updated_at && state.onboardingReservedAt === reservedAt) {
        await checkpoint({ onboardingReservedAt: null });
      }
    },
  });
};

/**
 * Whether a run is onboarding the current query, or did: it started at or after the revision of the
 * source query and is going or completed. A cancelled or failed run onboarded nothing, so it does
 * not count. Continuous onboarding starts runs without a reservation, so the knowledge state alone
 * cannot tell. A revision that is not a date never matches.
 */
const isRunOfRevision = (
  execution: Pick<WorkflowExecutionListItemDto, 'startedAt' | 'status'> | undefined,
  revision: string
): boolean =>
  execution !== undefined &&
  (execution.status === ExecutionStatus.COMPLETED || !isTerminalStatus(execution.status)) &&
  Date.parse(execution.startedAt) >= Date.parse(revision);

const isOnboardingScheduled = async (
  state: {
    onboardingScheduled?: boolean;
    onboardingReservedAt?: number | null;
  },
  loadLatestExecution: () => Promise<WorkflowExecutionListItemDto | undefined>
): Promise<boolean> => {
  if (state.onboardingScheduled) {
    return true;
  }
  const { onboardingReservedAt } = state;
  if (onboardingReservedAt === undefined || onboardingReservedAt === null) {
    return false;
  }
  if (Date.now() - onboardingReservedAt < ONBOARDING_RESERVATION_MS) {
    return true;
  }
  const latestExecution = await loadLatestExecution();
  const latestStartedAt = latestExecution?.startedAt
    ? Date.parse(latestExecution.startedAt)
    : Number.NaN;
  return latestStartedAt >= onboardingReservedAt;
};

/**
 * Whether `reconcileSourceRevision` has anything to do for a source, decided from a state read
 * without its lease: the query changed since the checkpoint, there is no checkpoint, or an enabled
 * source still needs onboarding. The locked path checks again, so a stale read only moves the
 * work to the next sweep.
 */
const needsRevisionReconcile = async ({
  source,
  state,
  canSchedule,
  onboardingClient,
  request,
}: {
  source: NightshiftSource;
  state: SourceKnowledgeState | undefined;
  canSchedule: boolean;
  onboardingClient?: OnboardingClient;
  request: KibanaRequest;
}): Promise<boolean> => {
  if (state?.revision !== source.esql_updated_at) {
    return true;
  }
  if (!source.enabled || !canSchedule) {
    return false;
  }
  return !(await isOnboardingScheduled(state, async () =>
    onboardingClient?.getLatestExecution?.({
      sourceId: source.id,
      sourceSlug: source.slug,
      request,
    })
  ));
};

/**
 * The sources that own a rule in the wrong state: on for a disabled source, or off for an enabled
 * one while maintenance is not paused (a pause keeps those rules off on purpose). If the rule
 * states cannot be read, every source that owns rules is returned, so it is toggled as before.
 */
const findSourceIdsWithMisalignedRules = async ({
  sources,
  ownedRuleSourceIds,
  maintenanceState,
  kiClient,
  logger,
}: {
  sources: NightshiftSource[];
  ownedRuleSourceIds: Set<string>;
  maintenanceState: SignificantEventsMaintenanceState;
  kiClient: Pick<CatalogKiClient, 'findSourceIdsWithRulesInState'>;
  logger: Logger;
}): Promise<Set<string>> => {
  const owners = sources.filter(({ id }) => ownedRuleSourceIds.has(id));
  const disabledIds = owners.filter(({ enabled }) => !enabled).map(({ id }) => id);
  const enabledIds =
    maintenanceState === 'paused'
      ? []
      : owners.filter(({ enabled }) => enabled).map(({ id }) => id);
  try {
    const [withRulesOn, withRulesOff] = await Promise.all([
      kiClient.findSourceIdsWithRulesInState(disabledIds, true),
      kiClient.findSourceIdsWithRulesInState(enabledIds, false),
    ]);
    return new Set([...withRulesOn, ...withRulesOff]);
  } catch (error) {
    logger.warn(
      `Could not read the rule states of the sources, so every source that owns rules has them toggled: ${error}`
    );
    return new Set(owners.map(({ id }) => id));
  }
};

/**
 * Applies the enabled flag of one source to its onboarding and owned rules. A disabled source has
 * its run cancelled, then its rules disabled even when the cancel fails; an enabled one gets its
 * rules back unless maintenance is paused.
 */
export async function applySourceEnabled({
  source,
  kiClient,
  onboardingClient,
  getMaintenanceState,
  request,
  skipCancel = false,
  skipRuleToggle = false,
  sourceKnowledgeState,
}: {
  source: Pick<NightshiftSource, 'id' | 'slug' | 'enabled'>;
  kiClient: Pick<CatalogKiClient, 'setSourceRulesEnabled'>;
  onboardingClient?: Pick<OnboardingClient, 'cancelBySource'>;
  /** Read only when the source is enabled: a failed read must not stop a disable. */
  getMaintenanceState: () => Promise<SignificantEventsMaintenanceState>;
  request: KibanaRequest;
  /** The reconcile knows which runs are going and skips the cancel; the listener does not, so it cancels. */
  skipCancel?: boolean;
  /** The reconcile knows which sources' rules are out of line and skips the others; the listener does not, so it toggles. */
  skipRuleToggle?: boolean;
  sourceKnowledgeState?: SourceKnowledgeStateClient;
}): Promise<void> {
  if (sourceKnowledgeState) {
    // Cancel before waiting for the lease: a run holding it keeps writing until it is cancelled,
    // so cancelling inside the lease could wait on the very run it is meant to stop.
    let cancelError: unknown;
    if (!source.enabled && !skipCancel) {
      try {
        await onboardingClient?.cancelBySource({
          sourceId: source.id,
          sourceSlug: source.slug,
          request,
        });
      } catch (error) {
        cancelError = error;
      }
    }
    // The cancel already ran above, so the lease would only guard a rule toggle. Without one,
    // taking it costs a read and two writes for nothing.
    if (!skipRuleToggle) {
      await sourceKnowledgeState.runExclusive({
        sourceId: source.id,
        run: () =>
          applySourceEnabled({
            source,
            kiClient,
            onboardingClient,
            getMaintenanceState,
            request,
            skipCancel: true,
            skipRuleToggle,
          }),
      });
    }
    if (cancelError !== undefined) {
      throw cancelError;
    }
    return;
  }
  if (!source.enabled) {
    await cancelOnboardingThen({
      onboardingClient: skipCancel ? undefined : onboardingClient,
      source,
      request,
      cleanup: async () => {
        if (!skipRuleToggle) {
          await kiClient.setSourceRulesEnabled(source.id, false);
        }
      },
    });
    return;
  }
  // While paused, rules stay off. After a resume, only the rules the pause disabled come back,
  // so a source enabled in between gets its rules from the next catalog reconcile.
  if (!skipRuleToggle && (await getMaintenanceState()) !== 'paused') {
    await kiClient.setSourceRulesEnabled(source.id, true);
  }
}

/** Queues source changes and enables periodic recovery independently so either can survive a failure. */
/** A delete, or an update that disables the source: changes that only take work down. */
const isSourceTeardown = (event: SourceChangeEvent): boolean =>
  event.type === 'deleted' || (event.type === 'updated' && !event.source.enabled);

export const createSourceChangeListener =
  ({
    enqueueReconciliation,
    ensurePeriodicReconciliation,
    syncContinuousOnboarding,
    syncScheduledDiscovery,
  }: {
    enqueueReconciliation: (args: {
      sourceId: string;
      sourceSlug: string;
      request: KibanaRequest;
    }) => Promise<void>;
    ensurePeriodicReconciliation: (request: KibanaRequest) => Promise<void>;
    syncContinuousOnboarding: (event: SourceChangeEvent) => Promise<void>;
    syncScheduledDiscovery: (event: SourceChangeEvent) => Promise<void>;
  }): SourceChangeListener =>
  async (event) => {
    // Outside a space Nightshift runs in, only a teardown goes through: it retires the source's
    // rules and disables onboarding, so a space set up while the multi-space flag was on can still
    // be taken down after it is turned off. Anything that would enable work there is skipped. The
    // source routes refuse other spaces already; this also covers a write made through
    // `getSourcesClient()`.
    const supportedSpace = await nightshiftSpaceGate.isSupportedSpace(event.request.spaceId);
    if (!supportedSpace && !isSourceTeardown(event)) {
      return;
    }
    if (
      event.type === 'updated' &&
      event.previous.esql_updated_at === event.source.esql_updated_at &&
      event.previous.enabled === event.source.enabled
    ) {
      return;
    }
    const results = await Promise.allSettled([
      enqueueReconciliation({
        sourceId: event.source.id,
        sourceSlug: event.source.slug,
        request: event.request,
      }),
      // Periodic repair enables a workflow, so a teardown outside a Nightshift space leaves it out.
      supportedSpace ? ensurePeriodicReconciliation(event.request) : Promise.resolve(),
      syncContinuousOnboarding(event),
      syncScheduledDiscovery(event),
    ]);
    const failures = results.flatMap((result) =>
      result.status === 'rejected' ? [result.reason] : []
    );
    if (failures.length > 0) {
      throw failures.length === 1
        ? failures[0]
        : new AggregateError(failures, 'Failed to schedule source reconciliation');
    }
  };

/**
 * Aligns owned rules and onboarding with the source catalog of the request space.
 * A disabled source with a running onboarding execution has that run cancelled
 * before its owned rules are disabled.
 * Enabled sources that own rules have those rules enabled, unless maintenance is paused.
 * A running execution whose slug has no catalog row is cancelled. Executions are
 * keyed by slug and live in the request space, so they are matched against this
 * space's catalog only.
 * Ids that still have knowledge indicators, owned rules or a knowledge state object but
 * no catalog row are then retired.
 * The knowledge states and rule states are read first, without leases, so a source with
 * nothing to do takes no lease and a sweep where nothing changed writes nothing.
 */
export async function reconcileSourceCatalog({
  sourcesClient,
  kiClient,
  onboardingClient,
  maintenanceService,
  request,
  sourceKnowledgeState,
  scheduleSourceOnboarding,
  maxScheduled,
  getDetectionClient,
  logger,
}: {
  sourcesClient: SourcesClient;
  kiClient: CatalogKiClient;
  onboardingClient?: OnboardingClient;
  sourceKnowledgeState?: SourceKnowledgeStateClient;
  /** Reads the detections of ids that left the catalog, so they are marked processed as well. */
  getDetectionClient?: () => Promise<DetectionRetirementClient>;
  scheduleSourceOnboarding?: (source: NightshiftSource) => Promise<boolean>;
  /**
   * Caps concurrent onboarding runs for this sweep, counting the runs already going. Without it a
   * source with no checkpoint is scheduled here regardless of the continuous onboarding limit.
   */
  maxScheduled?: number;
  maintenanceService: Pick<SignificantEventsMaintenanceService, 'getState'>;
  request: KibanaRequest;
  /** Reports a failed state read, after which the sweep falls back to taking every lease. */
  logger: Logger;
}): Promise<{ sources: NightshiftSource[]; reconcileIds: string[] }> {
  // Listed before the catalog, so a source created during the sweep can't pass for an orphan.
  const stateSourceIds = await sourceKnowledgeState?.listSourceIds();
  const [sources, ownedRuleIds, maintenanceState, runningSources] = await Promise.all([
    listAllSources(sourcesClient),
    kiClient.findSourceIdsWithOwnedRules(),
    maintenanceService.getState({ request }),
    loadRunningSources(onboardingClient, request),
  ]);
  let remainingSlots =
    maxScheduled === undefined ? Infinity : Math.max(0, maxScheduled - runningSources.size);
  // Once the budget is spent the scheduler declines, which leaves the source unscheduled so the
  // next sweep picks it up.
  const scheduleWithinBudget = scheduleSourceOnboarding
    ? async (source: NightshiftSource): Promise<boolean> => {
        if (remainingSlots <= 0) {
          return false;
        }
        const scheduled = await scheduleSourceOnboarding(source);
        if (scheduled) {
          remainingSlots -= 1;
        }
        return scheduled;
      }
    : undefined;
  const catalogIds = new Set(sources.map((source) => source.id));
  const ownedRuleSourceIds = new Set(ownedRuleIds);
  // Read without the leases, so a sweep where nothing changed writes nothing. If the read fails,
  // every source takes the locked path, as if none had a state object.
  const [states, misalignedRuleSourceIds] = await Promise.all([
    sourceKnowledgeState?.getStates([...catalogIds]).catch((error) => {
      logger.warn(
        `Could not read the knowledge states of the sources, so every source takes its lease: ${error}`
      );
      return new Map<string, SourceKnowledgeState>();
    }),
    // Only these sources need their rules toggled, so only they take the second lease.
    findSourceIdsWithMisalignedRules({
      sources,
      ownedRuleSourceIds,
      maintenanceState,
      kiClient,
      logger,
    }),
  ]);

  // One failing source must not leave the others' rules firing or skip the steps below, so
  // failures are collected and thrown once everything else ran.
  const failures: unknown[] = [];
  for (const source of sources) {
    try {
      let scheduleOnboarding: (() => Promise<void>) | undefined;
      if (
        sourceKnowledgeState &&
        (await needsRevisionReconcile({
          source,
          state: states?.get(source.id),
          canSchedule: scheduleWithinBudget !== undefined,
          onboardingClient,
          request,
        }))
      ) {
        scheduleOnboarding = await reconcileSourceRevision({
          source,
          sourcesClient,
          kiClient,
          onboardingClient,
          sourceKnowledgeState,
          scheduleSourceOnboarding: scheduleWithinBudget,
          request,
        });
      }
      await applySourceEnabled({
        source,
        kiClient,
        onboardingClient,
        getMaintenanceState: () => Promise.resolve(maintenanceState),
        request,
        sourceKnowledgeState,
        skipCancel: !runningSources.has(source.id),
        skipRuleToggle: !misalignedRuleSourceIds.has(source.id),
      });
      await scheduleOnboarding?.();
    } catch (error) {
      if (!isRetryableConflict(error)) {
        failures.push(error);
      }
    }
  }

  // Cancel before retiring: a run left going could write indicators or rules back for a
  // source that is gone. A run that fails to cancel does not stop the retire; the next reconcile
  // cancels and retires again.
  if (onboardingClient) {
    for (const [runningSourceId, runningSource] of runningSources) {
      if (catalogIds.has(runningSourceId)) {
        continue;
      }
      try {
        await onboardingClient.cancelBySource({ ...runningSource, request });
      } catch (error) {
        if (!isRetryableConflict(error)) {
          failures.push(error);
        }
      }
    }
  }

  const reconcileIds = await kiClient.getSourceIdsToReconcile();
  const survivingReconcileIds = reconcileIds.filter((sourceId) => catalogIds.has(sourceId));
  // A state object outlives its source when the cleanup of the deleted source failed or when it
  // was created before deletion cleaned it up, and no indicator or rule leads the sweep to it.
  for (const sourceId of union(reconcileIds, stateSourceIds)) {
    if (catalogIds.has(sourceId)) {
      continue;
    }
    try {
      // Detections first: the rules and indicators removed below are how a later sweep finds this
      // id, so a failed marker write must leave them in place for the retry.
      await retireSourceDetections({ sourceId, getDetectionClient });
      if (sourceKnowledgeState) {
        await sourceKnowledgeState.retire({
          sourceId,
          run: () => retireSourceKnowledge({ sourceId, kiClient }),
        });
      } else {
        await retireSourceKnowledge({ sourceId, kiClient });
      }
    } catch (error) {
      if (!isRetryableConflict(error)) {
        failures.push(error);
      }
    }
  }

  if (failures.length > 0) {
    throw failures.length === 1
      ? failures[0]
      : new AggregateError(failures, 'Failed to align several sources with the catalog');
  }

  return { sources, reconcileIds: survivingReconcileIds };
}

/**
 * A 409, or a Task Manager task that is already running, means a held lease or a cancelled run
 * still winding down, which the next sweep retries. An aggregate is retryable only when every
 * error in it is.
 */
export const isRetryableConflict = (error: unknown): boolean =>
  error instanceof AggregateError
    ? error.errors.every(isRetryableConflict)
    : (error instanceof StatusError && error.statusCode === 409) ||
      error instanceof TaskAlreadyRunningError;

/** The sources with a run going, by source id. A run carries the slug its source had at the time. */
async function loadRunningSources(
  onboardingClient: OnboardingClient | undefined,
  request: KibanaRequest
): Promise<Map<string, ISourceRunIdentity>> {
  const executions = (await onboardingClient?.getNonTerminalExecutions?.({ request })) ?? [];
  const runningSources = new Map<string, ISourceRunIdentity>();
  for (const execution of executions) {
    if (!execution.concurrencyGroupKey) {
      continue;
    }
    const identity = parseSourceFromKiConcurrencyKey(execution.concurrencyGroupKey);
    if (identity) {
      runningSources.set(identity.sourceId, identity);
    }
  }
  return runningSources;
}
