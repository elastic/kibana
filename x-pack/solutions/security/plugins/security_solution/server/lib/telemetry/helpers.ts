/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import moment from 'moment';
import { createHash } from 'crypto';
import type { ExceptionListItemSchema } from '@kbn/securitysolution-io-ts-list-types';
import type { PackagePolicy } from '@kbn/fleet-plugin/common/types/models/package_policy';
import { isPlainObject, merge } from 'lodash';
import { set } from '@kbn/safer-lodash-set';
import type { Logger, LogMeta } from '@kbn/core/server';
import type { estypes } from '@elastic/elasticsearch';

import type { api_detection_engine_model_rule_schema_RuleResponse as RuleResponse } from '@kbn/security-solution-detection-common';
import {
  type PolicyConfig,
  type PolicyData,
  type SafeEndpointEvent,
  removeExportProviders,
} from '@kbn/security-solution-endpoint-common';
import { copyAllowlistedFields, filterList } from './filterlists';
import type { AllowlistFields } from './filterlists/types';

import type { ITelemetryReceiver } from './receiver';
import type {
  AnyObject,
  EnhancedAlertEvent,
  ESClusterInfo,
  ESLicense,
  ExceptionListItem,
  ExtraInfo,
  ListTemplate,
  Nullable,
  PrebuiltRuleCustomizations,
  ResponseActionRules,
  ResponseActionsRuleTelemetryTemplate,
  SearchTypes,
  TelemetryEvent,
  TimeFrame,
  TimelineResult,
  TimelineTelemetryEvent,
  ValueListResponse,
} from './types';
import type { TaskExecutionPeriod } from './task';
import {
  DEFAULT_ADVANCED_POLICY_CONFIG_SETTINGS,
  LIST_DETECTION_RULE_EXCEPTION,
  LIST_ENDPOINT_EVENT_FILTER,
  LIST_ENDPOINT_EXCEPTION,
  LIST_TRUSTED_APPLICATION,
} from './constants';
import { tagsToEffectScope } from '../../../common/endpoint/service/trusted_apps/mapping';
import { resolverEntity } from '../../endpoint/routes/resolver/entity/utils/build_resolver_entity';
import {
  type TelemetryLogger,
  TelemetryLoggerImpl,
  tlog as telemetryLogger,
} from './telemetry_logger';

import { FUNCTIONAL_FIELD_MAP } from '../detection_engine/rule_management/constants';

/**
 * Determines the when the last run was in order to execute to.
 *
 * @param executeTo
 * @param lastExecutionTimestamp
 * @returns the timestamp to search from
 */
export const getPreviousDiagTaskTimestamp = (
  executeTo: string,
  lastExecutionTimestamp?: string
) => {
  if (lastExecutionTimestamp === undefined) {
    return moment(executeTo).subtract(5, 'minutes').toISOString();
  }

  if (moment(executeTo).diff(lastExecutionTimestamp, 'minutes') >= 10) {
    return moment(executeTo).subtract(10, 'minutes').toISOString();
  }

  return lastExecutionTimestamp;
};

/**
 * Determines the when the last run was in order to execute to.
 *
 * @param executeTo
 * @param lastExecutionTimestamp
 * @returns the timestamp to search from
 */
export const getPreviousDailyTaskTimestamp = (
  executeTo: string,
  lastExecutionTimestamp?: string
) => {
  if (lastExecutionTimestamp === undefined) {
    return moment(executeTo).subtract(24, 'hours').toISOString();
  }

  if (moment(executeTo).diff(lastExecutionTimestamp, 'hours') >= 24) {
    return moment(executeTo).subtract(24, 'hours').toISOString();
  }

  return lastExecutionTimestamp;
};

export function safeValue<T>(promise: PromiseSettledResult<T>, defaultValue: unknown = {}): T {
  return promise.status === 'fulfilled' ? promise.value : (defaultValue as T);
}

/**
 * Chunks an Array<T> into an Array<Array<T>>
 * This is to prevent overloading the telemetry channel + user resources
 *
 * @param telemetryRecords
 * @param batchSize
 * @returns the batch of records
 */
export const batchTelemetryRecords = (
  telemetryRecords: unknown[],
  batchSize: number
): unknown[][] =>
  [...Array(Math.ceil(telemetryRecords.length / batchSize))].map((_) =>
    telemetryRecords.splice(0, batchSize)
  );

/**
 * User defined type guard for PackagePolicy
 *
 * @param data the union type of package policies
 * @returns type confirmation
 */
export function isPackagePolicyList(
  data: string[] | PackagePolicy[] | undefined
): data is PackagePolicy[] {
  if (data === undefined || data.length < 1) {
    return false;
  }

  return (data as PackagePolicy[])[0].inputs !== undefined;
}

/**
 * Maps trusted application to shared telemetry object
 *
 * @param trustedAppExceptionItem
 * @returns collection of trusted applications
 */
export const trustedApplicationToTelemetryEntry = (
  trustedAppExceptionItem: ExceptionListItemSchema
) => {
  return {
    id: trustedAppExceptionItem.id,
    name: trustedAppExceptionItem.name,
    created_at: trustedAppExceptionItem.created_at,
    updated_at: trustedAppExceptionItem.updated_at,
    entries: trustedAppExceptionItem.entries,
    os_types: trustedAppExceptionItem.os_types,
    scope: tagsToEffectScope(trustedAppExceptionItem.tags),
  } as ExceptionListItem;
};

/**
 * Maps endpoint lists to shared telemetry object
 *
 * @param exceptionListItem
 * @returns collection of endpoint exceptions
 */
export const exceptionListItemToTelemetryEntry = (exceptionListItem: ExceptionListItemSchema) => {
  return {
    id: exceptionListItem.id,
    name: exceptionListItem.name,
    created_at: exceptionListItem.created_at,
    updated_at: exceptionListItem.updated_at,
    entries: exceptionListItem.entries,
    os_types: exceptionListItem.os_types,
  } as ExceptionListItem;
};

/**
 * Maps detection rule exception list items to shared telemetry object
 *
 * @param exceptionListItem
 * @param ruleVersion
 * @returns collection of detection rule exceptions
 */
export const ruleExceptionListItemToTelemetryEvent = (
  exceptionListItem: ExceptionListItemSchema,
  ruleVersion: number
) => {
  return {
    id: exceptionListItem.item_id,
    name: exceptionListItem.description,
    rule_version: ruleVersion,
    created_at: exceptionListItem.created_at,
    updated_at: exceptionListItem.updated_at,
    entries: exceptionListItem.entries,
    os_types: exceptionListItem.os_types,
  } as ExceptionListItem;
};

/**
 * Consructs the list telemetry schema from a collection of endpoint exceptions
 *
 * @param listData
 * @param listType
 * @returns lists telemetry schema
 */
export const templateExceptionList = (
  listData: ExceptionListItem[],
  clusterInfo: ESClusterInfo,
  licenseInfo: Nullable<ESLicense>,
  listType: string
) => {
  return listData.map((item) => {
    const template: ListTemplate = {
      '@timestamp': moment().toISOString(),
      cluster_uuid: clusterInfo.cluster_uuid,
      cluster_name: clusterInfo.cluster_name,
      license_id: licenseInfo?.uid,
    };

    // cast exception list type to a TelemetryEvent for allowlist filtering
    const filteredListItem = copyAllowlistedFields(
      filterList.exceptionLists,
      item as unknown as TelemetryEvent
    );

    if (listType === LIST_DETECTION_RULE_EXCEPTION) {
      template.detection_rule = filteredListItem;
      return template;
    }

    if (listType === LIST_TRUSTED_APPLICATION) {
      template.trusted_application = filteredListItem;
      return template;
    }

    if (listType === LIST_ENDPOINT_EXCEPTION) {
      template.endpoint_exception = filteredListItem;
      return template;
    }

    if (listType === LIST_ENDPOINT_EVENT_FILTER) {
      template.endpoint_event_filter = filteredListItem;
      return template;
    }

    return null;
  });
};

/**
 * Constructs the response actions custom rule telemetry schema from a list of rule params
 * */
export const responseActionsCustomRuleTelemetryData = (
  responseActionsRules: ResponseActionRules,
  clusterInfo: ESClusterInfo,
  licenseInfo: Nullable<ESLicense>
): ResponseActionsRuleTelemetryTemplate => {
  const baseTelemetryData: ResponseActionsRuleTelemetryTemplate = {
    '@timestamp': moment().toISOString(),
    cluster_uuid: clusterInfo.cluster_uuid,
    cluster_name: clusterInfo.cluster_name,
    license_id: licenseInfo?.uid,
    response_actions_rules: {
      endpoint: 0,
      osquery: 0,
    },
  };

  return {
    ...baseTelemetryData,
    response_actions_rules: {
      endpoint: responseActionsRules.endpoint,
      osquery: responseActionsRules.osquery,
    },
  };
};

/**
 * Convert counter label list to kebab case
 *
 * @param labelList the list of labels to create standardized UsageCounter from
 * @returns a string label for usage in the UsageCounter
 */
export const createUsageCounterLabel = (labelList: string[]): string => labelList.join('-');

const hasResponseActions = (policy: PolicyConfig): boolean =>
  [policy.windows, policy.mac, policy.linux].some(
    (os) => isPlainObject(os) && 'response_actions' in os
  );

/**
 * Resiliantly handles an edge case where the endpoint config details are not present
 *
 * @returns the endpoint policy configuration, copied without export providers when it has `response_actions`
 */
export const extractEndpointPolicyConfig = (policyData: PolicyData | null) => {
  const epPolicyConfig = policyData?.inputs[0]?.config?.policy;

  if (!epPolicyConfig) {
    return null;
  }

  // Export providers name the customer's storage accounts and containers, so they are never sent.
  // Any other policy is returned as is, not copied: the endpoint task writes `value` back through
  // the result, and a copy changes what it sends when a cluster has several policies.
  return epPolicyConfig.value && hasResponseActions(epPolicyConfig.value)
    ? { ...epPolicyConfig, value: removeExportProviders(epPolicyConfig.value) }
    : epPolicyConfig;
};

export const addDefaultAdvancedPolicyConfigSettings = (policyConfig: PolicyConfig) => {
  return merge(DEFAULT_ADVANCED_POLICY_CONFIG_SETTINGS, policyConfig);
};

export const formatValueListMetaData = (
  valueListResponse: ValueListResponse,
  clusterInfo: ESClusterInfo,
  licenseInfo: Nullable<ESLicense>
) => ({
  '@timestamp': moment().toISOString(),
  cluster_uuid: clusterInfo.cluster_uuid,
  cluster_name: clusterInfo.cluster_name,
  license_id: licenseInfo?.uid,
  total_list_count:
    valueListResponse.listMetricsResponse?.aggregations?.total_value_list_count?.value ?? 0,
  types:
    valueListResponse.listMetricsResponse?.aggregations?.type_breakdown?.buckets.map(
      (breakdown) => ({
        type: breakdown.key,
        count: breakdown.doc_count,
      })
    ) ?? [],
  lists:
    valueListResponse.itemMetricsResponse?.aggregations?.value_list_item_count?.buckets.map(
      (itemCount) => ({
        id: itemCount.key,
        count: itemCount.doc_count,
      })
    ) ?? [],
  included_in_exception_lists_count:
    valueListResponse.exceptionListMetricsResponse?.aggregations
      ?.vl_included_in_exception_lists_count?.value ?? 0,
  used_in_indicator_match_rule_count:
    valueListResponse.indicatorMatchMetricsResponse?.aggregations
      ?.vl_used_in_indicator_match_rule_count?.value ?? 0,
});

export let isElasticCloudDeployment = false;
export let clusterInfo: Nullable<ESClusterInfo>;
export const setIsElasticCloudDeployment = (value: boolean) => {
  isElasticCloudDeployment = value;
};
export const setClusterInfo = (info: Nullable<ESClusterInfo>) => {
  clusterInfo = info;
};

/**
 * @deprecated use `new TelemetryLoggerImpl(...)` instead
 */
export const tlog = (logger: Logger, message: string, meta?: LogMeta) => {
  telemetryLogger(logger, message, meta);
};

export const newTelemetryLogger = (
  logger: Logger,
  mdc?: LogMeta | object | undefined
): TelemetryLogger => {
  return new TelemetryLoggerImpl(logger, mdc);
};

function obfuscateString(clusterId: string, toHash: string): string {
  const valueToObfuscate = toHash + clusterId;
  return createHash('sha256').update(valueToObfuscate).digest('hex');
}

function isAllowlistK8sUsername(username: string) {
  return (
    username === 'edit' ||
    username === 'view' ||
    username === 'admin' ||
    username === 'elastic-agent' ||
    username === 'cluster-admin' ||
    username.startsWith('system')
  );
}

export const processK8sUsernames = (clusterId: string, event: TelemetryEvent): TelemetryEvent => {
  // if there is no kubernetes key, return the event as is
  if (event.kubernetes === undefined && event.kubernetes === null) {
    return event;
  }

  const username = event?.kubernetes?.audit?.user?.username;
  const impersonatedUser = event?.kubernetes?.audit?.impersonated_user?.username;

  if (username !== undefined && username !== null && !isAllowlistK8sUsername(username)) {
    set(event, 'kubernetes.audit.user.username', obfuscateString(clusterId, username));
  }

  if (
    impersonatedUser !== undefined &&
    impersonatedUser !== null &&
    !isAllowlistK8sUsername(impersonatedUser)
  ) {
    set(
      event,
      'kubernetes.audit.impersonated_user.username',
      obfuscateString(clusterId, impersonatedUser)
    );
  }

  return event;
};

interface InfluencerEntry {
  influencer_field_name: string;
  influencer_field_values: SearchTypes[];
}

const isInfluencerEntry = (value: unknown): value is InfluencerEntry =>
  isPlainObject(value) && typeof (value as InfluencerEntry).influencer_field_name === 'string';

/**
 * Builds a copy of an ML alert's `influencers` array, keeping only the entries whose
 * `influencer_field_name` is in the allowlist. The remaining entries are dropped entirely; retained entries keep
 * their `influencer_field_values` as-is. Returns undefined when there are no influencers to process.
 */
export const buildSanitizedInfluencers = (
  influencers: SearchTypes,
  allowlist: AllowlistFields
): InfluencerEntry[] | undefined => {
  if (!Array.isArray(influencers) || influencers.length === 0) {
    return undefined;
  }

  return influencers
    .filter(isInfluencerEntry)
    .filter((entry) => allowlist[entry.influencer_field_name] === true)
    .map((entry) => ({
      influencer_field_name: entry.influencer_field_name,
      influencer_field_values: entry.influencer_field_values,
    }));
};

export const processDetectionRuleCustomizations = (
  event: TelemetryEvent
): PrebuiltRuleCustomizations | undefined => {
  const ruleSource = event['kibana.alert.rule.parameters']?.rule_source;
  if (
    !ruleSource ||
    ruleSource.type === 'internal' ||
    ruleSource.is_customized === false ||
    ruleSource.customized_fields == null || // New fields might not appear on alert documents
    ruleSource.has_base_version == null || // New fields might not appear on alert documents
    ruleSource.has_base_version === false
  ) {
    return undefined; // Don't return anything if rule is not customized or base version doesn't exist
  }
  const numberOfFunctionalFields = ruleSource.customized_fields.filter(
    (field) => FUNCTIONAL_FIELD_MAP[field.field_name as keyof RuleResponse]
  ).length;
  return {
    customized_fields: ruleSource.customized_fields.map((fieldObj) => fieldObj.field_name),
    num_functional_fields: numberOfFunctionalFields,
  };
};

export const ranges = (
  taskExecutionPeriod: TaskExecutionPeriod,
  defaultIntervalInHours: number = 3
) => {
  const rangeFrom = taskExecutionPeriod.last ?? `now-${defaultIntervalInHours}h`;
  const rangeTo = taskExecutionPeriod.current;

  return { rangeFrom, rangeTo };
};

export const copyLicenseFields = (lic: ESLicense) => {
  return {
    uid: lic.uid,
    status: lic.status,
    type: lic.type,
    ...(lic.issued_to ? { issued_to: lic.issued_to } : {}),
    ...(lic.issuer ? { issuer: lic.issuer } : {}),
  };
};

export class TelemetryTimelineFetcher {
  private receiver: ITelemetryReceiver;
  private extraInfo: Promise<ExtraInfo>;
  private timeFrame: TimeFrame;

  constructor(receiver: ITelemetryReceiver) {
    this.receiver = receiver;
    this.extraInfo = this.lookupExtraInfo();
    this.timeFrame = this.calculateTimeFrame();
  }

  async fetchTimeline(event: EnhancedAlertEvent): Promise<TimelineResult> {
    const eventId = event ? event['event.id'] : 'unknown';
    const alertUUID = event ? event['kibana.alert.uuid'] : 'unknown';

    const entities = resolverEntity([{ _source: event } as estypes.SearchHit]);

    // Build Tree
    const tree = await this.receiver.buildProcessTree(
      entities[0].id,
      entities[0].schema,
      this.timeFrame.startOfDay,
      this.timeFrame.endOfDay,
      entities[0].agentId || ''
    );

    const nodeIds = Array.isArray(tree) ? tree.map((node) => node?.id.toString()) : [];

    const eventsStore = await this.fetchEventLineage(nodeIds);

    const telemetryTimeline: TimelineTelemetryEvent[] = Array.isArray(tree)
      ? tree.map((node) => {
          return {
            ...node,
            event: eventsStore.get(node.id.toString()),
          };
        })
      : [];

    let record;
    if (telemetryTimeline.length >= 1) {
      const extraInfo = await this.extraInfo;
      record = {
        '@timestamp': moment().toISOString(),
        version: extraInfo.clusterInfo.version?.number,
        cluster_name: extraInfo.clusterInfo.cluster_name,
        cluster_uuid: extraInfo.clusterInfo.cluster_uuid,
        license_uuid: extraInfo.licenseInfo?.uid,
        alert_id: alertUUID,
        event_id: eventId,
        timeline: telemetryTimeline,
      };
    }

    const result: TimelineResult = {
      nodes: nodeIds.length,
      events: eventsStore.size,
      timeline: record,
    };

    return result;
  }

  private async fetchEventLineage(nodeIds: string[]): Promise<Map<string, SafeEndpointEvent>> {
    const timelineEvents = await this.receiver.fetchTimelineEvents(nodeIds);
    const eventsStore = new Map<string, SafeEndpointEvent>();
    for (const event of timelineEvents.hits.hits) {
      const doc = event._source;

      if (doc !== null && doc !== undefined) {
        const entityId = doc?.process?.entity_id?.toString();
        if (entityId !== null && entityId !== undefined) eventsStore.set(entityId, doc);
      }
    }
    return eventsStore;
  }

  private async lookupExtraInfo(): Promise<ExtraInfo> {
    const [clusterInfoPromise, licenseInfoPromise] = await Promise.allSettled([
      this.receiver.fetchClusterInfo(),
      this.receiver.fetchLicenseInfo(),
    ]);

    const _clusterInfo: ESClusterInfo =
      clusterInfoPromise.status === 'fulfilled' ? clusterInfoPromise.value : ({} as ESClusterInfo);

    const licenseInfo: Nullable<ESLicense> =
      licenseInfoPromise.status === 'fulfilled' ? licenseInfoPromise.value : ({} as ESLicense);

    return { clusterInfo: _clusterInfo, licenseInfo };
  }

  private calculateTimeFrame(): TimeFrame {
    const now = moment();
    const startOfDay = now.startOf('day').toISOString();
    const endOfDay = now.endOf('day').toISOString();
    return { startOfDay, endOfDay };
  }
}

const contiguousDotRegex = new RegExp('\\.{2,}');

export function unflatten<T extends AnyObject = AnyObject>(object: AnyObject): T {
  return Object.entries(object).reduce<AnyObject>((accum, [key, value]) => {
    if (Array.isArray(value) && value.every((v) => isPlainObject(v))) {
      _set(
        accum,
        key,
        value.map((v) => unflatten(v))
      );
    } else if (isPlainObject(value)) {
      _set(accum, key, unflatten(value as AnyObject));
    } else {
      _set(accum, key, value);
    }
    return accum;
  }, {}) as T;
}

export function withErrorMessage(error?: Error, meta?: LogMeta): LogMeta {
  return {
    error,
    error_message: error?.message,
    ...(meta ?? {}),
  } as LogMeta;
}

function _set(object: AnyObject, key: string, value: unknown) {
  if (key.startsWith('.') || key.endsWith('.') || contiguousDotRegex.test(key)) {
    // Preserve original keys with dots used in non-path representations (e.g. '.kibana_field_name')
    object[key] = value;
  } else {
    set(object, key, value);
  }
}
