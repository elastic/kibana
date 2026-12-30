/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import type { SpaceId } from '@kbn/core-spaces-common';
import type {
  SignificantEventsMaintenanceFailure,
  SignificantEventsMaintenanceStatus,
  SignificantEventsMaintenanceSummary,
} from '../../../common/maintenance/types';
import {
  DEFAULT_MAINTENANCE_STATE,
  type SignificantEventsMaintenanceState,
} from '../../../common/maintenance/state_machine';
import {
  MAINTENANCE_FEATURE_FLAG_ACTOR,
  MAINTENANCE_REASSERT_ACTOR,
} from '../../../common/maintenance/actors';
import type { GetScopedClients } from '../../routes/types';
import { listAllSources } from '../../routes/utils/list_all_sources';
import type { SignificantEventsServer } from '../../types';
import { ruleIdsFromQueryLinks } from '../knowledge_indicators/rule_ids_from_query_links';
import type { SignificantEventsMaintenanceStateAttributes } from './saved_object';
import {
  createFeatureSettingsController,
  requestForSpace,
  hasPausedSettings,
  isContinuousOnboardingWorkflowId,
  isScheduledDiscoveryWorkflowId,
  shouldRestoreSettingsBackedWorkflow,
} from './feature_settings';
import {
  createDiscoveryHandover,
  normalizeHandover,
  type DiscoveryHandover,
} from './discovery_handover';
import type { MaintenanceWorkflowTarget } from './managed_workflow_targets';
import { createResetRunner } from './reset_maintenance';
import type { MaintenanceAccess } from './maintenance_access';
import type { InternalRuleBackedRules } from './internal_rule_backed_rules';
import { createMaintenanceSystemRequest } from './system_request';
import { toMessage } from './to_message';
import { logFailures } from './log_failures';
import { runRulesInBatches, setV2RulesEnabled, type RulesToggleResult } from './rules';
import { requireAllSpaceIds } from './spaces';
import { runForEachSpace, throwSpaceFailures } from './run_for_each_space';
import {
  EXECUTIONS_CANCELLED_NOT_COUNTED,
  buildPausedIntent,
  createMaintenanceStateStore,
  emptySummary,
  normalizeState,
  normalizeSummary,
  type LoadedMaintenanceState,
  type MaintenanceRuleTarget,
} from './state_store';
import { reEnableWorkflow, sweepWorkflows, mergeTargets, targetKey } from './workflows';

/**
 * `mode` is how the snapshot is treated, not where the pause came from: `pause` records a
 * fresh restore snapshot, as the caller or as the system (the flag-off pause is a system
 * `pause`); `reassert` re-applies an existing pause after a workflow reinstall without
 * touching the snapshot, and always runs as the system.
 */
type PauseRun = { mode: 'pause'; access: MaintenanceAccess } | { mode: 'reassert' };

export type { InternalRuleBackedRules } from './internal_rule_backed_rules';

/**
 * Pauses and resumes the Significant Events background activity of one space from
 * a single synchronous call each. Pause is a control-plane action: it issues workflow
 * cancellations and disables directly from the request handler rather than
 * enqueuing a workflow execution, so it takes effect immediately instead of
 * queuing behind the very executions it is meant to stop. Both operations are
 * idempotent and persist the resulting state (and a summary) for the UI.
 *
 * The state lives in one saved object per space: the caller's space is the only
 * one that is read or written, and a space without a document is enabled.
 *
 * Calling pause while already paused re-sweeps disable/cancel so partial
 * failures (or out-of-band re-enables) can be retried without a resume cycle.
 */
export interface SignificantEventsMaintenanceService {
  /** Read the persisted maintenance state of the caller's space plus live feature-toggle values (for the UI). */
  getStatus(params: { request: KibanaRequest }): Promise<SignificantEventsMaintenanceStatus>;
  /** Read only the persisted maintenance state of the caller's space (no feature-settings I/O). */
  getState(params: { request: KibanaRequest }): Promise<SignificantEventsMaintenanceState>;
  /**
   * While paused, forget that continuous onboarding should resume. Used when the last source is
   * deleted so Resume cannot restore a setting that no longer matches the source catalog.
   */
  clearContinuousOnboardingRestore(params: { request: KibanaRequest }): Promise<void>;
  /**
   * While paused, forget that scheduled discovery should resume. Used when the last source is
   * deleted so Resume cannot restore a setting that no longer matches the source catalog.
   */
  clearScheduledDiscoveryRestore(params: { request: KibanaRequest }): Promise<void>;
  /**
   * In the caller's space only: disable the per-space managed workflows, cancel
   * in-flight executions (including those of the shared workflows), turn off
   * continuous/scheduled Settings toggles (recording which were on), and disable
   * the alerting rules backing knowledge indicator queries. The shared workflows
   * stay enabled, since they belong to every space. Resume restores only
   * previously-enabled settings and their workflows. Safe to call again while
   * already paused: retries failed targets.
   */
  pause(params: {
    request: KibanaRequest;
    updatedBy?: string;
  }): Promise<SignificantEventsMaintenanceSummary>;
  /**
   * Pause because the Nightshift feature flag was turned off, recorded as
   * `MAINTENANCE_FEATURE_FLAG_ACTOR`. Same sweep and restore snapshot as `pause`,
   * but without a user: each existing space is paused through its own document
   * with internal clients, and rules are disabled as the internal Kibana user.
   * Spaces that are already paused are left alone. When several Kibana nodes call
   * it at once, only the node that claims a space's paused state sweeps that space.
   */
  pauseOnFlagOff(): Promise<void>;
  /**
   * In the caller's space only: re-enable workflows/rules pause recorded, and
   * restore only the Settings toggles that were enabled before pause. Always
   * flips the space to `enabled` (best-effort; no compensating rollback). Targets
   * and Settings that fail to re-enable stay in the snapshot so a later Resume can
   * retry them even after the space is already reported as enabled.
   */
  resume(params: {
    request: KibanaRequest;
    updatedBy?: string;
  }): Promise<SignificantEventsMaintenanceSummary>;
  /**
   * Clear the current space's KIs, queries, backing rules and detections, then return
   * it to enabled with feature settings off. Other spaces, shared streams, sources,
   * investigations and rule-event history are preserved. An abort before cleanup
   * rolls back reset's pause and sweep; completed deletions are never rolled back.
   */
  reset(params: {
    request: KibanaRequest;
    updatedBy?: string;
  }): Promise<SignificantEventsMaintenanceSummary>;
  /**
   * After a managed-workflow install/reinstall (e.g. feature-flag flip), re-apply
   * the pause in every space whose document is paused: disable its per-space
   * workflows, cancel their executions, keep the Settings toggles off, and merge
   * any newly disabled workflows into the snapshot. Runs without a user request,
   * so it uses internal clients, rules included. Spaces that are not paused are
   * left alone. It also turns Discovery off again in every space it was retired in.
   */
  reassertPause(): Promise<void>;
  /**
   * Whether Discovery was handed over to the detection engine in the caller's space (retiring,
   * retired or purged), so nothing may turn scheduled discovery back on there. Temporary.
   */
  isDiscoveryRetired(params: { request: KibanaRequest }): Promise<boolean>;
  /**
   * Retires Discovery in a space so only the detection engine watches it: turns off the space's
   * scheduled detection and review workflows, its scheduled discovery toggle and the rules behind
   * its knowledge indicator queries, as the system. Temporary, like the rest of the handover.
   */
  retireDiscovery(params: { spaceId: SpaceId }): Promise<DiscoveryHandover>;
  /**
   * Deletes what `retireDiscovery` turned off. Rules are deleted as the caller. Throws
   * `DiscoveryNotRetiredError` unless the space is retired. Temporary.
   */
  purgeDiscovery(params: { request: KibanaRequest; spaceId: SpaceId }): Promise<DiscoveryHandover>;
}

export const createSignificantEventsMaintenanceService = ({
  logger,
  server,
  getScopedClients,
  internalRuleBackedRules,
  uninstallScheduledDiscovery,
}: {
  logger: Logger;
  server: SignificantEventsServer;
  getScopedClients: GetScopedClients;
  internalRuleBackedRules: InternalRuleBackedRules;
  /** Uninstalls a space's scheduled detection and review workflows, for the Discovery purge. */
  uninstallScheduledDiscovery: (spaceId: SpaceId) => Promise<void>;
}): SignificantEventsMaintenanceService => {
  const log = logger.get('significant-events-maintenance');
  const featureSettings = createFeatureSettingsController({ server, getScopedClients });
  const {
    readVersionedState,
    readState,
    claimPausedIntent,
    writeState,
    writeHandover,
    deleteState,
  } = createMaintenanceStateStore(server);
  const discoveryHandover = createDiscoveryHandover({
    log: logger.get('discovery-handover'),
    store: { readState, readVersionedState, writeHandover },
    getManagementApi: () => server.workflowsManagement?.management,
    featureSettings,
    internalRuleBackedRules,
    uninstallScheduledDiscovery,
    getRulesClient: async (request, spaceId) => {
      const { getSignificantEventsAlertingContext } = await getScopedClients({
        request: requestForSpace(request, spaceId),
      });
      return (await getSignificantEventsAlertingContext()).alertingV2RulesClient;
    },
  });

  // Serialize pause/resume/reassert on this Kibana node so concurrent callers
  // cannot interleave sweeps and overwrites. Cross-node races on one space still rely on
  // last-write-wins of that space's SO; different spaces are different documents.
  let transitionChain: Promise<unknown> = Promise.resolve();
  const withTransitionLock = async <T>(run: () => Promise<T>): Promise<T> => {
    const next = transitionChain.then(run, run);
    transitionChain = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  };

  /**
   * Persist `paused` as blocking intent for a space before any side effects so
   * guards fail closed even if a later write fails. Keeps the existing inventory
   * and summary; no-op when the space is already paused. Logs and rethrows on failure.
   */
  const persistPausedIntent = async ({
    spaceId,
    existing,
    actor,
    operation,
  }: {
    spaceId: SpaceId;
    existing: LoadedMaintenanceState | undefined;
    actor: string | undefined;
    operation: 'pause' | 'reassert' | 'reset';
  }): Promise<void> => {
    if (normalizeState(existing?.state) === 'paused') {
      return;
    }
    try {
      await writeState(spaceId, buildPausedIntent({ existing, actor }));
    } catch (writeError) {
      logFailures(
        log,
        `Significant Events ${operation} failed before sweep: could not persist paused intent: ${toMessage(
          writeError
        )}`,
        [
          {
            target: operation,
            spaceId,
            error: `Failed to persist pause intent: ${toMessage(writeError)}`,
          },
        ]
      );
      throw writeError;
    }
  };

  /** The rule ids backing KI queries and a way to disable them as the caller or the internal user. */
  const resolveBackedRules = async (
    request: KibanaRequest,
    access: MaintenanceAccess,
    spaceId: SpaceId
  ): Promise<{
    ruleIds: string[];
    disable: (ids: string[]) => Promise<RulesToggleResult | undefined>;
  }> => {
    switch (access) {
      case 'user': {
        const { getKnowledgeIndicatorClient, getSignificantEventsAlertingContext } =
          await getScopedClients({ request });
        const links = await (await getKnowledgeIndicatorClient()).getRuleBackedQueryLinks();
        return {
          ruleIds: ruleIdsFromQueryLinks(links),
          disable: async (ids) => {
            const { alertingV2RulesClient } = await getSignificantEventsAlertingContext();
            return alertingV2RulesClient
              ? setV2RulesEnabled(alertingV2RulesClient, ids, false)
              : undefined;
          },
        };
      }
      case 'system':
        return {
          ruleIds: await internalRuleBackedRules.listRuleIds(spaceId),
          disable: (ids) =>
            runRulesInBatches(ids, (chunk) =>
              internalRuleBackedRules.bulkDisableRules({ ids: chunk })
            ),
        };
      default: {
        const unhandledAccess: never = access;
        throw new Error(`Unhandled maintenance access: ${unhandledAccess}`);
      }
    }
  };

  const disableBackedRules = async (
    request: KibanaRequest,
    access: MaintenanceAccess,
    spaceId: SpaceId,
    failures: SignificantEventsMaintenanceFailure[]
  ): Promise<string[]> => {
    try {
      const backedRules = await resolveBackedRules(request, access, spaceId);
      const ruleIds = [...new Set(backedRules.ruleIds)];
      if (ruleIds.length === 0) {
        return [];
      }
      const result = await backedRules.disable(ruleIds);
      if (!result) {
        failures.push({ target: 'rules', error: 'Alerting v2 rules client is not available' });
        return [];
      }
      const { toggledIds, failures: ruleFailures } = result;
      failures.push(...ruleFailures);
      // Record only the rules we actually disabled, so resume re-enables exactly those.
      // Blanket re-enable on resume is intentional: if a user had manually disabled a
      // backed rule before pause, resume turns it back on (asymmetric with workflows,
      // which only record what pause itself disabled).
      return toggledIds;
    } catch (error) {
      failures.push({ target: 'rules', error: toMessage(error) });
      return [];
    }
  };

  /** Re-enable the recorded rules; returns failed ids and how many were toggled on. */
  const reEnableRules = async (
    request: KibanaRequest,
    ruleIds: string[],
    failures: SignificantEventsMaintenanceFailure[]
  ): Promise<{ failedIds: string[]; toggledCount: number }> => {
    if (ruleIds.length === 0) {
      return { failedIds: [], toggledCount: 0 };
    }
    try {
      const { getSignificantEventsAlertingContext, getKnowledgeIndicatorClient, sourcesClient } =
        await getScopedClients({ request });
      const { alertingV2RulesClient } = await getSignificantEventsAlertingContext();
      if (!alertingV2RulesClient) {
        failures.push({ target: 'rules', error: 'Alerting v2 rules client is not available' });
        // Keep every rule recorded so a later resume can retry them.
        return { failedIds: ruleIds, toggledCount: 0 };
      }
      // A source disabled before or during the pause keeps its rules off: its enabled flag owns
      // them now, and enabling the source turns them back on. They leave the record here.
      const [links, disabledSources] = await Promise.all([
        (await getKnowledgeIndicatorClient()).getRuleBackedQueryLinks(),
        listAllSources(sourcesClient, { enabled: false }),
      ]);
      const disabledSourceIds = new Set(disabledSources.map(({ id }) => id));
      const disabledSourceRuleIds = new Set(
        links.filter((link) => disabledSourceIds.has(link.source_id)).map((link) => link.rule_id)
      );
      const ruleIdsToEnable = ruleIds.filter((id) => !disabledSourceRuleIds.has(id));
      if (ruleIdsToEnable.length === 0) {
        return { failedIds: [], toggledCount: 0 };
      }
      const {
        toggledIds,
        failedIds,
        failures: ruleFailures,
      } = await setV2RulesEnabled(alertingV2RulesClient, ruleIdsToEnable, true);
      failures.push(...ruleFailures);
      return { failedIds, toggledCount: toggledIds.length };
    } catch (error) {
      failures.push({ target: 'rules', error: toMessage(error) });
      return { failedIds: ruleIds, toggledCount: 0 };
    }
  };

  /**
   * Disable + cancel the managed targets of one space, disable its backed rules, and
   * merge the result with the previous snapshot (so re-pause keeps earlier successes
   * and adds anything newly disabled).
   */
  const runPauseSweep = async ({
    request,
    access,
    spaceId,
    previousWorkflows,
    previousRules,
  }: {
    request: KibanaRequest;
    access: MaintenanceAccess;
    spaceId: SpaceId;
    previousWorkflows: MaintenanceWorkflowTarget[];
    previousRules: MaintenanceRuleTarget[];
  }): Promise<{
    disabledWorkflows: MaintenanceWorkflowTarget[];
    disabledRules: MaintenanceRuleTarget[];
    workflowsDisabledThisSweep: number;
    rulesDisabledThisSweep: number;
    failures: SignificantEventsMaintenanceFailure[];
  }> => {
    const failures: SignificantEventsMaintenanceFailure[] = [];
    const mgmt = server.workflowsManagement?.management;
    const newlyDisabled = await sweepWorkflows({ mgmt, spaceIds: [spaceId], request, failures });

    const newlyDisabledRules = (
      await disableBackedRules(requestForSpace(request, spaceId), access, spaceId, failures)
    ).map((id) => ({ id, spaceId }));
    const disabledRules = mergeTargets(previousRules, newlyDisabledRules);

    return {
      disabledWorkflows: mergeTargets(previousWorkflows, newlyDisabled),
      disabledRules,
      workflowsDisabledThisSweep: newlyDisabled.length,
      rulesDisabledThisSweep: newlyDisabledRules.length,
      failures,
    };
  };

  /**
   * Shared pause-persist path for `pause`, `pauseOnFlagOff`, and `reassertPause`,
   * for one space.
   *
   * Order:
   * 1. Persist `paused` (blocking intent) before side effects so guards fail closed
   *    even if the later sweep write fails.
   * 2. Sweep disable/cancel + turn Settings off.
   * 3. Persist the final snapshot (disabled targets, restore flags, summary).
   *
   * A final-write failure leaves the space paused with a possibly stale
   * snapshot; Pause again retries. For user pause, return a summary with the
   * snapshot failure recorded (partial success — intent already blocks activity).
   * Reassert still throws so workflow install cannot succeed while reassert fails.
   */
  const persistPause = async ({
    request,
    spaceId,
    existing,
    run,
    updatedBy,
  }: {
    request: KibanaRequest;
    spaceId: SpaceId;
    existing: LoadedMaintenanceState | undefined;
    run: PauseRun;
    updatedBy?: string;
  }): Promise<{
    summary: SignificantEventsMaintenanceSummary;
    sweep: Awaited<ReturnType<typeof runPauseSweep>>;
  }> => {
    const access: MaintenanceAccess = run.mode === 'reassert' ? 'system' : run.access;
    // A reassert keeps whoever paused the space; it only falls back to its own actor when the
    // document recorded none.
    const actor =
      run.mode === 'pause' ? updatedBy : (existing?.updatedBy ?? MAINTENANCE_REASSERT_ACTOR);

    // 1. Blocking intent first (skip when already paused — reassert/re-pause).
    await persistPausedIntent({ spaceId, existing, actor, operation: run.mode });

    // 2. Always re-sweep: a second pause while already paused retries targets that
    // failed (or were re-enabled out-of-band) instead of returning a stale summary.
    const sweep = await runPauseSweep({
      request,
      access,
      spaceId,
      previousWorkflows: existing?.disabledWorkflows ?? [],
      previousRules: existing?.disabledRules ?? [],
    });

    // Turn Settings off after the workflow sweep so a settings write failure
    // still leaves workflows stopped.
    let pausedSettings: SignificantEventsMaintenanceStateAttributes['pausedSettings'];
    let disabledWorkflows = sweep.disabledWorkflows;
    if (run.mode === 'pause') {
      const pausedFeatures = await featureSettings.pauseFeatureSettings({
        request,
        access,
        spaceIds: [spaceId],
        previous: existing?.pausedSettings,
        failures: sweep.failures,
      });
      pausedSettings = pausedFeatures.pausedSettings;
      // Only keep continuous documents that are legitimate restore records: those
      // the settings read confirmed were on (continuousOnboardingTargets), and
      // those already recorded from a prior pause (existing.disabledWorkflows).
      // Documents the sweep disabled by drift (enabled document, setting was never
      // on and no prior record) are dropped so Resume cannot write the setting to
      // true for a space that never had it on.
      const continuousTargetKeys = new Set([
        ...pausedFeatures.continuousOnboardingTargets.map(targetKey),
        ...(existing?.disabledWorkflows ?? [])
          .filter((w) => isContinuousOnboardingWorkflowId(w.id))
          .map(targetKey),
      ]);
      disabledWorkflows = mergeTargets(
        disabledWorkflows.filter(
          (w) => !isContinuousOnboardingWorkflowId(w.id) || continuousTargetKeys.has(targetKey(w))
        ),
        pausedFeatures.continuousOnboardingTargets
      );
    } else {
      await featureSettings.reassertFeatureSettingsOff({
        request,
        spaceIds: [spaceId],
        failures: sweep.failures,
      });
      // Re-assert does not change the restore snapshot.
      pausedSettings = existing?.pausedSettings;
    }

    // Snapshot lengths (not this-sweep deltas) so a clean re-pause still shows
    // how much is currently off. Cancel is best-effort via
    // cancelAllActiveWorkflowExecutions and does not return a count.
    const summary: SignificantEventsMaintenanceSummary = {
      state: 'paused',
      executionsCancelled: EXECUTIONS_CANCELLED_NOT_COUNTED,
      workflowsDisabled: disabledWorkflows.length,
      rulesDisabled: sweep.disabledRules.length,
      partialFailures: sweep.failures,
    };

    // 3. Final snapshot write.
    try {
      await writeState(spaceId, {
        state: 'paused',
        updatedAt: new Date().toISOString(),
        updatedBy: actor,
        disabledWorkflows,
        disabledRules: sweep.disabledRules,
        pausedSettings,
        lastSummary: summary,
      });
    } catch (writeError) {
      // Intent is already paused, so guards stay closed. Log the sweep outcome;
      // a later Pause retries the snapshot write.
      const snapshotFailure: SignificantEventsMaintenanceFailure = {
        target: run.mode,
        spaceId,
        error: `Failed to persist pause snapshot: ${toMessage(writeError)}`,
      };
      const failuresWithSnapshot = [...sweep.failures, snapshotFailure];
      logFailures(
        log,
        `Significant Events ${
          run.mode
        } snapshot persist failed after sweep (state remains paused): newly disabled ${
          sweep.workflowsDisabledThisSweep
        } workflow(s) / ${sweep.rulesDisabledThisSweep} rule(s), snapshot would have ${
          disabledWorkflows.length
        } workflow(s); write error: ${toMessage(writeError)}`,
        failuresWithSnapshot
      );
      // User pause: return partial success so the UI shows a warning and the user can pause
      // again. A system pause (flag-off, reassert) has no one to retry it, so it throws: the
      // caller reports the space, and a reassert fails the managed-workflow install.
      if (run.mode === 'pause' && access === 'user') {
        return {
          summary: { ...summary, partialFailures: failuresWithSnapshot },
          sweep: { ...sweep, failures: failuresWithSnapshot },
        };
      }
      throw writeError;
    }

    return { summary, sweep };
  };

  const runReset = createResetRunner({
    log,
    server,
    getScopedClients,
    featureSettings,
    store: { readState, writeState, deleteState },
    persistPausedIntent,
  });

  return {
    async getState({ request }) {
      return normalizeState((await readState(request.spaceId))?.state);
    },

    async clearContinuousOnboardingRestore({ request }) {
      return withTransitionLock(async () => {
        const { spaceId } = request;
        const existing = await readState(spaceId);
        if (!existing || normalizeState(existing.state) !== 'paused') {
          return;
        }

        const disabledWorkflows = existing.disabledWorkflows.filter(
          ({ id }) => !isContinuousOnboardingWorkflowId(id)
        );
        if (disabledWorkflows.length === existing.disabledWorkflows.length) {
          return;
        }

        await writeState(spaceId, {
          ...existing,
          disabledWorkflows,
          lastSummary: existing.lastSummary
            ? { ...existing.lastSummary, workflowsDisabled: disabledWorkflows.length }
            : undefined,
        });
      });
    },

    async clearScheduledDiscoveryRestore({ request }) {
      return withTransitionLock(async () => {
        const { spaceId } = request;
        const existing = await readState(spaceId);
        if (!existing || normalizeState(existing.state) !== 'paused') {
          return;
        }

        const pausedSettings = existing.pausedSettings;
        if (!pausedSettings) {
          return;
        }
        const scheduledDiscoveryEnabledSpaceIds =
          pausedSettings.scheduledDiscoveryEnabledSpaceIds.filter((id) => id !== spaceId);
        if (
          scheduledDiscoveryEnabledSpaceIds.length ===
          pausedSettings.scheduledDiscoveryEnabledSpaceIds.length
        ) {
          return;
        }

        await writeState(spaceId, {
          ...existing,
          pausedSettings: {
            ...pausedSettings,
            scheduledDiscoveryEnabledSpaceIds,
          },
        });
      });
    },

    async pause({ request, updatedBy }) {
      return withTransitionLock(async () => {
        const { spaceId } = request;
        const existing = await readState(spaceId);
        const { summary, sweep } = await persistPause({
          request,
          spaceId,
          existing,
          run: { mode: 'pause', access: 'user' },
          updatedBy,
        });

        logFailures(
          log,
          `Significant Events paused in space "${spaceId}": disabled ${summary.workflowsDisabled} workflow(s) and ${summary.rulesDisabled} rule(s) (this sweep: ${sweep.workflowsDisabledThisSweep}/${sweep.rulesDisabledThisSweep}), ${sweep.failures.length} failure(s)`,
          sweep.failures
        );
        return summary;
      });
    },

    async pauseOnFlagOff() {
      return withTransitionLock(async () => {
        const request = createMaintenanceSystemRequest();
        // Fails closed: a partial list would leave the missed spaces running with nothing to
        // retry them, so an enumeration error aborts the pause instead.
        const spaceIds = await requireAllSpaceIds(server);

        // A space that is already paused (e.g. by a user) keeps its own snapshot and must not
        // stop the others from being paused. Each space is claimed on its own document, so
        // several nodes can split the spaces between them, and a space is swept right after
        // its claim so a failure later in the list cannot strand it paused but unswept.
        const failures = await runForEachSpace({
          spaceIds,
          run: async (spaceId) => {
            const current = await readVersionedState(spaceId);
            if (normalizeState(current?.attributes.state) === 'paused') {
              return;
            }
            const claimed = await claimPausedIntent({
              spaceId,
              current,
              updatedBy: MAINTENANCE_FEATURE_FLAG_ACTOR,
            });
            if (!claimed) {
              log.debug(
                `Significant Events flag-off pause skipped space "${spaceId}": another node claimed it first`
              );
              return;
            }

            // `claimed` is already paused, so the intent write inside persistPause is a no-op
            // and this call only sweeps and records the snapshot.
            const { summary, sweep } = await persistPause({
              request,
              spaceId,
              existing: claimed,
              run: { mode: 'pause', access: 'system' },
              updatedBy: MAINTENANCE_FEATURE_FLAG_ACTOR,
            });

            logFailures(
              log,
              `Significant Events paused space "${spaceId}" because nightshift was turned off: disabled ${summary.workflowsDisabled} workflow(s) and ${summary.rulesDisabled} rule(s), ${sweep.failures.length} failure(s)`,
              sweep.failures
            );
          },
        });
        throwSpaceFailures({
          action: 'Significant Events flag-off pause',
          failures,
          hint: 'A space whose sweep failed stays paused with workflows possibly still enabled; the next workflow reinstall re-applies its pause, or Pause it manually',
        });
      });
    },

    async resume({ request, updatedBy }) {
      return withTransitionLock(async () => {
        const { spaceId } = request;
        const existing = await readState(spaceId);
        const currentState = normalizeState(existing?.state);
        // Once Discovery is retired in the space, Resume leaves its workflows, toggle and rules off.
        const isDiscoveryRetired = normalizeHandover(existing?.handover).state !== 'active';
        const recordedWorkflows = (existing?.disabledWorkflows ?? []).filter(
          ({ id }) => !isDiscoveryRetired || !isScheduledDiscoveryWorkflowId(id)
        );
        const recordedRules = isDiscoveryRetired ? [] : (existing?.disabledRules ?? []);
        const hasRetryInventory =
          recordedWorkflows.length > 0 ||
          recordedRules.length > 0 ||
          hasPausedSettings(existing?.pausedSettings);

        // Idempotent when fully enabled. Also accept a follow-up Resume while
        // already enabled if a prior partial resume left failed targets recorded.
        if (currentState !== 'paused' && !hasRetryInventory) {
          return emptySummary('enabled');
        }

        const failures: SignificantEventsMaintenanceFailure[] = [];
        const mgmt = server.workflowsManagement?.management;
        const pausedSettings =
          isDiscoveryRetired && existing?.pausedSettings
            ? { ...existing.pausedSettings, scheduledDiscoveryEnabledSpaceIds: [] }
            : existing?.pausedSettings;
        // First resume from paused gates settings-backed workflows. A retry of
        // leftover inventory already filtered those once — retry everything left.
        const isFirstResumeFromPaused = currentState === 'paused';
        const shouldAttemptWorkflow = (workflow: MaintenanceWorkflowTarget): boolean =>
          !isFirstResumeFromPaused || shouldRestoreSettingsBackedWorkflow(workflow, pausedSettings);

        // Best-effort restore: re-enable inventory, restore settings, then flip the
        // control plane to enabled. Partial failures are reported as warnings —
        // no compensating rollback (rollback can fail too). Failed targets stay
        // in the snapshot so a later Resume can retry them.
        let workflowsToggled = 0;
        const remainingWorkflows: MaintenanceWorkflowTarget[] = [];
        if (mgmt) {
          for (const workflow of recordedWorkflows) {
            if (!shouldAttemptWorkflow(workflow)) {
              continue;
            }
            const outcome = await reEnableWorkflow({ mgmt, workflow, request, failures });
            if (outcome === 'toggled') {
              workflowsToggled += 1;
            } else if (outcome === 'failed') {
              remainingWorkflows.push(workflow);
            }
            // A recorded continuous document is the restore record for its space
            // setting. It stays recorded until the setting write succeeds.
            if (
              (outcome === 'toggled' || outcome === 'already') &&
              isContinuousOnboardingWorkflowId(workflow.id) &&
              !(await featureSettings.restoreContinuousOnboarding({
                request,
                spaceId: workflow.spaceId,
                failures,
              }))
            ) {
              remainingWorkflows.push(workflow);
            }
          }
        } else {
          for (const workflow of recordedWorkflows) {
            if (shouldAttemptWorkflow(workflow)) {
              remainingWorkflows.push(workflow);
            }
          }
          if (remainingWorkflows.length > 0) {
            failures.push({
              target: 'workflows',
              error: 'Workflows management plugin is not available',
            });
          }
        }

        const restoredRules = await reEnableRules(
          requestForSpace(request, spaceId),
          recordedRules.map(({ id }) => id),
          failures
        );
        const remainingRules = restoredRules.failedIds.map((id) => ({ id, spaceId }));
        const rulesToggled = restoredRules.toggledCount;

        const remainingSettings = await featureSettings.resumeFeatureSettings({
          request,
          pausedSettings,
          failures,
        });

        const summary: SignificantEventsMaintenanceSummary = {
          state: 'enabled',
          executionsCancelled: EXECUTIONS_CANCELLED_NOT_COUNTED,
          workflowsDisabled: remainingWorkflows.length,
          rulesDisabled: remainingRules.length,
          partialFailures: failures,
        };

        try {
          await writeState(spaceId, {
            state: 'enabled',
            updatedAt: new Date().toISOString(),
            updatedBy,
            disabledWorkflows: remainingWorkflows,
            disabledRules: remainingRules,
            pausedSettings: remainingSettings,
            lastSummary: summary,
          });
        } catch (writeError) {
          failures.push({
            target: 'resume',
            error: `Failed to persist resume state: ${toMessage(writeError)}`,
          });
          logFailures(
            log,
            `Significant Events resume persist failed after best-effort re-enable: ${toMessage(
              writeError
            )}`,
            failures
          );
          throw writeError;
        }

        const message = `Significant Events resume completed in space "${spaceId}": toggled on ${workflowsToggled} workflow(s) and ${rulesToggled} rule(s), ${failures.length} failure(s); ${remainingWorkflows.length} workflow(s) / ${remainingRules.length} rule(s) still disabled`;
        if (failures.length === 0) {
          log.info(message);
        } else {
          logFailures(log, message, failures);
        }
        return summary;
      });
    },

    async reset(params) {
      return withTransitionLock(() => runReset(params));
    },

    async reassertPause() {
      return withTransitionLock(async () => {
        const request = createMaintenanceSystemRequest();
        // Fails closed, like the flag-off pause: a reinstall must not succeed while a
        // space it could not list keeps its freshly installed workflows enabled.
        const spaceIds = await requireAllSpaceIds(server);

        // Only the spaces whose document is paused, or whose Discovery is retired, are touched.
        // Every space is tried even when one fails, and the failures are thrown afterwards.
        const failures = await runForEachSpace({
          spaceIds,
          run: async (spaceId) => {
            const existing = await readState(spaceId);
            try {
              if (normalizeState(existing?.state) === 'paused') {
                const { summary, sweep } = await persistPause({
                  request,
                  spaceId,
                  existing,
                  run: { mode: 'reassert' },
                });

                if (sweep.workflowsDisabledThisSweep > 0 || summary.partialFailures.length > 0) {
                  logFailures(
                    log,
                    `Significant Events re-asserted pause in space "${spaceId}" after workflow install: disabled ${sweep.workflowsDisabledThisSweep} workflow(s), ${summary.partialFailures.length} failure(s)`,
                    summary.partialFailures
                  );
                }
              }
            } finally {
              // A failed pause reassert must not leave a retired space's Discovery running.
              await discoveryHandover.reassert(spaceId);
            }
          },
        });
        throwSpaceFailures({ action: 'Significant Events pause re-assert', failures });
      });
    },

    async isDiscoveryRetired({ request }) {
      return normalizeHandover((await readState(request.spaceId))?.handover).state !== 'active';
    },

    async retireDiscovery({ spaceId }) {
      return withTransitionLock(() => discoveryHandover.retire(spaceId));
    },

    async purgeDiscovery({ request, spaceId }) {
      return withTransitionLock(() => discoveryHandover.purge({ request, spaceId }));
    },

    async getStatus({ request }) {
      const existing = await readState(request.spaceId);
      const state = normalizeState(existing?.state);
      let featureSettingsStatus:
        | Awaited<ReturnType<typeof featureSettings.readFeatureSettingsStatus>>
        | undefined;
      let featureSettingsUnavailable = false;
      try {
        featureSettingsStatus = await featureSettings.readFeatureSettingsStatus(request);
      } catch (error) {
        featureSettingsUnavailable = true;
        log.warn(
          `Significant Events maintenance status: failed to read feature settings: ${toMessage(
            error
          )}`
        );
        // While paused, fail closed so the UI does not sync stale enabled=true
        // toggles when uiSettings are unreadable.
        if (state === 'paused') {
          featureSettingsStatus = {
            continuousOnboardingEnabled: false,
            scheduledDiscoveryEnabled: false,
          };
        }
      }
      // `featureSettings` is absent when it could not be read and the space is not paused.
      const liveSettings = {
        ...(featureSettingsStatus ? { featureSettings: featureSettingsStatus } : {}),
        ...(featureSettingsUnavailable ? { featureSettingsUnavailable: true } : {}),
        discoveryCreatesRules:
          server.isDiscoveryEnabled && normalizeHandover(existing?.handover).state === 'active',
      };
      if (!existing) {
        return { state: DEFAULT_MAINTENANCE_STATE, ...liveSettings };
      }
      return {
        state,
        updatedAt: existing.updatedAt,
        updatedBy: existing.updatedBy,
        lastSummary: normalizeSummary(existing.lastSummary),
        ...liveSettings,
      };
    },
  };
};
