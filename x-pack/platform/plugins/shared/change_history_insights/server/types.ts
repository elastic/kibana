/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ChangeHistoryDocument } from '@kbn/change-history';
import type {
  ElasticsearchClient,
  KibanaRequest,
  SavedObjectsClientContract,
} from '@kbn/core/server';
import type { SecurityPluginStart } from '@kbn/security-plugin-types-server';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/server';
import type {
  MetricDefinition,
  ObjectInsightsResponse,
  VersionFieldChange,
  VersionWindow,
} from '../common';

/** The `(module, dataset, objectType)` tuple that locates an object's history in `.kibana_change_history`. */
export interface ChangeHistoryScope {
  readonly module: string;
  readonly dataset: string;
  readonly objectType: string;
}

/** Request-scoped clients handed to providers; only `asCurrentUser` so providers cannot bypass the caller's privileges. */
export interface ProviderRequestContext {
  readonly request: KibanaRequest;
  readonly spaceId: string;
  readonly esClient: {
    readonly asCurrentUser: ElasticsearchClient;
  };
  readonly savedObjectsClient: SavedObjectsClientContract;
}

/** Metric values keyed by `VersionWindow.versionId`, then by `MetricDefinition.id`. */
export type RawVersionMetrics = Readonly<Record<string, Readonly<Record<string, number | null>>>>;

interface InsightsProviderBase {
  readonly id: string;
  readonly label: string;
  readonly metrics: readonly MetricDefinition[];
  readonly requiredPrivileges?: readonly string[];
  getMetrics(
    ctx: ProviderRequestContext,
    params: { readonly objectId: string; readonly windows: readonly VersionWindow[] }
  ): Promise<RawVersionMetrics>;
  summarizeChange?(
    current: ChangeHistoryDocument,
    previous?: ChangeHistoryDocument
  ): string | undefined;
  /** Optional capped list of before/after field diffs between consecutive snapshots, excluding sensitive fields. */
  describeChanges?(
    current: ChangeHistoryDocument,
    previous?: ChangeHistoryDocument
  ): readonly VersionFieldChange[] | undefined;
  /** Marks a version that was live but switched off, so its counts are reported without a daily rate or comparison. */
  isInactiveVersion?(document: ChangeHistoryDocument): boolean;
}

interface StaticScopeInsightsProvider extends InsightsProviderBase {
  readonly changeHistoryScope: ChangeHistoryScope;
  /** Verify the caller can read `objectId` in `ctx.spaceId`; throw a Boom error (such as 403 or 404) to deny before history is read. */
  authorize(ctx: ProviderRequestContext, objectId: string): Promise<{ readonly title?: string }>;
}

interface DynamicScopeInsightsProvider extends InsightsProviderBase {
  readonly changeHistoryScope?: undefined;
  /** Verify the caller can read `objectId` in `ctx.spaceId` and return its history scope; throw a Boom error (such as 403 or 404) to deny before history is read. */
  authorize(
    ctx: ProviderRequestContext,
    objectId: string
  ): Promise<{ readonly title?: string; readonly changeHistoryScope: ChangeHistoryScope }>;
}

/** A registered object type. `authorize` always runs before change history is read for `objectId`. */
export type InsightsProvider = StaticScopeInsightsProvider | DynamicScopeInsightsProvider;

export interface ChangeHistoryInsightsPluginSetup {
  registerProvider(provider: InsightsProvider): void;
}

export interface GetObjectInsightsParams {
  readonly providerId: string;
  readonly objectId: string;
  readonly limit?: number;
}

export interface ChangeHistoryInsightsPluginStart {
  /** Returns insights for `objectId` as the request's user and space; throws a Boom error (such as 403 or 404) when access is denied. */
  getObjectInsights(
    request: KibanaRequest,
    params: GetObjectInsightsParams
  ): Promise<ObjectInsightsResponse>;
}

export type ChangeHistoryInsightsSetupDependencies = Record<string, never>;

export interface ChangeHistoryInsightsStartDependencies {
  readonly security?: SecurityPluginStart;
  readonly spaces?: SpacesPluginStart;
}
