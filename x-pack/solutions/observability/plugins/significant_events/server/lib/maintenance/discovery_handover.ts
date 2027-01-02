/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { uniq } from 'lodash';
import { metrics, type Counter } from '@opentelemetry/api';
import type { KibanaRequest, Logger } from '@kbn/core/server';
import type { RulesClientApi } from '@kbn/alerting-v2-plugin/server';
import type { SpaceId } from '@kbn/core-spaces-common';
import type { SignificantEventsMaintenanceFailure } from '../../../common/maintenance/types';
import { NIGHTSHIFT_METER_NAME } from '../telemetry/otel_metrics';
import { DiscoveryNotRetiredError } from './discovery_handover_errors';
import type { FeatureSettingsController } from './feature_settings';
import { logFailures } from './log_failures';
import type { InternalRuleBackedRules } from './internal_rule_backed_rules';
import { isHandoverState, type DiscoveryHandover } from './discovery_handover_types';
import { SCHEDULED_DISCOVERY_WORKFLOW_IDS } from './managed_workflow_targets';
import { deleteV2Rules, runRulesInBatches } from './rules';
import type { StoredDiscoveryHandover } from './saved_object';
import {
  isConflict,
  normalizeState,
  type IMaintenanceStateStore,
  type LoadedMaintenanceState,
} from './state_store';
import { createMaintenanceSystemRequest } from './system_request';
import { toMessage } from './to_message';
import { disableAndCancelWorkflows, type ManagementApi } from './workflows';

// Everything in this file is temporary: it hands detection from Discovery to the detection engine
// one space at a time, and goes away with the legacy Discovery code.

export type { DiscoveryHandover, DiscoveryHandoverState } from './discovery_handover_types';

/** Counter of handover steps, with the state each one left its space in. */
export const DISCOVERY_HANDOVER_METRIC = 'kibana.nightshift.discovery_handover.transitions';

const ACTIVE: DiscoveryHandover = { state: 'active', workflowIds: [], ruleIds: [], failures: [] };

/** How many times a handover write reads again after another write got in first. */
const MAX_WRITE_ATTEMPTS = 3;

/**
 * Reads a stored handover. A state this node doesn't know, written by a newer one, reads as
 * `retiring`: Discovery stays off and purge stays refused.
 */
export const normalizeHandover = (
  stored: StoredDiscoveryHandover | undefined
): DiscoveryHandover => {
  if (!stored) {
    return ACTIVE;
  }
  const { state, workflowIds, ruleIds, failures } = stored;
  return {
    state: isHandoverState(state) ? state : 'retiring',
    workflowIds,
    ruleIds,
    failures,
  };
};

/**
 * Whether Discovery may create the rules of knowledge indicator queries in a space: not once it is
 * retired there, and not while the space is paused, since the pause owns its rules.
 */
export const mayDiscoveryCreateRules = (stored: LoadedMaintenanceState | undefined): boolean =>
  normalizeHandover(stored?.handover).state === 'active' &&
  normalizeState(stored?.state) !== 'paused';

/** The stored failure schema allows only `target` and `error`. */
const toStoredFailures = (
  failures: SignificantEventsMaintenanceFailure[]
): DiscoveryHandover['failures'] => failures.map(({ target, error }) => ({ target, error }));

/** The handover a sweep leaves a space in: retired, or still retiring when something failed. */
const afterSweep = (
  fresh: DiscoveryHandover,
  {
    workflowIds,
    ruleIds,
    failures,
  }: Omit<DiscoveryHandover, 'state' | 'ruleIds'> & {
    ruleIds?: string[];
  }
): DiscoveryHandover => ({
  state: failures.length === 0 ? 'retired' : 'retiring',
  workflowIds,
  ruleIds: ruleIds ?? fresh.ruleIds,
  failures,
});

/** What retire, purge and reassert act through; injected so tests can fake each piece. */
export interface DiscoveryHandoverDeps {
  log: Logger;
  store: Pick<IMaintenanceStateStore, 'readState' | 'readVersionedState' | 'writeHandover'>;
  getManagementApi: () => ManagementApi | undefined;
  featureSettings: Pick<FeatureSettingsController, 'turnScheduledDiscoveryOff'>;
  internalRuleBackedRules: InternalRuleBackedRules;
  /** Cancels what still runs, then uninstalls the space's scheduled detection and review workflows. */
  uninstallScheduledDiscovery: (spaceId: SpaceId) => Promise<void>;
  /** The caller's alerting v2 rules client in a space, or `undefined` when alerting v2 is off. */
  getRulesClient: (
    request: KibanaRequest,
    spaceId: SpaceId
  ) => Promise<Pick<RulesClientApi, 'bulkDeleteRules'> | undefined>;
  counter?: Counter;
}

/** The handover steps for one space at a time. */
export interface DiscoveryHandoverRunner {
  retire: (spaceId: SpaceId) => Promise<DiscoveryHandover>;
  purge: (params: { request: KibanaRequest; spaceId: SpaceId }) => Promise<DiscoveryHandover>;
  reassert: (spaceId: SpaceId) => Promise<void>;
}

/**
 * Retires and purges Discovery in one space. Callers serialize the calls; the maintenance
 * service runs them under its transition lock.
 */
export const createDiscoveryHandover = ({
  log,
  store,
  getManagementApi,
  featureSettings,
  internalRuleBackedRules,
  uninstallScheduledDiscovery,
  getRulesClient,
  counter = metrics.getMeter(NIGHTSHIFT_METER_NAME).createCounter(DISCOVERY_HANDOVER_METRIC, {
    description:
      'Discovery handover steps, by the state each one left its space in. A retired or purged space is watched by the detection engine; an active or retiring one by Discovery.',
  }),
}: DiscoveryHandoverDeps): DiscoveryHandoverRunner => {
  /**
   * Writes the handover `build` makes from a fresh read, only if nothing was written since, so a
   * step on another node is never overwritten: after a conflict it reads and builds again. A state
   * this node doesn't know, from a newer node, is kept; so is the stored one when `build` returns
   * `undefined`. Returns the handover the space is left with.
   */
  const commit = async (
    spaceId: SpaceId,
    build: (fresh: DiscoveryHandover) => DiscoveryHandover | undefined,
    attemptsLeft: number = MAX_WRITE_ATTEMPTS
  ): Promise<DiscoveryHandover> => {
    const current = await store.readVersionedState(spaceId);
    const stored = current?.attributes.handover;
    const fresh = normalizeHandover(stored);
    const next = stored && !isHandoverState(stored.state) ? undefined : build(fresh);
    if (!next) {
      return fresh;
    }
    try {
      await store.writeHandover(
        spaceId,
        { ...next, updatedAt: new Date().toISOString() },
        current?.version
      );
      return next;
    } catch (error) {
      if (attemptsLeft <= 1 || !isConflict(error)) {
        throw error;
      }
      return commit(spaceId, build, attemptsLeft - 1);
    }
  };

  const record = (spaceId: SpaceId, handover: DiscoveryHandover, message: string): void => {
    counter.add(1, { 'nightshift.discovery_handover.state': handover.state });
    logFailures(log, `Discovery handover in space "${spaceId}": ${message}`, handover.failures);
  };

  /**
   * Turns off the space's scheduled detection and review workflows, its scheduled discovery
   * toggle and the rules behind its knowledge indicator queries. KI generation, onboarding,
   * reconciliation and sync are left alone: the engine reads what they write. `ruleIds` are the
   * rules that still exist among those behind the queries of now and `recordedRuleIds`, or
   * `undefined` when they couldn't be listed.
   */
  const sweep = async (
    spaceId: SpaceId,
    recordedRuleIds: string[]
  ): Promise<Omit<DiscoveryHandover, 'state' | 'ruleIds'> & { ruleIds?: string[] }> => {
    const failures: SignificantEventsMaintenanceFailure[] = [];
    const workflows = SCHEDULED_DISCOVERY_WORKFLOW_IDS.map((id) => ({
      id: `${id}-${spaceId}`,
      spaceId,
    }));
    // Without workflows management no per-space workflow can exist, so there is nothing to stop.
    const mgmt = getManagementApi();
    if (mgmt) {
      await disableAndCancelWorkflows({
        mgmt,
        disableTargets: workflows,
        cancelTargets: workflows,
        request: createMaintenanceSystemRequest(),
        failures,
      });
    }
    await featureSettings.turnScheduledDiscoveryOff({ spaceId, failures });

    let ruleIds: string[] | undefined;
    try {
      // A recorded rule can outlive its query link (a failed uninstall), so it is kept until the
      // disable reports it gone; a gone rule is neither toggled nor failed.
      const found = uniq([
        ...(await internalRuleBackedRules.listRuleIds(spaceId)),
        ...recordedRuleIds,
      ]);
      const result = await runRulesInBatches(found, (chunk) =>
        internalRuleBackedRules.bulkDisableRules({ ids: chunk })
      );
      ruleIds = [...result.toggledIds, ...result.failedIds];
      failures.push(...result.failures);
    } catch (error) {
      failures.push({ target: 'rules', error: toMessage(error) });
    }

    return {
      workflowIds: workflows.map(({ id }) => id),
      ruleIds,
      failures: toStoredFailures(failures),
    };
  };

  /**
   * Turns Discovery off in a space so only the engine watches it. Records the intent first, so a
   * crash partway leaves the space `retiring` for the next reassert to finish. Does nothing in a
   * retired or purged space; a retiring one is retried.
   */
  const retire = async (spaceId: SpaceId): Promise<DiscoveryHandover> => {
    const current = normalizeHandover((await store.readState(spaceId))?.handover);
    if (current.state === 'retired' || current.state === 'purged') {
      return current;
    }
    if (current.state === 'active') {
      await commit(spaceId, (fresh) =>
        fresh.state === 'active' ? { ...fresh, state: 'retiring' } : undefined
      );
    }
    const swept = await sweep(spaceId, current.ruleIds);
    const next = await commit(spaceId, (fresh) =>
      fresh.state === 'purged' ? undefined : afterSweep(fresh, swept)
    );
    record(
      spaceId,
      next,
      next.state === 'retired'
        ? `Discovery is retired; the detection engine watches this space (${next.ruleIds.length} rule(s) off)`
        : `retiring Discovery left ${next.failures.length} failure(s); the next reassert retries them`
    );
    return next;
  };

  /**
   * Deletes the space's Discovery workflows and the rules retire turned off. Rules are deleted as
   * the caller, since the internal rules client can only disable. Refused with
   * `DiscoveryNotRetiredError` unless the space is retired; a purged space is left as it is. On a
   * partial failure the space stays retired with what is left, so purging again retries it.
   */
  const purge = async ({
    request,
    spaceId,
  }: {
    request: KibanaRequest;
    spaceId: SpaceId;
  }): Promise<DiscoveryHandover> => {
    const current = normalizeHandover((await store.readState(spaceId))?.handover);
    if (current.state === 'purged') {
      return current;
    }
    if (current.state !== 'retired') {
      throw new DiscoveryNotRetiredError(spaceId, current.state);
    }

    const failures: SignificantEventsMaintenanceFailure[] = [];
    let workflowIds: string[] = [];
    try {
      await uninstallScheduledDiscovery(spaceId);
    } catch (error) {
      workflowIds = current.workflowIds;
      failures.push({ target: 'workflows', error: toMessage(error) });
    }

    let ruleIds = current.ruleIds;
    try {
      ruleIds = uniq([...ruleIds, ...(await internalRuleBackedRules.listRuleIds(spaceId))]);
      // With no rule left to delete, alerting v2 isn't needed to finish.
      if (ruleIds.length > 0) {
        const rulesClient = await getRulesClient(request, spaceId);
        if (rulesClient) {
          const deleted = await deleteV2Rules(rulesClient, ruleIds);
          ruleIds = deleted.failedIds;
          failures.push(...deleted.failures);
        } else {
          failures.push({ target: 'rules', error: 'Alerting v2 rules client is not available' });
        }
      }
    } catch (error) {
      failures.push({ target: 'rules', error: toMessage(error) });
    }

    const purged: DiscoveryHandover =
      failures.length === 0
        ? { state: 'purged', workflowIds: [], ruleIds: [], failures: [] }
        : { state: 'retired', workflowIds, ruleIds, failures: toStoredFailures(failures) };
    const next = await commit(spaceId, (fresh) => (fresh.state === 'purged' ? undefined : purged));
    record(
      spaceId,
      next,
      next.state === 'purged'
        ? `Discovery is purged; its workflows and rules are deleted`
        : `purging Discovery left ${next.failures.length} failure(s); purge again to retry`
    );
    return next;
  };

  /**
   * After a managed workflow install, turns Discovery off again in a space that isn't active:
   * an install, a node on an older build, or a user can turn something back on. Finishes a
   * retire that failed partway.
   */
  const reassert = async (spaceId: SpaceId): Promise<void> => {
    const current = normalizeHandover((await store.readState(spaceId))?.handover);
    if (current.state === 'active') {
      return;
    }
    const swept = await sweep(spaceId, current.ruleIds);
    const next = await commit(spaceId, (fresh) => {
      if (fresh.state === 'active') {
        return undefined;
      }
      return fresh.state === 'purged'
        ? { ...fresh, failures: swept.failures }
        : afterSweep(fresh, swept);
    });
    if (next.state !== current.state || next.failures.length > 0) {
      record(spaceId, next, `reasserted ${next.state} after a workflow install`);
    }
  };

  return { retire, purge, reassert };
};
