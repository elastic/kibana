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
import type { InternalRuleBackedRules } from './maintenance_service';
import { SCHEDULED_DISCOVERY_WORKFLOW_IDS } from './managed_workflow_targets';
import { deleteV2Rules, runRulesInBatches } from './rules';
import type { StoredDiscoveryHandover } from './saved_object';
import type { IMaintenanceStateStore } from './state_store';
import { createMaintenanceSystemRequest } from './system_request';
import { toMessage } from './to_message';
import { disableAndCancelWorkflows, type ManagementApi } from './workflows';

// Everything in this file is temporary: it hands detection from Discovery to the detection engine
// one space at a time, and goes away with the legacy Discovery code.

export const DISCOVERY_HANDOVER_METRIC = 'kibana.nightshift.discovery_handover.transitions';

const DISCOVERY_HANDOVER_STATES = ['active', 'retiring', 'retired', 'purged'] as const;

/**
 * A later build may add a state; treat one you don't know as `retiring`.
 * - `active`: Discovery watches the space.
 * - `retiring`: retire started or failed partway; Discovery may still run, purge is refused.
 * - `retired`: Discovery's per-space workflows and rules are off; the engine watches the space.
 * - `purged`: those workflows and rules are deleted.
 */
export type DiscoveryHandoverState = (typeof DISCOVERY_HANDOVER_STATES)[number];

/** Where a space stands in the handover of its detection from Discovery to the engine. */
export interface DiscoveryHandover {
  state: DiscoveryHandoverState;
  /** Per-space Discovery workflow documents that retire turned off, for purge to uninstall. */
  workflowIds: string[];
  /** Rules behind the space's knowledge indicator queries that retire turned off. */
  ruleIds: string[];
  /** What the last retire, purge or reassert couldn't do. `target` is for logs, not to match on. */
  failures: Array<{ target: string; error: string }>;
}

const ACTIVE: DiscoveryHandover = { state: 'active', workflowIds: [], ruleIds: [], failures: [] };

const isHandoverState = (value: string): value is DiscoveryHandoverState =>
  (DISCOVERY_HANDOVER_STATES as readonly string[]).includes(value);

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

/** The stored failure schema allows only `target` and `error`. */
const toStoredFailures = (
  failures: SignificantEventsMaintenanceFailure[]
): DiscoveryHandover['failures'] => failures.map(({ target, error }) => ({ target, error }));

export interface DiscoveryHandoverDeps {
  log: Logger;
  store: Pick<IMaintenanceStateStore, 'readState' | 'writeHandover'>;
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
}: DiscoveryHandoverDeps) => {
  const write = async (spaceId: SpaceId, handover: DiscoveryHandover): Promise<void> => {
    await store.writeHandover(spaceId, { ...handover, updatedAt: new Date().toISOString() });
  };

  const record = (spaceId: SpaceId, handover: DiscoveryHandover, message: string): void => {
    counter.add(1, { 'nightshift.discovery_handover.state': handover.state });
    logFailures(log, `Discovery handover in space "${spaceId}": ${message}`, handover.failures);
  };

  /**
   * Turns off the space's scheduled detection and review workflows, its scheduled discovery
   * toggle and the rules behind its knowledge indicator queries. KI generation, onboarding,
   * reconciliation and sync are left alone: the engine reads what they write.
   */
  const sweep = async (
    spaceId: SpaceId,
    previous: DiscoveryHandover
  ): Promise<Omit<DiscoveryHandover, 'state'>> => {
    const failures: SignificantEventsMaintenanceFailure[] = [];
    const workflows = SCHEDULED_DISCOVERY_WORKFLOW_IDS.map((id) => ({
      id: `${id}-${spaceId}`,
      spaceId,
    }));
    const mgmt = getManagementApi();
    if (mgmt) {
      await disableAndCancelWorkflows({
        mgmt,
        disableTargets: workflows,
        cancelTargets: workflows,
        request: createMaintenanceSystemRequest(),
        failures,
      });
    } else {
      failures.push({ target: 'workflows', error: 'Workflows management plugin is not available' });
    }
    await featureSettings.turnScheduledDiscoveryOff({ spaceId, failures });

    let ruleIds = previous.ruleIds;
    try {
      const found = uniq(await internalRuleBackedRules.listRuleIds(spaceId));
      ruleIds = uniq([...previous.ruleIds, ...found]);
      const result = await runRulesInBatches(found, (chunk) =>
        internalRuleBackedRules.bulkDisableRules({ ids: chunk })
      );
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
      await write(spaceId, { ...current, state: 'retiring' });
    }
    const swept = await sweep(spaceId, current);
    const next: DiscoveryHandover = {
      state: swept.failures.length === 0 ? 'retired' : 'retiring',
      ...swept,
    };
    await write(spaceId, next);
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
      const rulesClient = await getRulesClient(request, spaceId);
      if (rulesClient) {
        const deleted = await deleteV2Rules(rulesClient, ruleIds);
        ruleIds = deleted.failedIds;
        failures.push(...deleted.failures);
      } else {
        failures.push({ target: 'rules', error: 'Alerting v2 rules client is not available' });
      }
    } catch (error) {
      failures.push({ target: 'rules', error: toMessage(error) });
    }

    const next: DiscoveryHandover =
      failures.length === 0
        ? { state: 'purged', workflowIds: [], ruleIds: [], failures: [] }
        : { state: 'retired', workflowIds, ruleIds, failures: toStoredFailures(failures) };
    await write(spaceId, next);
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
  const reassert = async (
    spaceId: SpaceId,
    stored: StoredDiscoveryHandover | undefined
  ): Promise<void> => {
    const current = normalizeHandover(stored);
    if (current.state === 'active') {
      return;
    }
    const swept = await sweep(spaceId, current);
    const next: DiscoveryHandover =
      current.state === 'purged'
        ? { ...current, failures: swept.failures }
        : { state: swept.failures.length === 0 ? 'retired' : 'retiring', ...swept };
    await write(spaceId, next);
    if (next.state !== current.state || next.failures.length > 0) {
      record(spaceId, next, `reasserted ${next.state} after a workflow install`);
    }
  };

  return { retire, purge, reassert };
};

export type DiscoveryHandoverRunner = ReturnType<typeof createDiscoveryHandover>;
