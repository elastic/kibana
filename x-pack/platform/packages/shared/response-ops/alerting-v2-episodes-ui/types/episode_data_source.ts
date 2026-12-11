/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IconType } from '@elastic/eui';
import type { ApplicationStart } from '@kbn/core-application-browser';
import type { HttpStart } from '@kbn/core-http-browser';
import type { NotificationsStart } from '@kbn/core-notifications-browser';
import type { TimeRange } from '@kbn/es-query';
import type { RuleResponse } from '@kbn/alerting-v2-schemas';
import type { SnoozeCondition, SnoozeConditionOperator } from '@kbn/response-ops-alerts-apis/types';
import type {
  AlertEpisode,
  EpisodesFilterState,
  EpisodesSortState,
} from '../queries/episodes_query';
import type { HistogramBucketCount, TimeBucket } from '../utils/histogram_utils';
import type { EpisodeAction } from '../actions/types';
import type { EpisodeActionsDeps } from '../actions/create_episode_actions';
import type { CanWriteEpisode } from '../utils/episode_write_privilege';

export interface EpisodeDataSourceServices {
  http: HttpStart;
}

export interface EpisodeWriteAccessServices {
  application: ApplicationStart;
  http: HttpStart;
  notifications: NotificationsStart;
}

export interface EpisodeSearchField {
  name: string;
  type: string;
  esTypes: string[];
  searchable: boolean;
  aggregatable: boolean;
  subType?: { nested?: { path: string } };
}

interface EpisodeDataSourceBaseParams {
  services: EpisodeDataSourceServices;
  abortSignal?: AbortSignal;
}

export interface FetchSourceEpisodesParams extends EpisodeDataSourceBaseParams {
  pageSize: number;
  filterState?: EpisodesFilterState;
  sortState?: EpisodesSortState;
  timeRange?: TimeRange | null;
  extraSourceFields?: readonly string[];
}

export interface FetchSourceKpisParams extends EpisodeDataSourceBaseParams {
  filterState?: EpisodesFilterState;
  timeRange?: TimeRange | null;
}

export interface FetchSourceHistogramParams extends EpisodeDataSourceBaseParams {
  filterState?: EpisodesFilterState;
  timeRange?: TimeRange | null;
  breakdownField?: string;
  /** Time buckets the counts must be keyed by (`bucketStart` = `TimeBucket.start`). */
  buckets: TimeBucket[];
  /** Open episodes count only in buckets that start before this instant (epoch ms). */
  nowMs: number;
}

export interface FetchSourceTagOptionsParams extends EpisodeDataSourceBaseParams {
  timeRange?: TimeRange | null;
  /**
   * Text the user typed in the tags filter. When set, the source returns the tags starting with
   * it, including the tags of the rules its alerts were written from.
   */
  search?: string;
}

export interface ResolveSourceRulesParams extends EpisodeDataSourceBaseParams {
  ids: string[];
}

export interface FetchSourceSearchFieldsParams extends EpisodeDataSourceBaseParams {
  /** Narrows the fields to specific rule types. Defaults to every type the source covers. */
  ruleTypeIds?: string[];
}

export interface EpisodeSourceKpis {
  alerts_count: number;
  firing_rules: number;
  assigned_to_me: number;
  unassigned: number;
  acknowledged: number;
  snoozed: number;
}

export interface EpisodeSourceHistogram {
  counts: HistogramBucketCount[];
  isCapHit: boolean;
  /**
   * Alerts per breakdown value across the time range, used to rank which values get their own
   * series. Counts the source already folded carry the `HISTOGRAM_OTHER_BREAKDOWN` breakdown value.
   */
  breakdownTotals?: Record<string, number>;
}

export type EpisodeFetchErrorSurface = 'list' | 'kpis' | 'histogram';

export interface SourceActionResult {
  succeeded: number;
  failed: number;
  unchanged?: number;
  errors?: string[];
}

/** An expiry (`null` for indefinite) plus the conditions that lift the snooze early. */
export interface EpisodeSnoozePayload {
  snoozedUntil: string | null;
  conditions?: SnoozeCondition[];
  conditionOperator?: SnoozeConditionOperator;
}

/**
 * Extension that a data source registers to participate in a common episode action.
 */
export interface EpisodeActionExtension<TContext = void, TResult = SourceActionResult> {
  actionId: string;
  isCompatible: (ep: AlertEpisode) => boolean;
  execute: (episodes: AlertEpisode[], http: HttpStart, context?: TContext) => Promise<TResult>;
}

export interface SeverityExtension {
  value: string;
  label: string;
  color: string;
  sortRank: number;
}

export interface EpisodeDataSource {
  id: string;
  label: string;
  icon?: IconType;
  queryKeyPrefix: readonly unknown[];
  ruleTypeIds?: string[];
  fetchEpisodes: (params: FetchSourceEpisodesParams) => Promise<AlertEpisode[]>;
  fetchKpis?: (params: FetchSourceKpisParams) => Promise<EpisodeSourceKpis>;
  fetchHistogram?: (params: FetchSourceHistogramParams) => Promise<EpisodeSourceHistogram>;
  fetchTagOptions?: (params: FetchSourceTagOptionsParams) => Promise<string[]>;
  resolveRules?: (params: ResolveSourceRulesParams) => Promise<RuleResponse[]>;
  fetchSearchFields?: (params: FetchSourceSearchFieldsParams) => Promise<EpisodeSearchField[]>;
  actionExtensions?: Array<EpisodeActionExtension<any, any>>;
  /**
   * Whether the source's backend can evaluate snooze conditions, which gates the
   * condition based tab of the snooze modal. Defaults to `false` when omitted.
   */
  supportsConditionalSnooze?: boolean;
  /** Rule types backing the given rows, read from the source's own action context. */
  getRuleTypeIds?: (episodes: AlertEpisode[]) => string[];
  createActions?: (deps: EpisodeActionsDeps) => EpisodeAction[];
  /**
   * Resolves which of this source's alerts the user may modify. Called as a React hook, so it can
   * fetch authorization that is not exposed as a UI capability.
   */
  useWriteAccess: (services: EpisodeWriteAccessServices) => CanWriteEpisode;
  severityExtensions?: SeverityExtension[];
  getRuleDetailsHref?: (ruleId: string) => string | null;
}
