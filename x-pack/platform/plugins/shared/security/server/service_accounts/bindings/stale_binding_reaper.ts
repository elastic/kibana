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

import { anySignal, REAPER_INTERRUPTED, StaleBindingReaperWork } from './stale_binding_reaper_work';
import type { WorkloadBindingStore, WorkloadBindingVerification } from './workload_binding_store';
import type { ServiceAccountAuditReason } from '../../audit';
import { ServiceAccountAuditAction, serviceAccountAuditEvent } from '../../audit';
import { getDetailedErrorMessage } from '../../errors';
import { isBoundBeforeCredential } from '../credentials';
import { toRegisteredWorkload, toWorkloadAttributes } from '../metrics';
import type { ServiceAccountLookup, ServiceAccountsBackend } from '../types';

/** Scope of the meter that records what the stale binding cleanup does. */
export const STALE_BINDING_REAPER_METER_NAME = 'kibana.security.service_accounts';

/** Why a binding is stale. The first that applies wins, in this order. */
export type StaleBindingReason = ServiceAccountAuditReason;

/**
 * What a run carries over to the next one. Task Manager stores it with the task.
 *
 * `afterKey` is the Elasticsearch sort key of the last binding in the last chunk that finished.
 * Without it, the next run starts a new pass. Each run computes its own cutoff from the grace
 * period, so a pass does not keep one.
 */
export interface StaleBindingReaperState {
  afterKey?: string;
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
  /** Bindings checked between two checkpoints. */
  chunkSize: number;
  /** How long a run keeps starting work before it stops and saves its progress. */
  timeBudgetMs: number;
  /**
   * How long one account lookup, verification read or key write may take. A call that runs out
   * leaves its binding as it is, so one stuck call cannot hold up the rest of its page.
   */
  callTimeoutMs: number;
  /**
   * How many reads, lookups, checks and deletes run at once on this node. Further calls wait for
   * a slot. A call that ran out of time keeps its slot until it settles.
   */
  concurrency: number;
}

export const DEFAULT_STALE_BINDING_REAPER_LIMITS: StaleBindingReaperLimits = {
  scanBudget: 1000,
  pageSize: 100,
  chunkSize: 10,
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

// A failed member must not detach its siblings: some may already have sent a delete. Every real
// error is reported, and an interrupt is reported only when nothing else failed. Members handle
// their own I/O failures, so an error here is a bug in the reaper and is never treated as retryable.
const finishGroup = async (operations: Array<Promise<void>>): Promise<void> => {
  let interrupted = false;
  const errors: unknown[] = [];
  for (const result of await Promise.allSettled(operations)) {
    if (result.status === 'rejected') {
      if (result.reason === REAPER_INTERRUPTED) interrupted = true;
      else errors.push(result.reason);
    }
  }
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) throw new AggregateError(errors, describeGroupErrors(errors));
  if (interrupted) throw REAPER_INTERRUPTED;
};

// Task Manager does not log the errors inside an AggregateError, so its message names each
// distinct one, once.
const describeGroupErrors = (errors: unknown[]): string => {
  const counts = new Map<string, number>();
  for (const error of errors) {
    const message = getDetailedErrorMessage(error);
    counts.set(message, (counts.get(message) ?? 0) + 1);
  }
  const messages = [...counts].map(([message, count]) =>
    count > 1 ? `${message} (x${count})` : message
  );
  return `${errors.length} binding cleanup operations failed: ${messages.join(' | ')}`;
};

const toState = (afterKey: string | undefined): StaleBindingReaperState =>
  afterKey === undefined ? {} : { afterKey };

const isRetryableSearchError = (error: unknown): error is Error =>
  error instanceof Error &&
  (SavedObjectsErrorHelpers.isTooManyRequestsError(error) ||
    SavedObjectsErrorHelpers.isEsUnavailableError(error) ||
    (isResponseError(error) && isRetryableEsClientError(error)));

/** Totals for one run, for its summary log line and to tell whether any account lookup worked. */
interface RunCounts {
  scanned: number;
  reaped: Partial<Record<StaleBindingReason, number>>;
  lookups: { answered: number; failed: number };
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
    this.dryRun = dryRun;
    this.limits = { ...DEFAULT_STALE_BINDING_REAPER_LIMITS, ...limits };
    this.work = new StaleBindingReaperWork(this.limits.concurrency);
    this.now = now;
    this.metrics = createReaperMetrics(meter);
  }

  /**
   * Runs one bounded slice of the sweep. Returns the sort key of the last chunk whose checks all
   * finished, on every path that returns, so a later run replays any chunk this one did not finish.
   * Returns an `error` as well when no account lookup in the run succeeded, so Task Manager does
   * not record it as a success.
   */
  async run(
    state: StaleBindingReaperState,
    taskSignal: AbortSignal
  ): Promise<StaleBindingReaperResult> {
    const counts: RunCounts = { scanned: 0, reaped: {}, lookups: { answered: 0, failed: 0 } };
    const cutoff = new Date(this.now() - this.gracePeriodMs).toISOString();
    let { afterKey } = state;

    let starved = false;
    let runSignal: ReturnType<typeof anySignal> | undefined;
    const deadline = timeoutSignal(this.limits.timeBudgetMs);
    try {
      // Added before the run signal's listener, so it sees the waiters before the abort removes them.
      deadline.addEventListener(
        'abort',
        () => {
          starved = this.work.waiting > 0;
        },
        { once: true }
      );
      runSignal = anySignal([taskSignal, deadline, this.work.stopSignal]);
      const { signal } = runSignal;
      const accounts = new Map<string, ServiceAccountLookup>();

      // Bindings an older node wrote during an upgrade have no binding key, so the sweep cannot
      // reach them. Each run gives one page of them their key, which the next pass then reads.
      // Writing the key also takes them out of this query, so every run gets further through them.
      const unkeyed = await this.work.run(signal, () =>
        this.store.findUnkeyedPage({
          cutoff,
          size: Math.min(this.limits.pageSize, this.limits.scanBudget),
        })
      );
      if (unkeyed.length > 0) {
        counts.scanned += unkeyed.length;
        await this.backfillKeys(unkeyed, signal);
      }

      while (counts.scanned < this.limits.scanBudget) {
        const size = Math.min(this.limits.pageSize, this.limits.scanBudget - counts.scanned);
        const page = await this.work.run(signal, () =>
          this.store.findPageForSweep({ cutoff, afterKey, size })
        );
        const workloads = await this.resolveWorkloads(
          page.map(({ binding }) => binding),
          signal
        );

        // Checkpoint after each chunk, so slow calls cannot keep a whole page from counting.
        for (let offset = 0; offset < page.length; offset += this.limits.chunkSize) {
          const chunk = page.slice(offset, offset + this.limits.chunkSize);
          await this.processChunk(
            chunk.map(({ binding }) => binding),
            { accounts, workloads, counts },
            signal
          );
          counts.scanned += chunk.length;
          afterKey = chunk[chunk.length - 1].sortKey;
        }

        if (page.length < size) {
          this.logger.info(
            `Finished a pass over service account workload bindings${
              this.dryRun ? ' (dry run)' : ''
            }.`
          );
          return this.toResult({}, counts);
        }
      }
    } catch (e) {
      // A call that a stop cuts short rejects with REAPER_INTERRUPTED, so any other error is real,
      // even when the run is stopping too.
      if (e !== REAPER_INTERRUPTED) {
        if (!isRetryableSearchError(e)) {
          throw e;
        }
        return { state: toState(afterKey), error: e };
      }
      if (starved) {
        this.logger.warn(
          `Stopped the stale binding cleanup after ${counts.scanned} binding(s): the run reached its time budget while waiting for an I/O slot. Earlier calls still hold all ${this.limits.concurrency} of them.`
        );
      } else if (deadline.aborted) {
        this.logger.debug(
          `Stopped the stale binding cleanup after ${counts.scanned} binding(s): the run reached its time budget.`
        );
      }
    } finally {
      deadline.dispose();
      runSignal?.dispose();
      this.logSummary(counts);
    }

    return this.toResult(toState(afterKey), counts);
  }

  async stop(): Promise<void> {
    const outstanding = await this.work.stop();
    if (outstanding > 0) {
      this.logger.warn(
        `Stopped waiting for ${outstanding} outstanding binding delete(s) at shutdown. Their outcomes are not yet known.`
      );
    }
  }

  /**
   * Reports a run in which no account lookup succeeded as failed. It may have read every binding,
   * but it could check none of them against its account. The task logs the error, so it is not
   * logged here.
   */
  private toResult(
    state: StaleBindingReaperState,
    { lookups: { answered, failed } }: RunCounts
  ): StaleBindingReaperResult {
    if (failed === 0 || answered > 0) {
      return { state };
    }
    const error = new Error(
      `Unable to look up any of the ${failed} service account(s) the run checked. Their bindings wait for the next pass.`
    );
    return { state, error };
  }

  /**
   * Resolves the workloads of a page's registered bindings in one call. The answers are used for
   * the rest of the page, as the account lookups are used for the rest of the run.
   */
  private async resolveWorkloads(
    bindings: ServiceAccountWorkloadBinding[],
    signal: AbortSignal
  ): Promise<Map<ServiceAccountWorkloadBinding, ResolvedServiceAccountWorkload>> {
    const resolved = new Map<ServiceAccountWorkloadBinding, ResolvedServiceAccountWorkload>();
    const registered = bindings.filter((binding) => this.isRegistered(binding));
    if (registered.length === 0) {
      return resolved;
    }

    const results = await this.work.run(signal, (callSignal) =>
      this.workloadTypes.resolveBoundWorkloads(registered, {
        signal: callSignal,
        purpose: 'cleanup',
      })
    );
    // An abort turns every unanswered workload into `unknown`, which would make this page look
    // checked when it was not.
    if (signal.aborted) throw REAPER_INTERRUPTED;

    registered.forEach((binding, index) => resolved.set(binding, results[index]));
    return resolved;
  }

  /**
   * Verifies and reaps one contiguous chunk before the caller advances its cursor.
   */
  private async processChunk(
    chunk: ServiceAccountWorkloadBinding[],
    {
      accounts,
      workloads,
      counts,
    }: {
      accounts: Map<string, ServiceAccountLookup>;
      workloads: Map<ServiceAccountWorkloadBinding, ResolvedServiceAccountWorkload>;
      counts: RunCounts;
    },
    signal: AbortSignal
  ): Promise<void> {
    await this.lookUpAccounts(chunk, accounts, counts.lookups, signal);

    const candidates = chunk.flatMap((binding) => {
      const reason = this.getReason(binding, {
        account: accounts.get(binding.serviceAccountId),
        workload: workloads.get(binding),
      });
      return reason ? [{ binding, reason }] : [];
    });

    await finishGroup(
      candidates.map(async ({ binding, reason }) => {
        const removed = await this.reap(binding, reason, signal);
        if (removed) counts.reaped[reason] = (counts.reaped[reason] ?? 0) + 1;
      })
    );

    if (signal.aborted) throw REAPER_INTERRUPTED;
  }

  /** Looks up each account of the chunk that this run has not looked up yet. */
  private async lookUpAccounts(
    chunk: ServiceAccountWorkloadBinding[],
    accounts: Map<string, ServiceAccountLookup>,
    lookups: RunCounts['lookups'],
    signal: AbortSignal
  ): Promise<void> {
    const ids = [...new Set(chunk.map(({ serviceAccountId }) => serviceAccountId))].filter(
      (id) => !accounts.has(id)
    );

    await finishGroup(
      ids.map(async (id) => {
        let lookup: ServiceAccountLookup;
        try {
          lookup = await this.work.run(
            signal,
            (callSignal) => this.backend.lookupAccountAsInternalUser(id, { signal: callSignal }),
            this.limits.callTimeoutMs
          );
        } catch (e) {
          // The run is stopping. Anything else is a failed lookup, which says nothing.
          if (e === REAPER_INTERRUPTED) throw e;
          lookup = { status: 'unknown' };
        }
        if (lookup.status === 'unknown') {
          lookups.failed++;
          this.metrics.accountLookupUnknown.add(1);
        } else {
          lookups.answered++;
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
    }: {
      account: ServiceAccountLookup | undefined;
      workload: ResolvedServiceAccountWorkload | undefined;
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
    // The coordinates come from an unverified search hit, so only a pair this node registered is
    // recorded as it is.
    const workloadAttributes = toWorkloadAttributes(
      toRegisteredWorkload(this.workloadTypes, binding)
    );

    let verification: WorkloadBindingVerification;
    try {
      verification = await this.work.run(
        signal,
        () => this.store.verifyUnchanged(coordinates, binding, 'reaper'),
        this.limits.callTimeoutMs
      );
    } catch (e) {
      if (e === REAPER_INTERRUPTED) throw e;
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
        ...workloadAttributes,
        'kibana.service_account.binding_cleanup.reason': reason,
        'kibana.service_account.binding_cleanup.retained_cause': verification,
      });
      this.logger.debug(`Kept the binding of workload ${label}: ${verification}`);
      return false;
    }

    if (signal.aborted) throw REAPER_INTERRUPTED;
    if (this.dryRun) {
      this.metrics.reaped.add(1, {
        ...workloadAttributes,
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
            ...workloadAttributes,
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
        ...workloadAttributes,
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
   * Gives a page of unkeyed bindings their key. A binding whose write fails or runs out of time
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
          const keyed = await this.work.run(
            signal,
            () => this.store.setBindingKey({ pluginId, workloadType, workloadId, spaceId }),
            this.limits.callTimeoutMs
          );
          if (keyed) {
            written++;
          }
        } catch (e) {
          if (e === REAPER_INTERRUPTED) throw e;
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

  private isRegistered({
    pluginId,
    workloadType,
  }: Pick<ServiceAccountWorkloadBinding, 'pluginId' | 'workloadType'>): boolean {
    return this.workloadTypes.getWorkloadTypeName(pluginId, workloadType) !== undefined;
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
