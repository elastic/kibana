/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { KibanaRequest } from '@kbn/core-http-server';
import type {
  BindServiceAccountWorkloadParams,
  ServiceAccountWorkloadBinding,
  ServiceAccountWorkloadBindingChange,
  ServiceAccountWorkloadBindingChangeResult,
  ServiceAccountWorkloadCoordinates,
  ServiceAccountWorkloadRequestParams,
  ServiceAccountWorkloadRef,
  ServiceAccountSummary,
} from '@kbn/core-security-common';

import type { CoreAuditService } from './audit';
import type { CoreAuthenticationService, FakeRequestEnricher } from './authc';
import type { CoreAuthorizationService } from './authz';
import type { CoreScopedOlsService } from './ols';
import type { CoreServiceAccountsService } from './service_accounts';

/**
 * The contract exposed by the security provider for Core to
 * consume and re-expose via its security service.
 *
 * @public
 */
export interface CoreSecurityDelegateContract {
  authc: AuthenticationServiceContract;
  authz: AuthorizationServiceContract;
  audit: AuditServiceContract;
  serviceAccounts: ServiceAccountsServiceContract;
  /**
   * Binds a `profile_uid` to a fake request. The delegate owns the storage
   * (typically a WeakMap) consulted by its own `authc.getCurrentUser`. Core
   * re-exposes this via the one-shot
   * {@link SecurityServiceSetup.acquireFakeRequestEnricher} accessor.
   *
   * @internal
   */
  fakeRequestEnricher: FakeRequestEnricher;
}

/**
 * The authentication contract that the security provider must implement.
 * Mirrors {@link CoreAuthenticationService}; the delegate's `getCurrentUser`
 * is responsible for surfacing the synthetic user produced by
 * {@link CoreSecurityDelegateContract.fakeRequestEnricher}.
 *
 * @public
 */
export type AuthenticationServiceContract = CoreAuthenticationService;

/**
 * The authorization contract that the security provider must implement. Mirrors
 * {@link CoreAuthorizationService}, except that object-level security (OLS) can decline a request.
 *
 * @public
 */
export interface AuthorizationServiceContract extends Omit<CoreAuthorizationService, 'ols'> {
  /** Object-level security (OLS), or `null` when OLS is disabled in configuration. */
  ols: OlsServiceContract | null;
}

/**
 * The object-level security (OLS) contract that the security provider must implement.
 *
 * @public
 */
export interface OlsServiceContract {
  /**
   * Returns the service scoped to a request.
   *
   * @param request The request to scope the service to.
   * @returns The scoped service, or `undefined` when the provider can't enforce OLS for the
   *   request, for example because Kibana has no license from Elasticsearch yet. Core then uses a
   *   service that fails closed, as the Saved Objects client provider does with an OLS extension.
   */
  asScoped(request: KibanaRequest): CoreScopedOlsService | undefined;
}

export type AuditServiceContract = CoreAuditService;

/**
 * The service accounts contract that the security provider must implement: the plugin-agnostic
 * methods of {@link CoreServiceAccountsService}, plus its workload methods keyed by plugin.
 *
 * The workload methods take a plugin id as their first argument. Core supplies it from the plugin
 * context of the caller when it builds the plugin-scoped {@link CoreServiceAccountsService}, so a
 * plugin never names it and cannot reach another plugin's bindings. Core also refuses workload
 * types the plugin did not register before delegating here.
 *
 * @public
 */
export interface ServiceAccountsServiceContract extends Pick<
  CoreServiceAccountsService,
  'isEnabled' | 'create' | 'delete'
> {
  /**
   * Binds a workload to a service account, in the space of the request.
   *
   * @param pluginId - The id of the plugin that owns the workload.
   * @param request - The request, whose space the binding is created in.
   * @param params - The parameters.
   * @returns The workload binding.
   */
  bindWorkload(
    pluginId: string,
    request: KibanaRequest,
    params: BindServiceAccountWorkloadParams
  ): Promise<ServiceAccountWorkloadBinding>;

  /**
   * Unbinds a workload from a service account, in the space of the request.
   * @param pluginId - The id of the plugin that owns the workload.
   * @param request - The request, whose space the binding is removed from.
   * @param params - The parameters.
   * @returns Whether a binding existed and was removed.
   */
  unbindWorkload(
    pluginId: string,
    request: KibanaRequest,
    params: ServiceAccountWorkloadRef
  ): Promise<boolean>;

  /**
   * Binds and unbinds many workloads, in the space of the request.
   * @param pluginId - The id of the plugin that owns the workloads.
   * @param request - The request, whose space the bindings are changed in.
   * @param changes - The changes. Core has already checked them, so they are well formed, within
   * the limit, and name no workload twice.
   * @returns One result per change, in the order given.
   */
  bulkUpdateWorkloadBindings(
    pluginId: string,
    request: KibanaRequest,
    changes: readonly ServiceAccountWorkloadBindingChange[]
  ): Promise<ServiceAccountWorkloadBindingChangeResult[]>;

  /**
   * Retrieves a workload binding.
   * @param pluginId - The id of the plugin that owns the workload.
   * @param params - The parameters.
   * @returns The workload binding.
   */
  getWorkloadBinding(
    pluginId: string,
    params: ServiceAccountWorkloadCoordinates
  ): Promise<ServiceAccountWorkloadBinding | null>;

  /**
   * Names the account a workload is bound to, reading it as Kibana.
   * @param pluginId - The id of the plugin that owns the workload.
   * @param params - The parameters.
   * @returns The account's summary, or `null` when there is none to report.
   */
  getWorkloadServiceAccountSummary(
    pluginId: string,
    params: ServiceAccountWorkloadCoordinates
  ): Promise<ServiceAccountSummary | null>;

  /**
   * Executes a function for a workload, scoped to the Service Account.
   * @param pluginId - The id of the plugin that owns the workload.
   * @param params - The parameters for the workload.
   * @param fn - The function to execute.
   * @returns The result of the function.
   */
  withScopedRequestForWorkload<T>(
    pluginId: string,
    params: ServiceAccountWorkloadRequestParams,
    fn: (request: KibanaRequest) => Promise<T>
  ): Promise<T>;
}

/**
 * A bound workload, as {@link CoreSecurityDelegateServiceAccounts.resolveBoundWorkloads} takes it.
 *
 * @public
 */
export type ServiceAccountBoundWorkloadRef = Pick<
  ServiceAccountWorkloadBinding,
  'pluginId' | 'workloadType' | 'workloadId' | 'spaceId'
>;

/**
 * A bound workload resolved by its workload type. See {@link ServiceAccountWorkloadDetails} for
 * what each status means.
 *
 * @public
 */
export type ResolvedServiceAccountWorkload =
  | {
      status: 'present';
      /** Title of the workload, when its workload type returned one. */
      title?: string;
      /** Link to the workload, with the base path and the space of the binding already applied. */
      href?: string;
    }
  | { status: 'missing' }
  | { status: 'unknown' };

/**
 * Options for {@link CoreSecurityDelegateServiceAccounts.resolveBoundWorkloads}.
 *
 * @public
 */
export interface ResolveBoundWorkloadsOptions {
  /** Aborts the resolvers still running. Their workloads come back `unknown`. */
  signal?: AbortSignal;
  /**
   * What the result is for, recorded on the resolution metrics. Defaults to `display`.
   */
  purpose?: 'display' | 'cleanup';
}

/**
 * What Core exposes to the security provider about the workload types plugins register.
 *
 * @public
 */
export interface CoreSecurityDelegateServiceAccounts {
  /**
   * Returns the name a plugin registered for a workload type, or `undefined` when no loaded plugin
   * registered that type.
   */
  getWorkloadTypeName(pluginId: string, workloadType: string): string | undefined;

  /**
   * Resolves bound workloads through their workload types. Returns one entry per binding, in the
   * same order. Never rejects: a binding whose type has no resolver, or whose resolver fails, times
   * out, is aborted or returns something malformed, comes back `unknown`.
   */
  resolveBoundWorkloads(
    bindings: ReadonlyArray<ServiceAccountBoundWorkloadRef>,
    options?: ResolveBoundWorkloadsOptions
  ): Promise<ResolvedServiceAccountWorkload[]>;
}

/**
 * What Core hands back to the security provider when it registers its delegate.
 *
 * @public
 */
export interface CoreSecurityDelegateHandle {
  serviceAccounts: CoreSecurityDelegateServiceAccounts;
}
