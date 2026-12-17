/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const NIGHTSHIFT_FEATURE_ID = 'nightshift';

/**
 * Outermost availability gate for Nightshift (Technical Preview). Evaluated before the
 * pricing tier, license, and required-plugin checks. Falls back to `false` so self-managed and
 * LaunchDarkly-unreachable deployments stay off during Tech Preview; the controlled rollout is
 * driven from the elastic/kibana-feature-flags repository.
 *
 * Scope is per-deployment, not per-space: it is read through `featureFlags.getBooleanValue$`, so the
 * feature is on or off for the whole Kibana instance. This flag supersedes
 * `streams.significantEventsAvailable` and replaces the removed space-scoped
 * `observability:streamsEnableSignificantEvents(Discovery)` Advanced Settings, so there is no longer
 * a per-space kill switch. Any values previously persisted for those settings (the `config` saved
 * object or `uiSettings.overrides` in kibana.yml) are inert; Kibana ignores unregistered uiSettings
 * keys, so no migration is needed and stale values do not affect gating.
 */
export const NIGHTSHIFT_ENABLED_FLAG = 'nightshift.enabled';

/**
 * Kill switch for online evals: when `true`, investigations start no scoring workflow. Read with a
 * `false` fallback, so deployments that can't reach LaunchDarkly keep scoring. Defined in the
 * elastic/kibana-feature-flags repository and never set in `feature_flags.overrides`.
 */
export const NIGHTSHIFT_ONLINE_EVALS_PAUSED_FLAG = 'nightshift.onlineEvals.paused';

/**
 * Turns on alert outcome tracking for investigations started from a post about an alert. Read with
 * a `false` fallback, so deployments that can't reach LaunchDarkly track nothing. Defined in the
 * elastic/kibana-feature-flags repository.
 */
export const NIGHTSHIFT_ALERT_OUTCOMES_ENABLED_FLAG = 'nightshift.alertOutcomes.enabled';

/**
 * When `true`, online eval score events include the judges' explanations, which may quote customer
 * data. Read with a `false` fallback, so explanations are left out wherever LaunchDarkly is
 * unreachable. Turning it on for a project needs legal approval.
 */
export const NIGHTSHIFT_ONLINE_EVALS_INCLUDE_EXPLANATIONS_FLAG =
  'nightshift.onlineEvals.includeExplanations';

/** Saved object type registered by `nightshiftSources` and granted by the Nightshift feature. */
export const NIGHTSHIFT_SOURCE_SO_TYPE = 'nightshift-source';

export const NIGHTSHIFT_MANAGE_ENGINES_SUB_FEATURE_ID = 'manage-engines';

/** HTTP `security.authz.requiredPrivileges` tags registered on the Nightshift feature. */
export const NIGHTSHIFT_API_PRIVILEGES = {
  read: 'read_nightshift',
  manage: 'manage_nightshift',
  configure: 'configure_nightshift',
} as const;

/** `requiredPrivileges` for settings routes; `configure` is never checked without `manage`. */
export const NIGHTSHIFT_MANAGE_AND_CONFIGURE_API_PRIVILEGES = [
  NIGHTSHIFT_API_PRIVILEGES.manage,
  NIGHTSHIFT_API_PRIVILEGES.configure,
];

/** `capabilities.nightshift.*` keys granted by the feature's `ui:` list. */
export const NIGHTSHIFT_UI_PRIVILEGES = {
  show: 'show',
  manage: 'manage',
  configure: 'configure',
} as const;

export interface INightshiftCapabilities {
  canShow: boolean;
  canManage: boolean;
  /** Settings routes require both the manage and configure API privileges. */
  canManageAndConfigure: boolean;
}

export function getNightshiftCapabilities(
  nightshift: Record<string, unknown> | undefined
): INightshiftCapabilities {
  const canManage = nightshift?.[NIGHTSHIFT_UI_PRIVILEGES.manage] === true;
  const canConfigure = nightshift?.[NIGHTSHIFT_UI_PRIVILEGES.configure] === true;
  return {
    canShow: nightshift?.[NIGHTSHIFT_UI_PRIVILEGES.show] === true,
    canManage,
    canManageAndConfigure: canManage && canConfigure,
  };
}

export {
  MAX_SOURCE_SLUG_LENGTH,
  MAX_SOURCE_SPACE_ID_LENGTH,
  MAX_SOURCE_VIEW_NAME_LENGTH,
  NIGHTSHIFT_SOURCE_VIEW_PREFIX,
  getNightshiftSourceViewName,
  getSourceSlugCandidate,
  getSourceSlugFromTitle,
} from './src/sources/view_name';

export {
  MAX_NIGHTSHIFT_SOURCE_SLUGS,
  MAX_SOURCE_DESCRIPTION_LENGTH,
  MAX_SOURCE_ESQL_LENGTH,
  MAX_SOURCE_TAG_LENGTH,
  MAX_SOURCE_TAGS,
  MAX_SOURCE_TITLE_LENGTH,
  MAX_SOURCES_PER_PAGE,
  createSourceRequestSchema,
  nightshiftSourceSlugField,
  nightshiftSourceSlugSchema,
  nightshiftSourceSlugsField,
  nightshiftSourceSlugsSchema,
  listSourcesQuerySchema,
  updateSourceRequestSchema,
  validateSourceQueryRequestSchema,
  type CreateSourceRequest,
  type DeleteSourceResponse,
  type ListSourcesResponse,
  type NightshiftSource,
  type SourceHealth,
  type SourceInput,
  type SourceMutationResponse,
  type SourceWithHealth,
  type UpdateSourceRequest,
  type ValidateSourceQueryRequest,
  type ValidateSourceQueryResponse,
} from './src/sources/schema';

export { SOURCE_TYPES, sourceTypeSchema, type SourceType } from './src/sources/source_type';

export {
  analyzeSourceQuery,
  getSourceCommandQuery,
  getSourceLocalIndexExpressions,
  getSourceReadTargets,
  hasMultipleSourceIndices,
  validateSourceQuery,
  type ISourceReadTargets,
  type SourceTypeAnalysis,
} from './src/sources/validate_source_query';

export { toFromSourceQuery } from './src/sources/to_from_source_query';

export { SOURCE_TIMESTAMP_FIELD, getTimestampColumnProblem } from './src/sources/timestamp_column';

export {
  NIGHTSHIFT_USAGE_PARENT_ID,
  NIGHTSHIFT_USAGE_PRODUCT_FEATURE,
  NIGHTSHIFT_USAGE_PRODUCT_SOLUTION,
  NIGHTSHIFT_DISCOVERY_USAGE_ID,
  NIGHTSHIFT_INVESTIGATION_USAGE_ID,
  NIGHTSHIFT_INVESTIGATION_MEMORY_USAGE_ID,
  NIGHTSHIFT_INVESTIGATION_WIKI_USAGE_ID,
  NIGHTSHIFT_INVESTIGATION_DECISION_TREE_USAGE_ID,
  NIGHTSHIFT_KI_EXTRACTION_USAGE_ID,
  NIGHTSHIFT_KI_QUERY_GENERATION_USAGE_ID,
  NIGHTSHIFT_ONLINE_EVALS_USAGE_ID,
  NIGHTSHIFT_ALERT_OUTCOMES_USAGE_ID,
} from './src/nightshift_usage_ids';

export { conditionToESQLFilterAst } from './src/condition_to_esql_filter';

export { withTimeRange } from './src/with_time_range';

export {
  DEFAULT_RUN_QUOTA_TIME_ZONE,
  MAX_RUN_LIMIT,
  MIN_RUN_LIMIT,
  dayKey,
  resolveDailyWindow,
  type RunQuotaWindow,
} from './src/run_quota_window';

export {
  createNightshiftSpaceGate,
  isNightshiftSpaceGatedEndpoint,
  isNightshiftSupportedSpace,
  NIGHTSHIFT_MULTI_SPACE_ENABLED_FLAG,
  NIGHTSHIFT_SUPPORTED_SPACE_ID,
  NIGHTSHIFT_UNSUPPORTED_SPACE_MESSAGE,
} from './src/spaces';
export type { NightshiftSpaceGate } from './src/spaces';

export type { NightshiftAutomationLocatorParams } from './src/automations';

export {
  SETTINGS_TAB_IDS,
  type NightshiftSettingsLocatorParams,
  type SettingsTabId,
} from './src/settings';

export {
  createHttpServiceAccountsApi,
  ensureNightshiftServiceAccount,
  ensureNightshiftServiceAccounts,
  getSecurityRoleUrl,
  NightshiftServiceAccountSetupError,
  SECURITY_ROLE_API_VERSION,
  SECURITY_SERVICE_ACCOUNT_URL,
  type ListedServiceAccount,
  type ListedServiceAccountsPage,
  type NightshiftServiceAccountsApi,
  type NightshiftServiceAccountSetupErrorCode,
} from './src/service_accounts/ensure_service_accounts';
export {
  ensureNightshiftServiceAccountRoles,
  NIGHTSHIFT_STATEFUL_SERVICE_ACCOUNT_ROLES,
} from './src/service_accounts/service_account_roles';
export {
  getNightshiftRoleName,
  getNightshiftServiceAccountName,
  NIGHTSHIFT_SERVICE_ACCOUNT_KINDS,
  type NightshiftServiceAccountIds,
  type NightshiftInvestigationAccountKind,
  type NightshiftServiceAccountKind,
} from './src/service_accounts/service_account';

export { APPLIED_WRITE_STORES, type AppliedWriteStore } from './src/applied_write_stores';

/** Bound for investigation ids, concurrency keys, and other keyword-sized strings. */
export const MAX_KEYWORD_LENGTH = 500;

export { notificationPhaseSchema, type NotificationPhase } from './src/notification_phase';
