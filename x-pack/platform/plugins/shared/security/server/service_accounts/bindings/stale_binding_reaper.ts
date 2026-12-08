/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Counter, Meter } from '@opentelemetry/api';
import { metrics, ValueType } from '@opentelemetry/api';

import { type Logger, SavedObjectsErrorHelpers } from '@kbn/core/server';
import { isRetryableEsClientError } from '@kbn/core-elasticsearch-server-utils';
import type {
  CoreSecurityDelegateServiceAccounts,
  ResolvedServiceAccountWorkload,
  ServiceAccountWorkloadBinding,
} from '@kbn/core-security-server';
import { isResponseError } from '@kbn/es-errors';
import type { AuditServiceSetup } from '@kbn/security-plugin-types-server';
import { timeoutSignal } from '@kbn/std';

import type { RetiredWorkloadType } from './retired_workload_types';
import { RETIRED_WORKLOAD_TYPES } from './retired_workload_types';
import {
  isReaperInterruption,
  REAPER_AT_CAPACITY,
  REAPER_INTERRUPTED,
  StaleBindingReaperWork,
} from './stale_binding_reaper_work';
import type { WorkloadBindingStore, WorkloadBindingVerification } from './workload_binding_store';
import type { ServiceAccountAuditReason } from '../../audit';
import { ServiceAccountAuditAction, serviceAccountAuditEvent } from '../../audit';
import { getDetailedErrorMessage } from '../../errors';
import { isBoundBeforeCredential } from '../credentials';
import type { ServiceAccountLookup, ServiceAccountsBackend } from '../types';

/** Scope of the meter that records what the stale binding cleanup does. */
export const STALE_BINDING_REAPER_METER_NAME = 'kibana.security.service_accounts';

/** Why a binding is stale. The first that applies wins, in this order. */
export type StaleBindingReason = ServiceAccountAuditReason;

/**
 * What a run carries over to the next one. Task Manager stores it with the task.
 *
 * `sweep` is the pass in progress. Its `cutoff` never moves forward. A longer grace period can
 * move it back on resume; bindings that no longer qualify wait for a later pass. `afterKey` is
 * the Elasticsearch sort key of the last binding in the last group that finished. After a run
 * fills all its I/O slots, `retryWithHeadroom` reduces group width for the rest of this pass.
 *
 * `firstSeenRetired` maps an explicitly retired workload type, as
 * `JSON.stringify([pluginId, workloadType])`, to when cleanup first found one of its bindings.
 */
export interface StaleBindingReaperState {
  sweep?: { cutoff: string; afterKey?: string; retryWithHeadroom?: boolean };
  firstSeenRetired: Record<string, string>;
}

export interface StaleBindingReaperResult {
  state: StaleBindingReaperState;
  error?: Error;
}

export interface StaleBindingReaperLimits {
  /** Most bindings a run reads. */
  scanBudget: number;
  /** Bindings read per page. */
  pageSize: number;
  /** How long a run keeps starting work before it stops and saves its progress. */
  timeBudgetMs: number;
  /**
   * How long one account lookup, verification read or key write may take. A call that runs out
   * leaves its binding as it is, so one stuck call cannot hold up the rest of its page.
   */
  callTimeoutMs: number;
  /** How many lookups, checks and deletes run at once. */
  concurrency: number;
}

export const DEFAULT_STALE_BINDING_REAPER_LIMITS: StaleBindingReaperLimits = {
  scanBudget: 1000,
  pageSize: 100,
  timeBudgetMs: 2 * 60 * 1000,
  callTimeoutMs: 10 * 1000,
  concurrency: 10,
};

export interface StaleBindingReaperOptions {
  logger: Logger;
  store: Pick<
    WorkloadBindingStore,
    'findPageForSweep' | 'findUnkeyedPage' | 'setBindingKey' | 'verifyUnchanged' | 'delete'
  >;
  backend: Pick<ServiceAccountsBackend, 'lookupAccountAsInternalUser'>;
  workloadTypes: CoreSecurityDelegateServiceAccounts;
  audit: Pick<AuditServiceSetup, 'withoutRequest'>;
  gracePeriodMs: number;
  retiredTypeGracePeriodMs: number;
  retiredWorkloadTypes?: readonly RetiredWorkloadType[];
  dryRun: boolean;
  limits?: Partial<StaleBindingReaperLimits>;
  now?: () => number;
  meter?: Meter;
}

interface ReaperMetrics {
  reaped: Counter;
  retained: Counter;
  accountLookupUnknown: Counter;
}

const createReaperMetrics = (meter: Meter): ReaperMetrics => ({
  reaped: meter.createCounter('kibana.security.service_accounts.workload_bindings.reaped', {
    description: 'Number of stale service account workload bindings removed by the cleanup task.',
    unit: '{binding}',
    valueType: ValueType.INT,
  }),
  retained: meter.createCounter('kibana.security.service_accounts.workload_bindings.retained', {
    description:
      'Number of workload bindings the cleanup task found stale but kept, because the binding failed integrity verification, changed since it was read, or could not be read again.',
    unit: '{binding}',
    valueType: ValueType.INT,
  }),
  accountLookupUnknown: meter.createCounter(
    'kibana.security.service_accounts.workload_bindings.account_lookup.unknown',
    {
      description:
        'Number of service account lookups by the cleanup task that failed, and so said nothing about the account.',
      unit: '{lookup}',
      valueType: ValueType.INT,
    }
  ),
});

const anySignal = (signals: AbortSignal[]) => {
  const controller = new AbortController();
  const listeners = signals.map((signal) => {
    const abort = () => controller.abort(signal.reason);
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
    return () => signal.removeEventListener('abort', abort);
  });
  return { signal: controller.signal, dispose: () => listeners.forEach((remove) => remove()) };
};

// A failed member must not detach its siblings: some may already have sent a delete.
const finishGroup = async (operations: Array<Promise<void>>): Promise<void> => {
  for (const result of await Promise.allSettled(operations)) {
    if (result.status === 'rejected') throw result.reason;
  }
};

/** What {@link StaleBindingReaper.callWithTimeout} resolves to. */
type CallResult<T> = { timedOut: true } | { timedOut: false; value: T };

const typeKey = ({
  pluginId,
  workloadType,
}: Pick<ServiceAccountWorkloadBinding, 'pluginId' | 'workloadType'>): string =>
  JSON.stringify([pluginId, workloadType]);

/** Reads a key written by {@link typeKey}. Returns `undefined` for one that is not. */
const parseTypeKey = (key: string): [pluginId: string, workloadType: string] | undefined => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(key);
  } catch {
    return undefined;
  }
  return Array.isArray(parsed) &&
    parsed.length === 2 &&
    typeof parsed[0] === 'string' &&
    typeof parsed[1] === 'string'
    ? [parsed[0], parsed[1]]
    : undefined;
};

/** Totals for one run, for its summary log line. */
interface RunCounts {
  scanned: number;
  reaped: Partial<Record<StaleBindingReason, number>>;
}

/**
 * Finds and removes workload bindings that can never be used again. See
 * {@link StaleBindingReaper.run}.
 */
export class StaleBindingReaper {
  private readonly logger: Logger;
  private readonly store: StaleBindingReaperOptions['store'];
  private readonly backend: StaleBindingReaperOptions['backend'];
  private readonly workloadTypes: CoreSecurityDelegateServiceAccounts;
  private readonly audit: StaleBindingReaperOptions['audit'];
  private readonly gracePeriodMs: number;
  private readonly retiredTypeGracePeriodMs: number;
  private readonly retiredWorkloadTypeKeys: ReadonlySet<string>;
  private readonly dryRun: boolean;
  private readonly limits: StaleBindingReaperLimits;
  private readonly now: () => number;
  private readonly metrics: ReaperMetrics;
  private readonly work: StaleBindingReaperWork;

  constructor({
    logger,
    store,
    backend,
    workloadTypes,
    audit,
    gracePeriodMs,
    retiredTypeGracePeriodMs,
    retiredWorkloadTypes = RETIRED_WORKLOAD_TYPES,
    dryRun,
    limits = {},
    now = Date.now,
    meter = metrics.getMeter(STALE_BINDING_REAPER_METER_NAME),
  }: StaleBindingReaperOptions) {
    this.logger = logger;
    this.store = store;
    this.backend = backend;
    this.workloadTypes = workloadTypes;
    this.audit = audit;
    this.gracePeriodMs = gracePeriodMs;
    this.retiredTypeGracePeriodMs = retiredTypeGracePeriodMs;
    this.retiredWorkloadTypeKeys = new Set(retiredWorkloadTypes.map(typeKey));
    this.dryRun = dryRun;
    this.limits = { ...DEFAULT_STALE_BINDING_REAPER_LIMITS, ...limits };
    this.work = new StaleBindingReaperWork(this.limits.concurrency);
    this.now = now;
    this.metrics = createReaperMetrics(meter);
  }

  /**
   * Runs one bounded slice of the sweep and returns the last completed group’s checkpoint.
   * A cancelled run does not publish a new checkpoint. An interrupted group can be replayed.
   */
  async run(
    state: StaleBindingReaperState,
    taskSignal: AbortSignal
  ): Promise<StaleBindingReaperResult> {
    const counts: RunCounts = { scanned: 0, reaped: {} };

    const firstSeenRetired = Object.fromEntries(
      Object.entries(state.firstSeenRetired).filter(([key]) => {
        const type = parseTypeKey(key);
        return type !== undefined && this.isRetired({ pluginId: type[0], workloadType: type[1] });
      })
    );

    const ageCutoff = this.now() - this.gracePeriodMs;
    let sweep = {
      ...state.sweep,
      cutoff: new Date(
        state.sweep ? Math.min(Date.parse(state.sweep.cutoff), ageCutoff) : ageCutoff
      ).toISOString(),
    };

    let runSignal: ReturnType<typeof anySignal> | undefined;
    const deadline = timeoutSignal(this.limits.timeBudgetMs);
    try {
      runSignal = anySignal([taskSignal, deadline, this.work.stopSignal]);
      const { signal } = runSignal;
      const accounts = new Map<string, ServiceAccountLookup>();

      // Bindings an older node wrote during an upgrade have no binding key, so the sweep cannot
      // reach them. Each run gives one page of them their key, which the next pass then reads.
      // Writing the key also takes them out of this query, so every run gets further through them.
      const unkeyed = await this.work.readOrBackfill(signal, () =>
        this.store.findUnkeyedPage({
          cutoff: sweep.cutoff,
          size: Math.min(this.limits.pageSize, this.limits.scanBudget),
        })
      );
      if (unkeyed.length > 0) {
        counts.scanned += unkeyed.length;
        await this.forEachGroup(unkeyed, signal, (group) => this.backfillKeys(group, signal));
      }

      while (counts.scanned < this.limits.scanBudget) {
        const size = Math.min(this.limits.pageSize, this.limits.scanBudget - counts.scanned);
        const page = await this.work.readOrBackfill(signal, () =>
          this.store.findPageForSweep({ cutoff: sweep.cutoff, afterKey: sweep.afterKey, size })
        );
        await this.forEachGroup(
          page,
          signal,
          async (group) => {
            await this.processGroup(
              group.map(({ binding }) => binding),
              { accounts, firstSeenRetired, counts },
              signal
            );
            counts.scanned += group.length;
            sweep = { ...sweep, afterKey: group[group.length - 1].sortKey };
          },
          sweep.retryWithHeadroom
        );
        if (signal.aborted) throw REAPER_INTERRUPTED;

        if (page.length < size) {
          this.logger.info(
            `Finished a pass over service account workload bindings made before [${sweep.cutoff}]${
              this.dryRun ? ' (dry run)' : ''
            }.`
          );
          return { state: { firstSeenRetired } };
        }
      }
    } catch (e) {
      if (taskSignal.aborted || this.work.stopSignal.aborted) return { state };
      if (e === REAPER_AT_CAPACITY) {
        sweep = { ...sweep, retryWithHeadroom: true };
        this.logger.warn(
          `Paused the stale binding cleanup: all ${this.limits.concurrency} I/O slots are still in use.`
        );
      } else if (e === REAPER_INTERRUPTED) {
        this.logger.debug(
          `Stopped the stale binding cleanup after ${counts.scanned} binding(s): the run reached its time budget.`
        );
      } else if (
        e instanceof Error &&
        (SavedObjectsErrorHelpers.isTooManyRequestsError(e) ||
          SavedObjectsErrorHelpers.isEsUnavailableError(e) ||
          (isResponseError(e) && isRetryableEsClientError(e)))
      ) {
        return { state: { sweep, firstSeenRetired }, error: e };
      } else {
        throw e;
      }
    } finally {
      deadline.dispose();
      runSignal?.dispose();
      this.logSummary(counts);
    }

    return {
      state:
        taskSignal.aborted || this.work.stopSignal.aborted ? state : { sweep, firstSeenRetired },
    };
  }

  async stop(): Promise<void> {
    const outstanding = await this.work.stop();
    if (outstanding > 0) {
      this.logger.warn(
        `Stopped waiting for ${outstanding} outstanding binding delete(s) at shutdown; their outcomes are not yet known.`
      );
    }
  }

  private async forEachGroup<T>(
    items: T[],
    signal: AbortSignal,
    process: (group: T[]) => Promise<void>,
    retryWithHeadroom = false
  ): Promise<void> {
    for (let offset = 0; offset < items.length;) {
      const slots = this.work.availableSlots(signal);
      // Slow account reads can time out while still holding their slots. On retry, leave room
      // for workload resolution and verification instead of repeating the same full group.
      const width = retryWithHeadroom ? Math.max(1, Math.floor(slots / 2)) : slots;
      const group = items.slice(offset, offset + width);
      await process(group);
      offset += group.length;
    }
  }

  /**
   * Verifies and reaps one contiguous group before the caller advances its cursor.
   */
  private async processGroup(
    page: ServiceAccountWorkloadBinding[],
    {
      accounts,
      firstSeenRetired,
      counts,
    }: {
      accounts: Map<string, ServiceAccountLookup>;
      firstSeenRetired: Record<string, string>;
      counts: RunCounts;
    },
    signal: AbortSignal
  ): Promise<void> {
    await this.lookUpAccounts(page, accounts, signal);

    const registered = page.filter((binding) => this.isRegistered(binding));
    for (const binding of page) {
      if (this.isRetired(binding)) {
        firstSeenRetired[typeKey(binding)] ??= new Date(this.now()).toISOString();
      }
    }

    const resolved = new Map<ServiceAccountWorkloadBinding, ResolvedServiceAccountWorkload>();
    if (registered.length > 0) {
      const results = await this.work.readOrBackfill(signal, () =>
        this.workloadTypes.resolveBoundWorkloads(registered, {
          signal,
          purpose: 'cleanup',
        })
      );
      registered.forEach((binding, index) => resolved.set(binding, results[index]));
    }
    // An abort turns every unanswered workload into `unknown`, which would make this page look
    // complete without having been checked.
    if (signal.aborted) throw REAPER_INTERRUPTED;

    const candidates = page.flatMap((binding) => {
      const reason = this.getReason(binding, {
        account: accounts.get(binding.serviceAccountId),
        workload: resolved.get(binding),
        firstSeenRetired: firstSeenRetired[typeKey(binding)],
      });
      return reason ? [{ binding, reason }] : [];
    });

    await this.forEachGroup(candidates, signal, (group) =>
      finishGroup(
        group.map(async ({ binding, reason }) => {
          const removed = await this.reap(binding, reason, signal);
          if (removed) counts.reaped[reason] = (counts.reaped[reason] ?? 0) + 1;
        })
      )
    );

    if (signal.aborted) throw REAPER_INTERRUPTED;
  }

  /** Looks up each account of the page that this run has not looked up yet. */
  private async lookUpAccounts(
    page: ServiceAccountWorkloadBinding[],
    accounts: Map<string, ServiceAccountLookup>,
    signal: AbortSignal
  ): Promise<void> {
    const ids = [...new Set(page.map(({ serviceAccountId }) => serviceAccountId))].filter(
      (id) => !accounts.has(id)
    );

    await finishGroup(
      ids.map(async (id) => {
        const result = await this.callWithTimeout(
          (callSignal) => this.backend.lookupAccountAsInternalUser(id, { signal: callSignal }),
          signal
        ).catch((e): CallResult<ServiceAccountLookup> => {
          // The run is stopping. Anything else is a failed lookup, which says nothing.
          if (isReaperInterruption(e)) {
            throw e;
          }
          return { timedOut: true };
        });
        const lookup: ServiceAccountLookup = result.timedOut ? { status: 'unknown' } : result.value;
        if (lookup.status === 'unknown') {
          this.metrics.accountLookupUnknown.add(1);
        }
        accounts.set(id, lookup);
      })
    );
  }

  /**
   * Why the binding is stale, or `undefined` when nothing shows that it is. Each reason needs its
   * own evidence, so a lookup that failed only rules out the reasons that depend on it.
   */
  private getReason(
    { boundAt }: ServiceAccountWorkloadBinding,
    {
      account,
      workload,
      firstSeenRetired,
    }: {
      account: ServiceAccountLookup | undefined;
      workload: ResolvedServiceAccountWorkload | undefined;
      firstSeenRetired: string | undefined;
    }
  ): StaleBindingReason | undefined {
    if (account?.status === 'missing') {
      return 'service_account_missing';
    }

    // Created after the bind means the binding was made for an earlier account with the same ID.
    // The exchange refuses it for good. A timestamp that does not parse is no evidence either way,
    // so the binding is kept here even though the exchange refuses it.
    if (account?.status === 'present' && account.credentialCreatedAt !== undefined) {
      const { credentialCreatedAt } = account;
      if (
        Number.isFinite(Date.parse(credentialCreatedAt)) &&
        Number.isFinite(Date.parse(boundAt)) &&
        isBoundBeforeCredential(boundAt, credentialCreatedAt)
      ) {
        return 'service_account_recreated';
      }
    }

    if (workload?.status === 'missing') {
      return 'workload_missing';
    }

    if (
      firstSeenRetired !== undefined &&
      this.now() - Date.parse(firstSeenRetired) > this.retiredTypeGracePeriodMs
    ) {
      return 'workload_type_unregistered';
    }

    // A registration only exists in this process. Another node can register the type while this
    // background-task node cannot see it, so a local registry miss is not evidence of staleness.
    return undefined;
  }

  /**
   * Reads the binding again and removes it if it is unchanged. Returns whether it was removed, or
   * would have been in a dry run.
   */
  private async reap(
    binding: ServiceAccountWorkloadBinding,
    reason: StaleBindingReason,
    signal: AbortSignal
  ): Promise<boolean> {
    const { pluginId, workloadType, workloadId, spaceId, serviceAccountId } = binding;
    const coordinates = { pluginId, workloadType, workloadId, spaceId };
    const label = `[${pluginId}/${workloadType}/${workloadId}] in space [${spaceId}]`;

    let verification: WorkloadBindingVerification;
    try {
      const result = await this.callWithTimeout(
        () => this.store.verifyUnchanged(coordinates, binding),
        signal
      );
      if (result.timedOut) {
        this.logger.warn(
          `Unable to check the binding of workload ${label} again: timed out after ${this.limits.callTimeoutMs}ms`
        );
      }
      verification = result.timedOut ? 'unverified' : result.value;
    } catch (e) {
      if (isReaperInterruption(e)) throw e;
      this.logger.warn(
        `Unable to check the binding of workload ${label} again: ${getDetailedErrorMessage(e)}`
      );
      verification = 'unverified';
    }

    if (verification === 'absent') {
      this.logger.debug(`The binding of workload ${label} is already gone`);
      return false;
    }
    if (typeof verification === 'string') {
      this.metrics.retained.add(1, {
        'kibana.service_account.binding_cleanup.reason': reason,
        'kibana.service_account.binding_cleanup.retained_cause': verification,
      });
      this.logger.debug(`Kept the binding of workload ${label}: ${verification}`);
      return false;
    }

    if (signal.aborted) throw REAPER_INTERRUPTED;
    if (this.dryRun) {
      this.metrics.reaped.add(1, {
        'kibana.service_account.binding_cleanup.reason': reason,
        'kibana.service_account.binding_cleanup.dry_run': true,
      });
      this.logger.info(
        `Would remove the binding of workload ${label} to service account [${serviceAccountId}] (dry run): ${reason}`
      );
      return true;
    }

    return this.work.sendDelete(signal, async () => {
      // Audit an acknowledged removal and write failures other than a version conflict. A conflict
      // only proves that this verified revision was not removed.
      const auditUnbind = (error?: Error) =>
        this.audit.withoutRequest.log(
          serviceAccountAuditEvent({
            action: ServiceAccountAuditAction.WORKLOAD_UNBIND,
            serviceAccount: { id: serviceAccountId },
            workload: { plugin_id: pluginId, type: workloadType, id: workloadId },
            spaceId,
            reason,
            ...(error ? { error } : {}),
          })
        );

      let deleted: boolean;
      try {
        deleted = await this.store.delete(coordinates, verification.version);
      } catch (e) {
        if (SavedObjectsErrorHelpers.isConflictError(e)) {
          this.metrics.retained.add(1, {
            'kibana.service_account.binding_cleanup.reason': reason,
            'kibana.service_account.binding_cleanup.retained_cause': 'changed',
          });
          this.logger.debug(`Kept the binding of workload ${label}: changed before delete`);
          return false;
        }

        const error = e instanceof Error ? e : new Error(getDetailedErrorMessage(e));
        auditUnbind(error);
        this.logger.warn(
          `Unable to remove the stale binding of workload ${label}: ${getDetailedErrorMessage(e)}`
        );
        return false;
      }
      if (!deleted) {
        this.logger.debug(`The binding of workload ${label} is already gone`);
        return false;
      }

      auditUnbind();
      this.metrics.reaped.add(1, {
        'kibana.service_account.binding_cleanup.reason': reason,
        'kibana.service_account.binding_cleanup.dry_run': false,
      });
      this.logger.info(
        `Removed the stale binding of workload ${label} to service account [${serviceAccountId}]: ${reason}`
      );
      return true;
    });
  }

  /**
   * Gives one group of unkeyed bindings their key. A binding whose write fails or runs out of time
   * stays unkeyed, and a later run tries it again.
   */
  private async backfillKeys(
    bindings: ServiceAccountWorkloadBinding[],
    signal: AbortSignal
  ): Promise<void> {
    let written = 0;
    await finishGroup(
      bindings.map(async ({ pluginId, workloadType, workloadId, spaceId }) => {
        const label = `[${pluginId}/${workloadType}/${workloadId}] in space [${spaceId}]`;
        try {
          const result = await this.callWithTimeout(
            () => this.store.setBindingKey({ pluginId, workloadType, workloadId, spaceId }),
            signal
          );
          if (!result.timedOut && result.value) {
            written++;
          }
        } catch (e) {
          if (isReaperInterruption(e)) throw e;
          this.logger.warn(
            `Unable to add a binding key to the binding of workload ${label}: ${getDetailedErrorMessage(
              e
            )}`
          );
        }
      })
    );
    this.logger.debug(
      `Added a binding key to ${written} of ${bindings.length} unkeyed binding(s).`
    );
  }

  /**
   * Runs one call with its own time limit. Resolves `{ timedOut: true }` when that limit runs out,
   * and throws an interrupted error when `signal` aborts first, so the caller can tell a stuck
   * call from a run that is stopping. The call itself is not stopped unless it uses the signal it
   * is given.
   */
  private async callWithTimeout<T>(
    call: (callSignal: AbortSignal) => Promise<T>,
    signal: AbortSignal
  ): Promise<CallResult<T>> {
    let combined: ReturnType<typeof anySignal> | undefined;
    const timeout = timeoutSignal(this.limits.callTimeoutMs);
    try {
      combined = anySignal([signal, timeout]);
      const callSignal = combined.signal;
      return {
        timedOut: false,
        value: await this.work.readOrBackfill(callSignal, () => call(callSignal)),
      };
    } catch (e) {
      if (e === REAPER_INTERRUPTED && !signal.aborted && timeout.aborted) {
        return { timedOut: true };
      }
      throw e;
    } finally {
      timeout.dispose();
      combined?.dispose();
    }
  }

  private isRegistered({
    pluginId,
    workloadType,
  }: Pick<ServiceAccountWorkloadBinding, 'pluginId' | 'workloadType'>): boolean {
    return this.workloadTypes.getWorkloadTypeName(pluginId, workloadType) !== undefined;
  }

  private isRetired(
    type: Pick<ServiceAccountWorkloadBinding, 'pluginId' | 'workloadType'>
  ): boolean {
    return this.retiredWorkloadTypeKeys.has(typeKey(type));
  }

  private logSummary({ scanned, reaped }: RunCounts): void {
    const total = Object.values(reaped).reduce((sum, count) => sum + (count ?? 0), 0);
    const byReason = Object.entries(reaped)
      .map(([reason, count]) => `${reason}=${count}`)
      .join(', ');
    this.logger.debug(
      `Stale binding cleanup read ${scanned} binding(s) and ${
        this.dryRun ? 'would have removed' : 'removed'
      } ${total}${byReason ? ` (${byReason})` : ''}.`
    );
  }
}
