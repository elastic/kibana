/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ProfileFieldAccess } from './profile_restrictions';
import type { BoostLimits } from './profile_validation';

// Profiles and rules mirror the Elasticsearch `_boost` API responses.

export type BoostProfileType = 'indices' | 'data_streams';

export type BoostAvailability = 'base' | 'one_extra_copy';

export interface BoostPeriod {
  min_boost: number;
  max_boost: number;
}

export interface BoostAgedPeriod extends BoostPeriod {
  max_age: string;
}

export interface BoostProfileBase {
  name: string;
  is_builtin: boolean;
}

// Elasticsearch leaves out the fields the project keeps private, so every setting is optional.

export interface IndicesBoostProfile extends BoostProfileBase {
  type: 'indices';
  min_boost?: number;
  max_boost?: number;
  availability?: BoostAvailability;
  prewarm?: boolean;
  pinned?: boolean;
}

export interface DataStreamsBoostProfile extends BoostProfileBase {
  type: 'data_streams';
  recent?: Partial<BoostAgedPeriod>;
  standard?: Partial<BoostAgedPeriod>;
  background?: Partial<BoostPeriod>;
}

/** A data streams profile with every period field, which the timeline needs. */
export interface CompleteDataStreamsBoostProfile extends DataStreamsBoostProfile {
  recent: BoostAgedPeriod;
  standard: BoostAgedPeriod;
  background: BoostPeriod;
}

export type BoostProfile = IndicesBoostProfile | DataStreamsBoostProfile;

export interface BoostRule {
  name: string;
  /** An index or data stream name, or a pattern using `*`. */
  index_pattern: string;
  boost_profile: string;
  priority: number;
  is_builtin: boolean;
}

/** A profile as the boost profile API takes it. */
export type BoostProfileInput =
  | Omit<IndicesBoostProfile, 'is_builtin'>
  | Omit<DataStreamsBoostProfile, 'is_builtin'>;

/** A rule as the boost rule API takes it. */
export type BoostRuleInput = Pick<
  BoostRule,
  'name' | 'index_pattern' | 'boost_profile' | 'priority'
>;

// Computed by Kibana, not returned by the `_boost` API.

/** Elasticsearch has separate boost limits for indices and data streams profiles. */
export type BoostLimitsByType = Readonly<Record<BoostProfileType, BoostLimits>>;

export type DataRetention =
  | { type: 'value'; value: string; inMilliseconds: number }
  | { type: 'infinite' }
  | { type: 'disabled' };

/** An index or data stream that a boost rule matches. */
export interface BoostRuleMatch {
  name: string;
  /** Name of the higher-ranked rule that applies to this match instead. */
  outrankedByRuleName?: string;
  storageSizeInBytes?: number;
  /** Data streams only. */
  retention?: DataRetention;
}

export interface BoostRuleListItem extends BoostRule {
  /** The type of the rule's profile. */
  type: BoostProfileType;
  matches: BoostRuleMatch[];
}

export interface GetBoostProfilesResponse {
  profiles: BoostProfile[];
}

export interface GetBoostRulesResponse {
  rules: BoostRuleListItem[];
}

export interface GetBoostTargetsResponse {
  targets: Record<BoostProfileType, BoostRuleMatch[]>;
}

export interface GetBoostLimitsResponse {
  limits: BoostLimitsByType;
}

export interface GetProfileFieldAccessResponse {
  fieldAccess: ProfileFieldAccess;
}

export interface SaveBoostResponse {
  name: string;
}

/** A save error the flyouts show on a field rather than in a toast. */
export type SaveErrorCode = 'name_in_use' | 'priority_tie';

/** The `attributes` of a save error response. */
export interface SaveErrorAttributes {
  code?: SaveErrorCode;
  /** With `priority_tie`, the rule that ties with the saved one. */
  tiedRuleName?: string;
}

export interface BoostPeriodSizes {
  recent: number;
  standard: number;
  background: number;
}

type DistributiveOmit<T, K extends keyof T> = T extends unknown ? Omit<T, K> : never;

export type SimulateBoostRequest =
  | { rule: Omit<BoostRule, 'is_builtin'> }
  | { profile: DistributiveOmit<BoostProfile, 'is_builtin'> };

export interface SimulateBoostResponse {
  /** Left out if any data stream couldn't be sized. */
  periodSizes?: BoostPeriodSizes;
  storageSizes: Record<string, number>;
  /** Empty when simulating a profile. */
  outrankedByRuleNames: Record<string, string>;
}

export interface AffectedTarget {
  name: string;
}

/** An index or data stream that a deleted rule applies to, and what it falls back to. */
export interface FallbackTarget extends AffectedTarget {
  nextRuleName?: string;
  nextProfileName?: string;
}

/** A rule deleted along with its profile, and what it applies to. */
export interface DeletedRule {
  name: string;
  fallbacks: FallbackTarget[];
}

export interface GetRuleFallbacksResponse {
  fallbacks: FallbackTarget[];
}

export interface GetProfileDeletedRulesResponse {
  /** The custom rules that deleting the profile also deletes. */
  rules: DeletedRule[];
}

/** A request about a rule or profile that failed, such as deleting one of a profile's rules. */
export interface BoostRequestFailure {
  name: string;
  /** The HTTP status Elasticsearch responded with, such as "403 Forbidden". */
  status?: string;
  reason: string;
}

/** The `attributes` of the error when deleting a profile stopped after trying to delete its rules. */
export interface DeleteProfileErrorAttributes {
  /** How many custom rules used the profile, all of which were to be deleted first. */
  ruleCount: number;
  /** The rules that couldn't be deleted, which kept the profile. Empty when only the profile failed. */
  failures: BoostRequestFailure[];
  /** Rules that started using the profile after it was confirmed, so nothing was deleted. */
  unconfirmedRuleNames?: string[];
}

/** The body of a request to delete a profile. */
export interface DeleteProfileRequestBody {
  /** The rules that use the profile, as confirmed. Any other rule stops the deletion. */
  ruleNames: string[];
}

export interface ProfileTarget extends AffectedTarget {
  ruleName: string;
}
