/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import {
  type Attributes,
  type Counter,
  type Histogram,
  type Meter,
  metrics,
  ValueType,
} from '@opentelemetry/api';

import type { CoreSecurityDelegateServiceAccounts } from '@kbn/core-security-server';
import { UIAM_ERROR_CODES } from '@kbn/core-security-server';

import type { ServiceAccountExchangeRefusal } from './exchange_refused_error';
import { ServiceAccountExchangeRefusedError } from './exchange_refused_error';
import { ServiceAccountTokenExchangeError } from './token_exchange_error';
import { getErrorStatusCode } from '../errors';

/**
 * Scope of every service account metric. Core's workload resolution metrics use the same scope, so
 * one filter on `scope.name` finds them all.
 */
export const SERVICE_ACCOUNTS_METER_NAME = 'kibana.security.service_accounts';

/** Which backend served the call. The two are mutually exclusive per deployment. */
export type ServiceAccountsBackendType = 'stack' | 'uiam';

/** A change to an account or to a workload binding. */
export type ServiceAccountOperation = 'create' | 'delete' | 'workload_bind' | 'workload_unbind';

/**
 * Why a token exchange ran. `initial` is the mint that creates a bound request, `reauthenticate` a
 * re-mint after Elasticsearch or a Kibana self call answered 401, and `self_call` a refresh before a
 * Kibana self call that would outlive the current token.
 */
export type ServiceAccountTokenExchangeTrigger = 'initial' | 'reauthenticate' | 'self_call';

/** Why a bound request's credential is renewed. The initial mint is counted by the assume metrics. */
export type ServiceAccountCredentialRefreshTrigger = Exclude<
  ServiceAccountTokenExchangeTrigger,
  'initial'
>;

/**
 * How one call to renew a bound request's credential ended. Only the caller that started a renewal
 * records `minted`, `failed` or `refused`, once Kibana's immediate retry is done:
 *
 * - `minted`: the replacement was installed on the request.
 * - `failed`: the renewal failed for now, and further renewals are backed off.
 * - `refused`: the renewal failed for good. The request will never get a replacement.
 * - `joined`: the caller waited on a renewal another caller had started.
 * - `reused`: the current token was fresh enough, so nothing was minted.
 * - `backoff`: the caller tried while renewals were backed off.
 * - `latched`: the caller hit the saved refusal of an earlier renewal.
 */
export type ServiceAccountCredentialRefreshResult =
  | 'minted'
  | 'failed'
  | 'refused'
  | 'joined'
  | 'reused'
  | 'backoff'
  | 'latched';

/**
 * Why a workload binding check refused or failed a mint, as decided where the check ran. A
 * transient failure to read the binding is `binding_unavailable`.
 */
export type ServiceAccountBindingFailureType =
  | 'binding_unavailable'
  | 'binding_not_found'
  | 'binding_integrity'
  | 'account_mismatch';

/** Why a renewal ended in `failed` or `refused`. */
export type ServiceAccountCredentialRefreshErrorType =
  | ServiceAccountBindingFailureType
  | ServiceAccountTokenExchangeErrorType;

/** Why a stored workload binding failed integrity verification. */
export type ServiceAccountBindingIntegrityReason =
  | 'decryption_failed'
  | 'canary_missing'
  | 'coordinates_mismatch';

/**
 * Which caller read the binding that failed integrity verification:
 *
 * - `assume`: the binding lookup and any recheck before a workload's scoped request exists.
 * - `remint`: the recheck before a renewal of a scoped request's credential.
 * - `get`: a plugin reading its workload's binding, or the summary of its account.
 * - `prior_binding`: the read of the binding a bind or an unbind replaces or removes.
 * - `bound_workloads`: the reads that list an account's workloads, or check them before a delete.
 * - `reaper`: the stale binding cleanup, just before it removes a binding.
 */
export type ServiceAccountBindingReader =
  | 'assume'
  | 'remint'
  | 'get'
  | 'prior_binding'
  | 'bound_workloads'
  | 'reaper';

/** Which resource a failed create could not roll back, and so left behind. */
export type ServiceAccountRollbackResource = 'token' | 'account' | 'credential';

/**
 * Why a workload could not assume its service account. The binding reasons are decided by a
 * binding check, before the first mint or before its retry. The rest come from the first mint, see
 * {@link getTokenExchangeErrorType}.
 */
export type ServiceAccountAssumeErrorType =
  | 'unavailable'
  | ServiceAccountBindingFailureType
  | ServiceAccountTokenExchangeErrorType;

/** UIAM's answers about the account itself, keyed by its error code in `UIAM_ACCOUNT_ERROR_TYPES`. */
type UiamAccountErrorType = 'account_not_found' | 'account_revoked' | 'account_access_denied';

/**
 * An upstream failure with no more specific reason. `exchange_unavailable` may pass on a retry,
 * `exchange_rejected` will not.
 */
type UpstreamErrorType = 'exchange_unavailable' | 'exchange_rejected';

/**
 * Why a token exchange failed, grouped by who decided it:
 *
 * - {@link UiamAccountErrorType}: UIAM, about the account.
 * - {@link ServiceAccountExchangeRefusal}: Kibana, before it called upstream. `account_not_found`
 *   is in both groups, because Kibana holding no credential means the same as UIAM knowing no
 *   account.
 * - {@link UpstreamErrorType}: upstream, with no more specific reason.
 * - `exchange_refused`: a client error Kibana raised without a refusal reason. Every refusal Kibana
 *   makes has one, so this marks a new refusal that still needs one.
 * - `_OTHER`: anything else.
 */
export type ServiceAccountTokenExchangeErrorType =
  | UiamAccountErrorType
  | ServiceAccountExchangeRefusal
  | UpstreamErrorType
  | 'exchange_refused'
  | '_OTHER';

/**
 * Seconds, with more boundaries between 50 and 500ms, where most exchanges fall, and a long tail
 * for an upstream that is slow to answer.
 */
const DURATION_BUCKET_BOUNDARIES = [
  0.01, 0.025, 0.05, 0.075, 0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.65, 0.8, 1, 1.5, 2, 3, 5, 7.5,
  10, 20,
];

/**
 * Token exchanges one scoped request made, from its initial mint until its release. Most make one,
 * so the boundaries tell one from two and from a few.
 */
const EXCHANGE_ATTEMPTS_BUCKET_BOUNDARIES = [1, 2, 3, 4, 5, 10, 20, 50, 100];

/**
 * Changes in one bulk binding update, which Core caps at
 * `SERVICE_ACCOUNT_WORKLOAD_BINDING_CHANGES_MAX`. The boundaries tell an empty batch, a batch of one
 * and a full batch of 1,000 from the rest.
 */
const BULK_SIZE_BUCKET_BOUNDARIES = [0, 1, 2, 5, 10, 25, 50, 100, 250, 500, 999, 1000];

const UIAM_ACCOUNT_ERROR_TYPES: Readonly<Record<string, UiamAccountErrorType>> = {
  [UIAM_ERROR_CODES.ORGANIZATION_SERVICE_ACCOUNT_NOT_FOUND]: 'account_not_found',
  [UIAM_ERROR_CODES.ORGANIZATION_SERVICE_ACCOUNT_REVOKED]: 'account_revoked',
  [UIAM_ERROR_CODES.AUTHZ_DENY]: 'account_access_denied',
};

/**
 * The UIAM error codes recorded as they are. Any other code is recorded as `_OTHER`, so an
 * unexpected answer from UIAM cannot grow the attribute's cardinality.
 */
const KNOWN_UIAM_ERROR_CODES: ReadonlySet<string> = new Set(Object.values(UIAM_ERROR_CODES));

/** Classifies a failed token exchange, or a refusal Kibana made in its place. */
export const getTokenExchangeErrorType = (error: unknown): ServiceAccountTokenExchangeErrorType => {
  if (error instanceof ServiceAccountTokenExchangeError) {
    const accountErrorType =
      error.errorCode !== undefined ? UIAM_ACCOUNT_ERROR_TYPES[error.errorCode] : undefined;
    if (accountErrorType) {
      return accountErrorType;
    }
    return error.retryable ? 'exchange_unavailable' : 'exchange_rejected';
  }

  if (error instanceof ServiceAccountExchangeRefusedError) {
    return error.refusal;
  }

  if (Boom.isBoom(error) && error.output.statusCode < 500) {
    return 'exchange_refused';
  }

  return '_OTHER';
};

/**
 * The upstream status of a failed exchange, or the status of a refusal Kibana made in its place.
 * `undefined` when there was neither, such as a transport failure.
 */
const getStatusCode = (error: unknown): number | undefined => {
  if (error instanceof ServiceAccountTokenExchangeError) {
    return error.statusCode;
  }
  return Boom.isBoom(error) ? error.output.statusCode : undefined;
};

/**
 * The error type of a failed operation: its HTTP status when it has one, otherwise `_OTHER`. Reads
 * the status of Elasticsearch errors too, which the stack backend lets through unwrapped.
 */
export const getOperationErrorType = (error: unknown): string => {
  const statusCode =
    typeof error === 'object' && error !== null ? getErrorStatusCode(error) : undefined;
  return typeof statusCode === 'number' ? String(statusCode) : '_OTHER';
};

interface OperationParams {
  operation: ServiceAccountOperation;
  backend: ServiceAccountsBackendType;
  /** Absent on success. */
  errorType?: string;
  /** Set for the workload operations only. */
  workload?: WorkloadAttributes;
  /** Set for a successful `workload_unbind` only: whether there was no binding to remove. */
  noop?: boolean;
}

/** The workload type a metric is recorded for, as the plugin that owns it registered it. */
export interface ServiceAccountMetricsWorkload {
  pluginId: string;
  workloadType: string;
}

type WorkloadAttributes = ServiceAccountMetricsWorkload;

/**
 * The workload attributes of a binding read from an unverified search hit. A pair this node has not
 * registered is recorded as `_OTHER`, so stored values cannot grow the attributes' cardinality. A
 * local miss says nothing about whether the binding is stale: another node may register the type.
 */
export const toRegisteredWorkload = (
  workloadTypes: Pick<CoreSecurityDelegateServiceAccounts, 'getWorkloadTypeName'>,
  { pluginId, workloadType }: ServiceAccountMetricsWorkload
): ServiceAccountMetricsWorkload =>
  workloadTypes.getWorkloadTypeName(pluginId, workloadType) !== undefined
    ? { pluginId, workloadType }
    : { pluginId: '_OTHER', workloadType: '_OTHER' };

/**
 * The reasons binding checks gave for the errors they threw, keyed by the error. Two of them share
 * a 403, so the reason cannot be read off the error afterwards.
 */
const bindingFailureTypes = new WeakMap<object, ServiceAccountBindingFailureType>();

/** Records why a binding check threw `error`, for the renewal and assume metrics. */
export const markBindingFailure = <E extends Error>(
  error: E,
  type: ServiceAccountBindingFailureType
): E => {
  bindingFailureTypes.set(error, type);
  return error;
};

/** Why a binding check threw `error`, when the check recorded it. */
export const getBindingFailureType = (
  error: unknown
): ServiceAccountBindingFailureType | undefined =>
  typeof error === 'object' && error !== null ? bindingFailureTypes.get(error) : undefined;

/**
 * Classifies an error a binding check threw: by the reason the check marked it with, else as
 * `binding_unavailable` when it failed for now, else as `_OTHER`. `terminal` is whether the error
 * ends renewal, see `isTerminalMintFailure`. An unmarked 403 or 404 is not taken for a reason.
 */
export const getBindingCheckErrorType = (
  error: unknown,
  { terminal }: { terminal: boolean }
): ServiceAccountBindingFailureType | '_OTHER' =>
  getBindingFailureType(error) ?? (terminal ? '_OTHER' : 'binding_unavailable');

interface CredentialRefreshParams {
  backend: ServiceAccountsBackendType;
  /** Absent for a request that was not created for a workload. */
  workload?: WorkloadAttributes;
  trigger: ServiceAccountCredentialRefreshTrigger;
  result: ServiceAccountCredentialRefreshResult;
  /** Set for `failed` and `refused` only. */
  errorType?: ServiceAccountCredentialRefreshErrorType;
}

interface BindingIntegrityFailureParams {
  workload: WorkloadAttributes;
  reason: ServiceAccountBindingIntegrityReason;
  reader: ServiceAccountBindingReader;
}

interface ExchangeAttemptsParams {
  backend: ServiceAccountsBackendType;
  /** Absent for a request that was not created for a workload. */
  workload?: WorkloadAttributes;
  attempts: number;
}

interface BindingBulkSizeParams {
  pluginId: string;
  size: number;
}

interface TokenExchangeParams {
  backend: ServiceAccountsBackendType;
  trigger: ServiceAccountTokenExchangeTrigger;
}

interface AssumeParams {
  backend: ServiceAccountsBackendType;
  workload: WorkloadAttributes;
}

/**
 * The outcome of one workload's attempt to assume its service account. Only the first call counts,
 * so a failure can be reported where its reason is known and again, as a fallback, where it is
 * caught.
 */
export interface ServiceAccountAssumeAttempt {
  succeeded(): void;
  failed(errorType: ServiceAccountAssumeErrorType): void;
}

/** The attributes that name a workload type on every service account metric. */
export const toWorkloadAttributes = ({
  pluginId,
  workloadType,
}: WorkloadAttributes): Attributes => ({
  'kibana.plugin.id': pluginId,
  'kibana.service_account.workload.type': workloadType,
});

const toOutcomeAttributes = (errorType: string | undefined): Attributes =>
  errorType === undefined
    ? { outcome: 'success' }
    : { outcome: 'failure', 'error.type': errorType };

/**
 * OpenTelemetry metrics for service accounts.
 *
 * Every attempt is counted on a counter, and timed attempts also on a histogram. The counter is what
 * a success-rate SLO sums. The histogram is recorded for failures too, so a percentile SLO should
 * filter on `outcome: "success"`: failures tend to return faster and would hide a slow upstream.
 *
 * Account, workload and execution IDs are never attributes. Plugin IDs and workload types are, since
 * plugins register a small, fixed set of them.
 */
export class ServiceAccountsMetrics {
  private readonly operationCount: Counter<Attributes>;
  private readonly rollbackFailureCount: Counter<Attributes>;
  private readonly tokenExchangeCount: Counter<Attributes>;
  private readonly tokenExchangeDuration: Histogram<Attributes>;
  private readonly assumeCount: Counter<Attributes>;
  private readonly assumeDuration: Histogram<Attributes>;
  private readonly credentialRefreshCount: Counter<Attributes>;
  private readonly bindingIntegrityFailureCount: Counter<Attributes>;
  private readonly exchangeAttempts: Histogram<Attributes>;
  private readonly bindingBulkSize: Histogram<Attributes>;

  constructor(meter: Meter = metrics.getMeter(SERVICE_ACCOUNTS_METER_NAME)) {
    this.operationCount = meter.createCounter('kibana.security.service_accounts.operation.count', {
      description:
        'Number of attempts to create or delete a service account, or to bind or unbind a ' +
        'workload, partitioned by operation and outcome.',
      unit: '{operation}',
      valueType: ValueType.INT,
    });

    this.rollbackFailureCount = meter.createCounter(
      'kibana.security.service_accounts.create.rollback.failure.count',
      {
        description:
          'Number of resources a failed service account create could not roll back, and so left ' +
          'behind for an operator to remove.',
        unit: '{resource}',
        valueType: ValueType.INT,
      }
    );

    this.tokenExchangeCount = meter.createCounter(
      'kibana.security.service_accounts.token_exchange.count',
      {
        description:
          'Number of attempts to exchange a service account for a short-lived token, partitioned ' +
          'by backend, trigger and outcome.',
        unit: '{exchange}',
        valueType: ValueType.INT,
      }
    );

    this.tokenExchangeDuration = meter.createHistogram(
      'kibana.security.service_accounts.token_exchange.duration',
      {
        description: 'Time a service account token exchange took, successful or not.',
        unit: 's',
        valueType: ValueType.DOUBLE,
        advice: { explicitBucketBoundaries: DURATION_BUCKET_BOUNDARIES },
      }
    );

    this.assumeCount = meter.createCounter('kibana.security.service_accounts.assume.count', {
      description:
        'Number of attempts by a workload to assume the service account it is bound to, ' +
        'partitioned by workload type and outcome.',
      unit: '{attempt}',
      valueType: ValueType.INT,
    });

    this.assumeDuration = meter.createHistogram(
      'kibana.security.service_accounts.assume.duration',
      {
        description:
          'Time from the start of an attempt to assume a service account until the workload has ' +
          'its first credential, or the attempt failed. Covers the binding check and the first ' +
          'token exchange.',
        unit: 's',
        valueType: ValueType.DOUBLE,
        advice: { explicitBucketBoundaries: DURATION_BUCKET_BOUNDARIES },
      }
    );

    this.credentialRefreshCount = meter.createCounter(
      'kibana.security.service_accounts.credential_refresh.count',
      {
        description:
          'Number of calls that needed a renewed credential for a service account bound request, ' +
          'partitioned by backend, workload type, trigger and result. A renewal is counted once, ' +
          'after any immediate retry.',
        unit: '{refresh}',
        valueType: ValueType.INT,
      }
    );

    this.bindingIntegrityFailureCount = meter.createCounter(
      'kibana.security.service_accounts.workload_bindings.integrity.failure.count',
      {
        description:
          'Number of workload binding reads that failed integrity verification, partitioned by ' +
          'workload type, reason and reader. Counts reads, not bindings.',
        unit: '{read}',
        valueType: ValueType.INT,
      }
    );

    this.exchangeAttempts = meter.createHistogram(
      'kibana.security.service_accounts.execution.exchange_attempts',
      {
        description:
          'Token exchanges Kibana started for one service account bound request, from its ' +
          'initial mint until its release, including failures and immediate retries. A ' +
          'connection failure counts even though the exchange never reached upstream.',
        unit: '{exchange}',
        valueType: ValueType.INT,
        advice: { explicitBucketBoundaries: EXCHANGE_ATTEMPTS_BUCKET_BOUNDARIES },
      }
    );

    this.bindingBulkSize = meter.createHistogram(
      'kibana.security.service_accounts.workload_bindings.bulk.size',
      {
        description: 'Number of changes in one bulk update of workload bindings.',
        unit: '{change}',
        valueType: ValueType.INT,
        advice: { explicitBucketBoundaries: BULK_SIZE_BUCKET_BOUNDARIES },
      }
    );
  }

  recordOperation({ operation, backend, errorType, workload, noop }: OperationParams): void {
    this.operationCount.add(1, {
      'kibana.service_account.operation': operation,
      'kibana.service_account.backend': backend,
      ...(workload ? toWorkloadAttributes(workload) : {}),
      ...(noop !== undefined ? { 'kibana.service_account.operation.noop': noop } : {}),
      ...toOutcomeAttributes(errorType),
    });
  }

  recordCredentialRefresh({
    backend,
    workload,
    trigger,
    result,
    errorType,
  }: CredentialRefreshParams): void {
    this.credentialRefreshCount.add(1, {
      'kibana.service_account.backend': backend,
      ...(workload ? toWorkloadAttributes(workload) : {}),
      'kibana.service_account.credential_refresh.trigger': trigger,
      'kibana.service_account.credential_refresh.result': result,
      ...((result === 'failed' || result === 'refused') && errorType !== undefined
        ? { 'error.type': errorType }
        : {}),
    });
  }

  recordBindingIntegrityFailure({ workload, reason, reader }: BindingIntegrityFailureParams): void {
    this.bindingIntegrityFailureCount.add(1, {
      ...toWorkloadAttributes(workload),
      'kibana.service_account.binding.integrity.reason': reason,
      'kibana.service_account.binding.integrity.reader': reader,
    });
  }

  recordExchangeAttempts({ backend, workload, attempts }: ExchangeAttemptsParams): void {
    this.exchangeAttempts.record(attempts, {
      'kibana.service_account.backend': backend,
      ...(workload ? toWorkloadAttributes(workload) : {}),
    });
  }

  recordBindingBulkSize({ pluginId, size }: BindingBulkSizeParams): void {
    this.bindingBulkSize.record(size, { 'kibana.plugin.id': pluginId });
  }

  recordRollbackFailure(resource: ServiceAccountRollbackResource): void {
    this.rollbackFailureCount.add(1, { 'kibana.service_account.rollback.resource': resource });
  }

  /** Runs one token exchange and records how it went. Resolves or rejects as the exchange does. */
  async measureTokenExchange<T>(
    { backend, trigger }: TokenExchangeParams,
    exchange: () => Promise<T>
  ): Promise<T> {
    const start = performance.now();
    const record = (failure?: unknown) => {
      const attributes: Attributes = {
        'kibana.service_account.backend': backend,
        'kibana.service_account.token_exchange.trigger': trigger,
        ...toOutcomeAttributes(
          failure === undefined ? undefined : getTokenExchangeErrorType(failure)
        ),
      };
      if (failure !== undefined) {
        const statusCode = getStatusCode(failure);
        if (statusCode !== undefined) {
          attributes['http.response.status_code'] = statusCode;
        }
        if (failure instanceof ServiceAccountTokenExchangeError) {
          attributes['kibana.service_account.token_exchange.retryable'] = failure.retryable;
          if (failure.errorCode !== undefined) {
            attributes['kibana.uiam.error.code'] = KNOWN_UIAM_ERROR_CODES.has(failure.errorCode)
              ? failure.errorCode
              : '_OTHER';
          }
        }
      }
      this.tokenExchangeCount.add(1, attributes);
      this.tokenExchangeDuration.record((performance.now() - start) / 1000, attributes);
    };

    let result: T;
    try {
      result = await exchange();
    } catch (e) {
      // A rejection with no reason still counts as a failure.
      record(e ?? new Error('Service account token exchange failed.'));
      throw e;
    }
    record();
    return result;
  }

  /** Starts timing one workload's attempt to assume its service account. */
  startAssume({ backend, workload }: AssumeParams): ServiceAccountAssumeAttempt {
    const start = performance.now();
    let recorded = false;
    const record = (errorType?: ServiceAccountAssumeErrorType) => {
      if (recorded) {
        return;
      }
      recorded = true;
      const attributes: Attributes = {
        'kibana.service_account.backend': backend,
        ...toWorkloadAttributes(workload),
        ...toOutcomeAttributes(errorType),
      };
      this.assumeCount.add(1, attributes);
      this.assumeDuration.record((performance.now() - start) / 1000, attributes);
    };

    return {
      succeeded: () => record(),
      failed: (errorType) => record(errorType),
    };
  }
}

export const serviceAccountsMetrics = new ServiceAccountsMetrics();
