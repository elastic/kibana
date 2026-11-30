/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { ChangeHistoryDocument } from '@kbn/change-history';
import type { SecurityPluginStart } from '@kbn/security-plugin-types-server';
import type {
  ListProvidersResponse,
  ObjectInsightsResponse,
  SearchProviderObjectsResponse,
} from '../../common';
import { DEFAULT_INSIGHTS_LIMIT, DEFAULT_OBJECT_SEARCH_SIZE } from '../../common';
import { buildVersionWindows } from '../domain/build_version_windows';
import { computeMetrics } from '../domain/compute_metrics';
import { formatFallbackSummary } from '../domain/format_fallback_summary';
import type { ProviderRegistry } from '../registry/provider_registry';
import type {
  ChangeHistoryScope,
  InsightsProvider,
  ProviderRequestContext,
  RawVersionMetrics,
} from '../types';
import { hasProviderPrivileges } from './authz';
import type { ChangeHistoryClientPool } from './change_history_pool';

interface InsightsServiceOptions {
  readonly registry: ProviderRegistry;
  readonly pool: ChangeHistoryClientPool;
  readonly security: SecurityPluginStart | undefined;
  readonly now?: () => number;
}

const AUTHORIZED_SCOPE_BRAND = Symbol('AuthorizedObjectAccess');

/** History is read as the internal user, so only a provider-authorized object may be read. */
interface AuthorizedObjectAccess {
  readonly objectId: string;
  readonly scope: ChangeHistoryScope;
  readonly title?: string;
  readonly [AUTHORIZED_SCOPE_BRAND]: true;
}

const authorizeObject = async (
  provider: InsightsProvider,
  ctx: ProviderRequestContext,
  objectId: string
): Promise<AuthorizedObjectAccess> => {
  if (provider.changeHistoryScope !== undefined) {
    const { title } = await provider.authorize(ctx, objectId);
    return { objectId, title, scope: provider.changeHistoryScope, [AUTHORIZED_SCOPE_BRAND]: true };
  }
  const { title, changeHistoryScope } = await provider.authorize(ctx, objectId);
  return { objectId, title, scope: changeHistoryScope, [AUTHORIZED_SCOPE_BRAND]: true };
};

export class InsightsService {
  private readonly registry: ProviderRegistry;
  private readonly pool: ChangeHistoryClientPool;
  private readonly security: SecurityPluginStart | undefined;
  private readonly now: () => number;

  constructor({ registry, pool, security, now = Date.now }: InsightsServiceOptions) {
    this.registry = registry;
    this.pool = pool;
    this.security = security;
    this.now = now;
  }

  async listProviders(ctx: ProviderRequestContext): Promise<ListProvidersResponse> {
    const providers = this.registry.list();
    const allowed = await Promise.all(
      providers.map((provider) => this.canUseProvider(ctx, provider))
    );
    return {
      providers: providers
        .filter((_provider, index) => allowed[index])
        .map(({ id, label, metrics, searchObjects }) => ({
          id,
          label,
          metrics,
          supportsSearch: searchObjects !== undefined,
        })),
    };
  }

  async searchProviderObjects(
    ctx: ProviderRequestContext,
    {
      providerId,
      search,
      size = DEFAULT_OBJECT_SEARCH_SIZE,
    }: { readonly providerId: string; readonly search?: string; readonly size?: number }
  ): Promise<SearchProviderObjectsResponse> {
    const provider = await this.getUsableProvider(ctx, providerId);
    if (!provider.searchObjects) return { objects: [] };
    return { objects: await provider.searchObjects(ctx, { search, size }) };
  }

  async getObjectInsights(
    ctx: ProviderRequestContext,
    {
      providerId,
      objectId,
      limit = DEFAULT_INSIGHTS_LIMIT,
    }: { readonly providerId: string; readonly objectId: string; readonly limit?: number }
  ): Promise<ObjectInsightsResponse> {
    const provider = await this.getUsableProvider(ctx, providerId);
    const authorized = await authorizeObject(provider, ctx, objectId);
    const newestFirstDocuments = await this.fetchAuthorizedHistory(authorized, {
      spaceId: ctx.spaceId,
      size: limit + 1,
    });

    const { entries, queryableWindows, hasMore } = buildVersionWindows(newestFirstDocuments, {
      limit,
      nowMs: this.now(),
      isInactiveVersion: provider.isInactiveVersion?.bind(provider),
    });
    const rawMetrics: RawVersionMetrics =
      queryableWindows.length > 0
        ? await provider.getMetrics(ctx, { objectId, windows: queryableWindows })
        : {};

    return {
      providerId,
      objectId,
      objectTitle: authorized.title,
      metricDefinitions: provider.metrics,
      versions: entries.map(({ document, previousDocument, window }) => ({
        window,
        action: document.event.action,
        actor: { username: document.user.name, fullName: document.user.full_name },
        changeSummary:
          provider.summarizeChange?.(document, previousDocument) ?? formatFallbackSummary(document),
        metrics: computeMetrics(provider.metrics, window, rawMetrics[window.versionId]),
      })),
      hasMore,
    };
  }

  private async fetchAuthorizedHistory(
    { objectId, scope }: AuthorizedObjectAccess,
    { spaceId, size }: { readonly spaceId: string; readonly size: number }
  ): Promise<readonly ChangeHistoryDocument[]> {
    const client = await this.pool.get(scope).catch((error: Error) => {
      throw Boom.serverUnavailable(error.message);
    });
    const { items } = await client.getHistory(spaceId, scope.objectType, objectId, { size });
    return items;
  }

  private canUseProvider(ctx: ProviderRequestContext, provider: InsightsProvider) {
    return hasProviderPrivileges({
      request: ctx.request,
      spaceId: ctx.spaceId,
      security: this.security,
      requiredPrivileges: provider.requiredPrivileges,
    });
  }

  private async getUsableProvider(
    ctx: ProviderRequestContext,
    providerId: string
  ): Promise<InsightsProvider> {
    const provider = this.registry.get(providerId);
    if (!provider) {
      throw Boom.notFound(`Change history insights provider [${providerId}] not found`);
    }
    if (!(await this.canUseProvider(ctx, provider))) {
      throw Boom.forbidden(
        `Missing privileges for change history insights provider [${providerId}]`
      );
    }
    return provider;
  }
}
