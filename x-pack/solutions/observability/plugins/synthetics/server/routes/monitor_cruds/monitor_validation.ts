/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { i18n } from '@kbn/i18n';
import { ALL_SPACES_ID } from '@kbn/spaces-plugin/common/constants';

import { omit, isEmpty } from 'lodash';
import { z } from '@kbn/zod';
import { AlertConfigSchema } from '../../../common/runtime_types/schemas/alert_config_schema';
import { formatZodErrors } from '../../../common/runtime_types/schemas/format_errors';
import { isJsonObjectString } from '../../../common/utils/is_json_object_string';
import type { CreateMonitorPayLoad } from './add_monitor/add_monitor_api';
import { flattenAndFormatObject } from '../../synthetics_service/project_monitor/normalizers/common_fields';
import type {
  Locations,
  MonitorFields,
  ProjectMonitor,
  SyntheticsMonitor,
} from '../../../common/runtime_types';
import {
  CodeEditorMode,
  ConfigKey,
  FormMonitorType,
  KerberosAuthType,
  MonitorTypeEnum,
  type SyntheticsPrivateLocations,
  type MinimumCheckIntervals,
  type SyntheticsMonitorSchedule,
} from '../../../common/runtime_types';

import {
  ALLOWED_SCHEDULES_IN_MINUTES,
  DEFAULT_FIELDS,
  HEARTBEAT_BROWSER_MONITOR_TIMEOUT_OVERHEAD_SECONDS,
} from '../../../common/constants/monitor_defaults';
import {
  hasPublicServiceLocation,
  monitorTypeRequiresPrivateLocations,
} from '../../../common/utils/monitor_location_support';
import { privateLocationCoversAllMonitorSpaces } from './monitor_locations_utils';
import { valueContainsVaultReference } from '../../synthetics_service/formatters/vault_param_formatter';
import { SCHEDULE_INTERVAL_FIELD, scheduleToSeconds } from '../../../common/lib/schedule_to_time';
import {
  DEFAULT_CRON_TIMEZONE,
  MAX_CRON_LENGTH,
  MAX_TIMEZONE_LENGTH,
  resolveCronSchedule,
} from '../../../common/lib/cron_schedule';
import {
  APIFieldsCodec,
  BrowserFieldsCodec,
  HTTPFieldsCodec,
  ICMPFieldsCodec,
  TCPFieldsCodec,
} from '../../../common/runtime_types/schemas/monitor_types';
import { MonitorTypeCodec } from '../../../common/runtime_types/schemas/monitor_configs';
import { ProjectMonitorCodec } from '../../../common/runtime_types/schemas/monitor_types_project';

type MonitorCodecType =
  | typeof ICMPFieldsCodec
  | typeof TCPFieldsCodec
  | typeof HTTPFieldsCodec
  | typeof BrowserFieldsCodec
  | typeof APIFieldsCodec;

const monitorTypeToCodecMap: Record<MonitorTypeEnum, MonitorCodecType> = {
  [MonitorTypeEnum.ICMP]: ICMPFieldsCodec,
  [MonitorTypeEnum.TCP]: TCPFieldsCodec,
  [MonitorTypeEnum.HTTP]: HTTPFieldsCodec,
  [MonitorTypeEnum.BROWSER]: BrowserFieldsCodec,
  [MonitorTypeEnum.API]: APIFieldsCodec,
};

export interface ValidationResult {
  valid: boolean;
  reason: string;
  details: string;
  payload: object;
  decodedMonitor?: SyntheticsMonitor;
}

export class MonitorValidationError extends Error {
  result: ValidationResult;
  constructor(result: ValidationResult) {
    super(result.reason);
    this.result = result;
  }
}

/** The monitor policy to enforce on a write. */
export interface MonitorPolicyCheck {
  /** The spaces the policy applies to, every space when omitted. */
  spaces?: string[];
  allowedMonitorTypes?: string[];
  minimumCheckIntervals?: MinimumCheckIntervals;
  /** Effective monitor spaces when the write keeps the saved assignment. */
  monitorSpaces?: string[];
  previousMonitor?: {
    [ConfigKey.MONITOR_TYPE]: string;
    [ConfigKey.SCHEDULE]: SyntheticsMonitorSchedule;
    [ConfigKey.KIBANA_SPACES]?: string[];
  };
}

const getCoveredSpaces = (policySpaces: string[], monitorSpaces: string[]): string[] => {
  if (policySpaces.includes(ALL_SPACES_ID)) {
    return monitorSpaces;
  }
  if (monitorSpaces.includes(ALL_SPACES_ID)) {
    return policySpaces;
  }
  return monitorSpaces.filter((space) => policySpaces.includes(space));
};

const isSameSchedule = (
  schedule: SyntheticsMonitorSchedule,
  previous: SyntheticsMonitorSchedule
): boolean => {
  // The number of a cron schedule is derived from the expression.
  if (schedule.cron !== undefined || previous.cron !== undefined) {
    return schedule.cron === previous.cron && schedule.timezone === previous.timezone;
  }
  return schedule.number === previous.number && schedule.unit === previous.unit;
};

const getMinimumIntervalError = (
  monitorFields: MonitorFields,
  intervalSeconds: number,
  { minimumCheckIntervals, previousMonitor }: MonitorPolicyCheck
): ValidationResult | undefined => {
  const monitorType = monitorFields[ConfigKey.MONITOR_TYPE];
  const minimumSeconds = minimumCheckIntervals?.[monitorType] ?? 0;
  if (intervalSeconds >= minimumSeconds) {
    return;
  }
  if (
    previousMonitor?.[ConfigKey.MONITOR_TYPE] === monitorType &&
    isSameSchedule(monitorFields[ConfigKey.SCHEDULE], previousMonitor[ConfigKey.SCHEDULE])
  ) {
    return;
  }
  return {
    valid: false,
    reason: MINIMUM_INTERVAL_ERROR,
    details: MINIMUM_INTERVAL_DETAILS(monitorType, minimumSeconds),
    payload: monitorFields,
  };
};

// TODO: API Journey isn't supported on Serverless yet; remove this helper and
// its call sites once it ships there (planned after the 9.6.0 stack release).
const getApiServerlessValidationError = (
  monitorType: string | undefined,
  isServerless: boolean,
  payload: object
): ValidationResult | undefined => {
  if (monitorType === MonitorTypeEnum.API && isServerless) {
    return {
      valid: false,
      reason: API_NOT_SUPPORTED_ON_SERVERLESS_ERROR,
      details: API_NOT_SUPPORTED_ON_SERVERLESS_DETAILS,
      payload,
    };
  }
};

/**
 * Kerberos/NTLM settings that would make a running HTTP monitor send unauthenticated or invalid
 * requests. `validateMonitor` skips these for disabled monitors; manual test runs execute a
 * monitor even when it is disabled, so they call this directly. The messages are static, so the
 * result is safe to return to callers who cannot read the monitor's secrets.
 */
export const getKerberosNtlmExecutionError = (
  monitorFields: MonitorFields
): Pick<ValidationResult, 'reason' | 'details'> | undefined => {
  if (monitorFields[ConfigKey.MONITOR_TYPE] !== MonitorTypeEnum.HTTP) {
    return undefined;
  }

  const kerberos = monitorFields[ConfigKey.KERBEROS];
  const ntlm = monitorFields[ConfigKey.NTLM];

  // TODO: Elastic managed locations run a Heartbeat that predates Kerberos/NTLM support for
  // HTTP monitors, so it would ignore these blocks and send the request unauthenticated.
  // Lift this check once the synthetics service ships a Heartbeat that includes
  // elastic/beats#51223.
  if ((kerberos?.enabled || ntlm?.enabled) && hasPublicServiceLocation(monitorFields.locations)) {
    return {
      reason: INVALID_AUTH_CONFIGURATION_ERROR,
      details: KERBEROS_NTLM_PUBLIC_LOCATION_DETAILS,
    };
  }

  // Heartbeat: `realm` is `validate:"required"` in the libbeat Kerberos config.
  if (kerberos?.enabled && !kerberos.realm?.trim()) {
    return {
      reason: INVALID_AUTH_CONFIGURATION_ERROR,
      details: INVALID_KERBEROS_REALM_DETAILS,
    };
  }
};

/**
 * Validates monitor fields with respect to the relevant Codec identified by object's 'type' property.
 * @param monitorFields {MonitorFields} The mixed type representing the possible monitor payload from UI.
 * @param spaceId
 */
export function validateMonitor(
  monitorFields: MonitorFields,
  spaceId: string,
  isServerless = false,
  secretConnectionsEnabled = true,
  policy: MonitorPolicyCheck = {}
): ValidationResult {
  const { [ConfigKey.MONITOR_TYPE]: monitorType, [ConfigKey.KIBANA_SPACES]: kSpaces } =
    monitorFields;

  const serverlessError = getApiServerlessValidationError(monitorType, isServerless, monitorFields);
  if (serverlessError) {
    return serverlessError;
  }

  if (
    monitorType !== MonitorTypeEnum.BROWSER &&
    monitorType !== MonitorTypeEnum.API &&
    !monitorFields.name
  ) {
    monitorFields.name = monitorFields.urls || monitorFields.hosts;
  }

  if (monitorFields.locations.length === 0) {
    return {
      valid: false,
      reason: LOCATION_REQUIRED_ERROR,
      details: '',
      payload: monitorFields,
    };
  }

  const decodedType = MonitorTypeCodec.safeParse(monitorType);

  if (!decodedType.success) {
    return {
      valid: false,
      reason: INVALID_TYPE_ERROR,
      details: formatZodErrors(decodedType.error, { rootName: 'type', input: monitorType }).join(
        ' | '
      ),
      payload: monitorFields,
    };
  }

  const { spaces: policySpaces = [ALL_SPACES_ID], previousMonitor } = policy;
  const previousSpaces = getCoveredSpaces(policySpaces, [
    spaceId,
    ...(previousMonitor?.[ConfigKey.KIBANA_SPACES] ?? []),
  ]);
  const coveredSpaces = getCoveredSpaces(policySpaces, [
    spaceId,
    ...(policy.monitorSpaces ?? kSpaces ?? []),
  ]);
  const retainsPolicySpaces =
    previousSpaces.includes(ALL_SPACES_ID) ||
    coveredSpaces.every((space) => previousSpaces.includes(space));
  const grandfatheredMonitor =
    retainsPolicySpaces && previousMonitor?.[ConfigKey.MONITOR_TYPE] === monitorType
      ? previousMonitor
      : undefined;
  const scopedPolicy = coveredSpaces.length > 0 ? policy : {};

  // Per-space allow-list: an empty/undefined list means no restriction.
  const { allowedMonitorTypes } = scopedPolicy;
  if (
    allowedMonitorTypes &&
    allowedMonitorTypes.length > 0 &&
    !grandfatheredMonitor &&
    !allowedMonitorTypes.includes(monitorType)
  ) {
    return {
      valid: false,
      reason: DISALLOWED_MONITOR_TYPE_ERROR,
      details: DISALLOWED_MONITOR_TYPE_DETAILS(monitorType, allowedMonitorTypes),
      payload: monitorFields,
    };
  }

  // Cast it to ICMPCodec to satisfy typing. During runtime, correct codec will be used to decode.
  const SyntheticsMonitorCodec = monitorTypeToCodecMap[monitorType] as typeof ICMPFieldsCodec;

  if (!SyntheticsMonitorCodec) {
    return {
      valid: false,
      reason: INVALID_PAYLOAD_ERROR,
      details: '',
      payload: monitorFields,
    };
  }

  const alert = monitorFields.alert;
  if (alert) {
    const decodedAlert = AlertConfigSchema.safeParse(alert);
    if (!decodedAlert.success) {
      return {
        valid: false,
        reason: 'Invalid alert configuration',
        details: formatZodErrors(decodedAlert.error, { input: alert }).join(' | '),
        payload: monitorFields,
      };
    }
  }

  const { cron, timezone } = monitorFields[ConfigKey.SCHEDULE];
  // The bulk update API takes attributes without a schema, so these may not be strings here.
  const untypedSchedule: { cron?: unknown; timezone?: unknown } = { cron, timezone };
  if (
    (untypedSchedule.cron !== undefined && typeof untypedSchedule.cron !== 'string') ||
    (untypedSchedule.timezone !== undefined && typeof untypedSchedule.timezone !== 'string')
  ) {
    return {
      valid: false,
      reason: INVALID_SCHEDULE_ERROR,
      details: CRON_FIELDS_NOT_STRINGS,
      payload: monitorFields,
    };
  }
  if ((cron?.length ?? 0) > MAX_CRON_LENGTH || (timezone?.length ?? 0) > MAX_TIMEZONE_LENGTH) {
    return {
      valid: false,
      reason: INVALID_SCHEDULE_ERROR,
      details: CRON_FIELDS_TOO_LONG,
      payload: monitorFields,
    };
  }
  let shortestCronGapSeconds: number | undefined;
  if (cron !== undefined) {
    const result = resolveCronSchedule({ cron, timezone: timezone ?? DEFAULT_CRON_TIMEZONE });
    if (result.error !== undefined) {
      return {
        valid: false,
        reason: INVALID_SCHEDULE_ERROR,
        details: result.error,
        payload: monitorFields,
      };
    }
    // Heartbeat on a private location evaluates the cron expression. Whether the Elastic managed
    // service honors a cron schedule is not confirmed yet.
    if (monitorFields.locations.some((location) => location.isServiceManaged)) {
      return {
        valid: false,
        reason: INVALID_SCHEDULE_ERROR,
        details: CRON_PRIVATE_LOCATIONS_ONLY,
        payload: monitorFields,
      };
    }
    monitorFields[ConfigKey.SCHEDULE] = result.value.schedule;
    shortestCronGapSeconds = result.value.shortestGapMinutes * 60;
  } else if (timezone !== undefined) {
    return {
      valid: false,
      reason: INVALID_SCHEDULE_ERROR,
      details: TIMEZONE_NEEDS_CRON,
      payload: monitorFields,
    };
  } else if (!ALLOWED_SCHEDULES_IN_MINUTES.includes(monitorFields[ConfigKey.SCHEDULE].number)) {
    return {
      valid: false,
      reason: INVALID_SCHEDULE_ERROR,
      details: INVALID_SCHEDULE_DETAILS(monitorFields[ConfigKey.SCHEDULE].number),
      payload: monitorFields,
    };
  }

  const ExactSyntheticsMonitorCodec = SyntheticsMonitorCodec.strip();
  const decodedMonitor = ExactSyntheticsMonitorCodec.safeParse(monitorFields);

  if (!decodedMonitor.success) {
    return {
      valid: false,
      reason: INVALID_SCHEMA_ERROR(monitorType),
      details: formatZodErrors(decodedMonitor.error, { input: monitorFields }).join(' | '),
      payload: monitorFields,
    };
  }

  const minimumIntervalError = getMinimumIntervalError(
    monitorFields,
    shortestCronGapSeconds ?? scheduleToSeconds(monitorFields[ConfigKey.SCHEDULE]),
    { ...scopedPolicy, previousMonitor: grandfatheredMonitor }
  );
  if (minimumIntervalError) {
    return minimumIntervalError;
  }

  // Heartbeat never resolves references in scripts.
  const hasVaultReference = valueContainsVaultReference(
    omit(monitorFields, [ConfigKey.SOURCE_INLINE, ConfigKey.SOURCE_PROJECT_CONTENT])
  );
  if (hasVaultReference && !secretConnectionsEnabled) {
    return {
      valid: false,
      reason: VAULT_DISABLED_ERROR,
      details: VAULT_DISABLED_DETAILS,
      payload: monitorFields,
    };
  }
  // Only Heartbeat on a private location resolves Vault references; a managed location
  // would run the monitor with the literal reference.
  if (hasVaultReference && hasPublicServiceLocation(monitorFields.locations)) {
    return {
      valid: false,
      reason: VAULT_PUBLIC_LOCATION_ERROR,
      details: VAULT_PUBLIC_LOCATION_DETAILS,
      payload: monitorFields,
    };
  }

  if (monitorType === MonitorTypeEnum.HTTP) {
    const hasBasicAuth = Boolean(
      monitorFields[ConfigKey.USERNAME] || monitorFields[ConfigKey.PASSWORD]
    );
    const kerberos = monitorFields[ConfigKey.KERBEROS];
    const ntlm = monitorFields[ConfigKey.NTLM];
    const enabledAuthSchemes = [
      hasBasicAuth,
      Boolean(kerberos?.enabled),
      Boolean(ntlm?.enabled),
    ].filter(Boolean);

    if (enabledAuthSchemes.length > 1) {
      return {
        valid: false,
        reason: INVALID_AUTH_CONFIGURATION_ERROR,
        details: INVALID_AUTH_CONFIGURATION_DETAILS,
        payload: monitorFields,
      };
    }

    // These checks only guard what a running monitor would send. A disabled monitor never runs,
    // so it must stay saveable: otherwise monitors created before these checks existed could not
    // be switched off through the enable toggle, which revalidates the whole monitor.
    const executionError =
      monitorFields[ConfigKey.ENABLED] !== false
        ? getKerberosNtlmExecutionError(monitorFields)
        : undefined;
    if (executionError) {
      return { valid: false, ...executionError, payload: monitorFields };
    }

    if (kerberos?.enabled) {
      // Heartbeat: exactly one of config_path / krb5_conf when Kerberos is enabled.
      const hasPath = Boolean(kerberos.config_path?.trim());
      const hasInline = Boolean(kerberos.krb5_conf?.trim());
      if (hasPath === hasInline) {
        return {
          valid: false,
          reason: INVALID_AUTH_CONFIGURATION_ERROR,
          details: INVALID_KERBEROS_CONFIG_DETAILS,
          payload: monitorFields,
        };
      }

      if (kerberos.auth_type === KerberosAuthType.PASSWORD) {
        if (!kerberos.username?.trim() || !kerberos.password?.trim()) {
          return {
            valid: false,
            reason: INVALID_AUTH_CONFIGURATION_ERROR,
            details: INVALID_KERBEROS_PASSWORD_CREDENTIALS_DETAILS,
            payload: monitorFields,
          };
        }
      } else if (kerberos.auth_type === KerberosAuthType.KEYTAB) {
        // Heartbeat: NewWithKeytab(config.Username, ...) — principal is required with the keytab path.
        if (!kerberos.username?.trim() || !kerberos.keytab?.trim()) {
          return {
            valid: false,
            reason: INVALID_AUTH_CONFIGURATION_ERROR,
            details: INVALID_KERBEROS_KEYTAB_CREDENTIALS_DETAILS,
            payload: monitorFields,
          };
        }
      }
    }

    if (ntlm?.enabled && (!ntlm.username?.trim() || !ntlm.password?.trim())) {
      return {
        valid: false,
        reason: INVALID_AUTH_CONFIGURATION_ERROR,
        details: INVALID_NTLM_CREDENTIALS_DETAILS,
        payload: monitorFields,
      };
    }
  }

  if (monitorType === MonitorTypeEnum.BROWSER || monitorType === MonitorTypeEnum.API) {
    const inlineScript = monitorFields[ConfigKey.SOURCE_INLINE];
    const projectContent = monitorFields[ConfigKey.SOURCE_PROJECT_CONTENT];
    if (!inlineScript && !projectContent) {
      return {
        valid: false,
        reason:
          monitorType === MonitorTypeEnum.API
            ? 'Monitor is not a valid monitor of type api'
            : 'Monitor is not a valid monitor of type browser',
        details: i18n.translate('xpack.synthetics.createMonitor.validation.noScript', {
          defaultMessage: 'source.inline.script: Script is required for {monitorType} monitor.',
          values: { monitorType },
        }),
        payload: monitorFields,
      };
    }

    if (
      monitorTypeRequiresPrivateLocations(monitorType) &&
      hasPublicServiceLocation(monitorFields.locations)
    ) {
      return {
        valid: false,
        reason: API_PUBLIC_LOCATION_ERROR,
        details: API_PUBLIC_LOCATION_DETAILS,
        payload: monitorFields,
      };
    }

    // The 30s overhead requirement exists because Chromium needs ~30s to spin
    // up on a private location. API monitors do not launch Chromium (per
    // Heartbeat's `api` plugin, elastic/beats#50802), so the lower bound does
    // not apply.
    if (monitorType === MonitorTypeEnum.BROWSER) {
      const timeout = monitorFields[ConfigKey.TIMEOUT];
      if (timeout) {
        const timeoutSeconds = typeof timeout === 'string' ? parseInt(timeout, 10) : timeout;
        const hasPrivateLocations = monitorFields.locations?.some((loc) => !loc.isServiceManaged);
        if (
          timeoutSeconds < HEARTBEAT_BROWSER_MONITOR_TIMEOUT_OVERHEAD_SECONDS &&
          hasPrivateLocations
        ) {
          return {
            valid: false,
            reason: BROWSER_INVALID_TIMEOUT_ERROR,
            details: BROWSER_INVALID_TIMEOUT_DETAILS(timeoutSeconds),
            payload: monitorFields,
          };
        }
      }
    }
  }

  if (spaceId && !isEmpty(kSpaces)) {
    // we throw error if kSpaces is not empty and spaceId is not present
    if (kSpaces && !kSpaces.includes(spaceId) && !kSpaces.includes('*')) {
      return {
        valid: false,
        reason: i18n.translate('xpack.synthetics.createMonitor.validation.invalidSpace', {
          defaultMessage:
            'Invalid space ID provided in monitor configuration. It should always include the current space ID.',
        }),
        details: '',
        payload: monitorFields,
      };
    }
  }

  return {
    valid: true,
    reason: '',
    details: '',
    payload: monitorFields,
    decodedMonitor: decodedMonitor.data,
  };
}

export const normalizeAPIConfig = (
  monitor: CreateMonitorPayLoad,
  { previousParams }: { previousParams?: string } = {}
) => {
  const monitorType = monitor.type as MonitorTypeEnum;
  const decodedType = MonitorTypeCodec.safeParse(monitorType);

  if (!decodedType.success) {
    return {
      errorMessage: formatZodErrors(decodedType.error, {
        rootName: 'type',
        input: monitorType,
      }).join(' | '),
    };
  }

  const defaultFields = DEFAULT_FIELDS[monitor.type as MonitorTypeEnum];
  let supportedKeys = Object.keys(defaultFields);
  const flattenedConfig = flattenAndFormatObject(monitor, '', supportedKeys);
  const {
    locations: _locations,
    private_locations: _privateLocations,
    id: _id,
    retest_on_failure: _retestOnFailure,
    url: rawUrl,
    ssl: _rawSSL,
    host: rawHost,
    inline_script: inlineScript,
    custom_heartbeat_id: _customHeartbeatId,
    params: rawParams,
    playwright_options: rawPlaywrightOptions,
    ...rawConfig
  } = flattenedConfig;
  if (
    Object.keys(flattenedConfig).some((key) => key.startsWith('ssl.')) &&
    monitor.origin !== 'project'
  ) {
    rawConfig[ConfigKey.METADATA] = {
      is_tls_enabled: true,
      ...((flattenedConfig[ConfigKey.METADATA] as any) ?? {}),
    };
  }

  // The monitor form always includes its empty `urls` default. API journeys
  // define request targets in their script, so accept that UI default without
  // allowing an actual URL configuration for this monitor type.
  if (monitor.type === MonitorTypeEnum.API && rawConfig[ConfigKey.URLS] === '') {
    delete rawConfig[ConfigKey.URLS];
  }

  if (rawUrl) {
    // since api accept url key as well
    rawConfig[ConfigKey.URLS] = rawUrl;
  }
  if (inlineScript) {
    rawConfig[ConfigKey.SOURCE_INLINE] = inlineScript;
  }
  if (rawHost) {
    // since api accept url key as well
    rawConfig[ConfigKey.HOSTS] = rawHost;
  }
  if (
    (monitor.type === MonitorTypeEnum.BROWSER &&
      monitor[ConfigKey.FORM_MONITOR_TYPE] !== FormMonitorType.SINGLE &&
      monitor[ConfigKey.FORM_MONITOR_TYPE] !== FormMonitorType.MULTISTEP) ||
    // API monitors never use URLs at the SO level; the script defines its own
    // request targets via Playwright's APIRequestContext.
    monitor.type === MonitorTypeEnum.API
  ) {
    // urls isn't supported for browser/api but is needed for SO AAD
    supportedKeys = supportedKeys.filter((key) => key !== ConfigKey.URLS);
  }
  // needed for SO AAD
  supportedKeys.push(ConfigKey.PROJECT_ID, ConfigKey.ORIGINAL_SPACE);

  // Recomputed from `schedule` on write, so a client-supplied value is ignored.
  delete rawConfig[SCHEDULE_INTERVAL_FIELD];

  let unsupportedKeys = Object.keys(rawConfig).filter((key) => !supportedKeys.includes(key));

  const result = omit(rawConfig, unsupportedKeys);
  let kSpaces = rawConfig[ConfigKey.KIBANA_SPACES] as string[];
  if (kSpaces?.includes('*')) {
    kSpaces = ['*'];
  }

  const formattedConfig = {
    ...result,
    locations: _locations,
    private_locations: _privateLocations,
    retest_on_failure: _retestOnFailure,
    custom_heartbeat_id: _customHeartbeatId,
    ...(kSpaces ? { [ConfigKey.KIBANA_SPACES]: kSpaces } : {}),
  } as CreateMonitorPayLoad;

  const requestBodyCheck = formattedConfig[ConfigKey.REQUEST_BODY_CHECK];
  if (typeof requestBodyCheck === 'string') {
    formattedConfig[ConfigKey.REQUEST_BODY_CHECK] = {
      type: CodeEditorMode.PLAINTEXT,
      value: requestBodyCheck,
    };
  }

  // An empty string clears params. Any other explicitly supplied value, including falsy ones such
  // as `false`, `0` or `null`, must be validated: skipping them would silently drop the stored
  // params. `null` is only tolerated when there was no stored value to lose.
  const isParamsProvided = rawParams !== undefined && rawParams !== '';
  const isNullWithoutStoredParams = rawParams == null && previousParams == null;
  if (isParamsProvided && !isNullWithoutStoredParams) {
    const { value, error } = validateParams(rawParams, previousParams);
    if (error) {
      formattedConfig[ConfigKey.PARAMS] = rawParams as string;
      return {
        formattedConfig,
        errorMessage: i18n.translate('xpack.synthetics.restApi.monitor.invalidParams', {
          defaultMessage: 'Invalid params: {error}',
          values: { error: error.message },
        }),
      };
    }
    formattedConfig[ConfigKey.PARAMS] = value;
  }

  if (rawPlaywrightOptions) {
    const { value, error } = validateJSON(rawPlaywrightOptions);
    if (error) {
      formattedConfig[ConfigKey.PLAYWRIGHT_OPTIONS] = rawPlaywrightOptions as string;
      return {
        formattedConfig,
        errorMessage: i18n.translate('xpack.synthetics.restApi.monitor.invalidPlaywrightOptions', {
          defaultMessage: 'Invalid playwright_options: {error}',
          values: { error: error.message },
        }),
      };
    }
    formattedConfig[ConfigKey.PLAYWRIGHT_OPTIONS] = value;
  }

  if (unsupportedKeys.length > 0) {
    unsupportedKeys = unsupportedKeys.map((key) => {
      if (key === ConfigKey.SOURCE_INLINE && inlineScript) {
        return 'inline_script';
      }
      if (key === ConfigKey.URLS && rawUrl) {
        return 'url';
      }
      if (key === ConfigKey.HOSTS && rawHost) {
        return 'host';
      }
      return key;
    });
    return {
      formattedConfig,
      errorMessage: i18n.translate('xpack.synthetics.restApi.monitor.invalidMonitorKey', {
        defaultMessage: 'Invalid monitor key(s) for {monitorType} type:  {unsupportedKeys}',
        values: { monitorType: monitor.type, unsupportedKeys: unsupportedKeys.join(' | ') },
      }),
    };
  }
  return { formattedConfig };
};
const RecordSchema = z.record(z.string(), z.string());

const validateParams = (jsonString: string | any, previousParams?: string) => {
  if (typeof jsonString === 'string') {
    try {
      JSON.parse(jsonString);
      // Params are spread into an object before reaching Heartbeat, so arrays and scalars never
      // arrive intact. Stored values are exempt so unrelated edits of older monitors still save.
      if (!isJsonObjectString(jsonString) && jsonString !== previousParams) {
        return { error: new Error('Params must be a JSON object.') };
      }
      return { value: jsonString };
    } catch (e) {
      return { error: e };
    }
  }
  try {
    RecordSchema.parse(jsonString);
    return { value: JSON.stringify(jsonString) };
  } catch (e) {
    if (e instanceof z.ZodError) {
      return { error: new Error(formatZodErrors(e, { input: jsonString }).join(' | ')) };
    }
    return { error: e };
  }
};

const validateJSON = (jsonString: string | any) => {
  if (typeof jsonString === 'string') {
    try {
      JSON.parse(jsonString);
      return { value: jsonString };
    } catch (e) {
      return { error: e };
    }
  }
  try {
    return { value: JSON.stringify(jsonString) };
  } catch (e) {
    return { error: e };
  }
};

export function validateProjectMonitor(
  monitorFields: ProjectMonitor,
  publicLocations: Locations,
  privateLocations: SyntheticsPrivateLocations,
  isServerless = false
): ValidationResult {
  const serverlessError = getApiServerlessValidationError(
    monitorFields.type,
    isServerless,
    monitorFields
  );
  if (serverlessError) {
    return serverlessError;
  }

  const locationsError = validateLocation(monitorFields, publicLocations, privateLocations);
  // Cast it to ICMPCodec to satisfy typing. During runtime, correct codec will be used to decode.
  const decodedMonitor = ProjectMonitorCodec.safeParse(monitorFields);

  if (!decodedMonitor.success) {
    return {
      valid: false,
      reason: INVALID_CONFIGURATION_ERROR,
      details: [...formatZodErrors(decodedMonitor.error, { input: monitorFields }), locationsError]
        .filter((error) => error !== '' && error !== undefined)
        .join(' | '),
      payload: monitorFields,
    };
  }

  if (locationsError) {
    return {
      valid: false,
      reason: INVALID_CONFIGURATION_ERROR,
      details: locationsError,
      payload: monitorFields,
    };
  }

  return { valid: true, reason: '', details: '', payload: monitorFields };
}

export function validateLocation(
  monitorFields: ProjectMonitor,
  publicLocations: Locations,
  privateLocations: SyntheticsPrivateLocations
) {
  const hasPublicLocationsConfigured = (monitorFields.locations || []).length > 0;
  const hasPrivateLocationsConfigured = (monitorFields.privateLocations || []).length > 0;

  if (monitorTypeRequiresPrivateLocations(monitorFields.type) && hasPublicLocationsConfigured) {
    return API_PUBLIC_LOCATION_PROJECT_ERROR;
  }

  if (hasPublicLocationsConfigured) {
    let invalidLocation = '';
    const hasValidPublicLocation = monitorFields.locations?.some((location) => {
      if (publicLocations.length === 0) {
        invalidLocation = location;
        return false;
      }

      return publicLocations.some((supportedLocation) => {
        const locationIsValid = supportedLocation.id === location;
        if (!locationIsValid) {
          invalidLocation = location;
        }
        return locationIsValid;
      });
    });
    if (!hasValidPublicLocation) {
      return INVALID_PUBLIC_LOCATION_ERROR(invalidLocation);
    }
  }

  if (hasPrivateLocationsConfigured) {
    let invalidLocation = '';
    const hasValidPrivateLocation = monitorFields.privateLocations?.some((location) => {
      if (privateLocations.length === 0) {
        invalidLocation = location;
        return false;
      }

      return privateLocations.some((supportedLocation) => {
        const locationIsValid = supportedLocation.label === location;
        if (!locationIsValid) {
          invalidLocation = location;
        }
        return locationIsValid;
      });
    });

    if (!hasValidPrivateLocation) {
      return INVALID_PRIVATE_LOCATION_ERROR(invalidLocation);
    }
  }

  if (hasPrivateLocationsConfigured && monitorFields.spaces && monitorFields.spaces.length > 0) {
    for (const locationName of monitorFields.privateLocations ?? []) {
      const loc = locationName.toLowerCase();
      const matchedLocation = privateLocations.find(
        (privateLocation) =>
          privateLocation.label.toLowerCase() === loc || privateLocation.id.toLowerCase() === loc
      );
      if (matchedLocation) {
        if (!privateLocationCoversAllMonitorSpaces(monitorFields.spaces, matchedLocation.spaces)) {
          return PRIVATE_LOCATION_SPACE_COVERAGE_ERROR(matchedLocation.label);
        }
      }
    }
  }

  const hasEmptyLocations =
    monitorFields.locations &&
    monitorFields.locations.length === 0 &&
    (monitorFields.privateLocations ?? []).length === 0;

  if (hasEmptyLocations) {
    return EMPTY_LOCATION_ERROR;
  }
}

export const INVALID_CONFIGURATION_ERROR = i18n.translate(
  'xpack.synthetics.server.monitors.invalidConfigurationError',
  {
    defaultMessage: "Couldn't save or update monitor because of an invalid configuration.",
  }
);

const INVALID_PAYLOAD_ERROR = i18n.translate(
  'xpack.synthetics.server.monitors.invalidPayloadError',
  {
    defaultMessage: 'Payload is not a valid monitor object',
  }
);

const INVALID_TYPE_ERROR = i18n.translate('xpack.synthetics.server.monitors.invalidTypeError', {
  defaultMessage: 'Monitor type is invalid',
});

const DISALLOWED_MONITOR_TYPE_ERROR = i18n.translate(
  'xpack.synthetics.server.monitors.disallowedMonitorTypeError',
  {
    defaultMessage: 'Monitor type is not allowed in this space',
  }
);

const DISALLOWED_MONITOR_TYPE_DETAILS = (monitorType: string, allowedMonitorTypes: string[]) =>
  i18n.translate('xpack.synthetics.server.monitors.disallowedMonitorTypeDetails', {
    defaultMessage:
      'Monitor type "{monitorType}" is not permitted in this space. Allowed types are: {allowedMonitorTypes}.',
    values: {
      monitorType,
      allowedMonitorTypes: allowedMonitorTypes.join(', '),
    },
  });

const MINIMUM_INTERVAL_ERROR = i18n.translate(
  'xpack.synthetics.server.monitors.minimumIntervalError',
  { defaultMessage: 'Monitor schedule is shorter than the minimum check interval' }
);

const MINIMUM_INTERVAL_DETAILS = (monitorType: string, minimumSeconds: number) =>
  i18n.translate('xpack.synthetics.server.monitors.minimumIntervalDetails', {
    defaultMessage:
      'The monitor policy of this space requires "{monitorType}" monitors to run at most once every {minimumSeconds, plural, one {# second} other {# seconds}}.',
    values: { monitorType, minimumSeconds },
  });

const INVALID_AUTH_CONFIGURATION_ERROR = i18n.translate(
  'xpack.synthetics.server.monitors.invalidAuthConfigurationError',
  {
    defaultMessage: 'Monitor authentication configuration is invalid',
  }
);

const INVALID_AUTH_CONFIGURATION_DETAILS = i18n.translate(
  'xpack.synthetics.server.monitors.invalidAuthConfigurationDetails',
  {
    defaultMessage:
      'Only one authentication method can be enabled per HTTP monitor. Choose one of basic authentication (username/password), Kerberos, or NTLM.',
  }
);

const INVALID_KERBEROS_CONFIG_DETAILS = i18n.translate(
  'xpack.synthetics.server.monitors.invalidKerberosConfigDetails',
  {
    defaultMessage:
      'Kerberos requires exactly one of config_path (file on the agent) or krb5_conf (inline krb5.conf body).',
  }
);

const INVALID_KERBEROS_PASSWORD_CREDENTIALS_DETAILS = i18n.translate(
  'xpack.synthetics.server.monitors.invalidKerberosPasswordCredentialsDetails',
  {
    defaultMessage: 'Kerberos password authentication requires both username and password.',
  }
);

const INVALID_KERBEROS_KEYTAB_CREDENTIALS_DETAILS = i18n.translate(
  'xpack.synthetics.server.monitors.invalidKerberosKeytabCredentialsDetails',
  {
    defaultMessage: 'Kerberos keytab authentication requires both username and a keytab path.',
  }
);

const INVALID_KERBEROS_REALM_DETAILS = i18n.translate(
  'xpack.synthetics.server.monitors.invalidKerberosRealmDetails',
  {
    defaultMessage: 'Kerberos authentication requires a realm.',
  }
);

const KERBEROS_NTLM_PUBLIC_LOCATION_DETAILS = i18n.translate(
  'xpack.synthetics.server.monitors.kerberosNtlmPublicLocationDetails',
  {
    defaultMessage:
      'Kerberos and NTLM authentication are only supported on private locations. Remove the Elastic managed locations from this monitor, or choose a different authentication method.',
  }
);

const INVALID_NTLM_CREDENTIALS_DETAILS = i18n.translate(
  'xpack.synthetics.server.monitors.invalidNtlmCredentialsDetails',
  {
    defaultMessage: 'NTLM authentication requires both username and password.',
  }
);

const INVALID_SCHEDULE_ERROR = i18n.translate(
  'xpack.synthetics.server.monitors.invalidScheduleError',
  {
    defaultMessage: 'Monitor schedule is invalid',
  }
);

const CRON_PRIVATE_LOCATIONS_ONLY = i18n.translate(
  'xpack.synthetics.server.monitors.cronPrivateLocationsOnly',
  {
    defaultMessage: 'Cron schedules are only supported on private locations.',
  }
);

const CRON_FIELDS_NOT_STRINGS = i18n.translate(
  'xpack.synthetics.server.monitors.cronFieldsNotStrings',
  { defaultMessage: 'schedule.cron and schedule.timezone must be strings.' }
);

const CRON_FIELDS_TOO_LONG = i18n.translate('xpack.synthetics.server.monitors.cronFieldsTooLong', {
  defaultMessage:
    'schedule.cron can have at most {maxCron} characters and schedule.timezone at most {maxTimezone}.',
  values: { maxCron: MAX_CRON_LENGTH, maxTimezone: MAX_TIMEZONE_LENGTH },
});

export const TIMEZONE_NEEDS_CRON = i18n.translate(
  'xpack.synthetics.server.monitors.timezoneNeedsCron',
  {
    defaultMessage: 'schedule.timezone can only be used together with schedule.cron.',
  }
);

const INVALID_SCHEDULE_DETAILS = (schedule: string) =>
  i18n.translate('xpack.synthetics.server.monitors.invalidScheduleDetails', {
    defaultMessage:
      'Invalid schedule {schedule} minutes supplied to monitor configuration. Supported schedule values in minutes are {allowedSchedulesInMinutes}',
    values: {
      schedule,
      allowedSchedulesInMinutes: ALLOWED_SCHEDULES_IN_MINUTES.join(', '),
    },
  });

const INVALID_SCHEMA_ERROR = (type: string) =>
  i18n.translate('xpack.synthetics.server.monitors.invalidSchemaError', {
    defaultMessage: 'Monitor is not a valid monitor of type {type}',
    values: {
      type,
    },
  });

const EMPTY_LOCATION_ERROR = i18n.translate(
  'xpack.synthetics.server.projectMonitors.locationEmptyError',
  {
    defaultMessage: 'You must add at least one location or private location to this monitor.',
  }
);

const INVALID_PRIVATE_LOCATION_ERROR = (location: string) =>
  i18n.translate('xpack.synthetics.server.projectMonitors.invalidPrivateLocationError', {
    defaultMessage:
      'Invalid private location: "{location}". Remove it or replace it with a valid private location.',
    values: {
      location,
    },
  });

const INVALID_PUBLIC_LOCATION_ERROR = (location: string) =>
  i18n.translate('xpack.synthetics.server.projectMonitors.invalidPublicLocationError', {
    defaultMessage:
      'Invalid location: "{location}". Remove it or replace it with a valid location.',
    values: {
      location,
    },
  });

const PRIVATE_LOCATION_SPACE_COVERAGE_ERROR = (location: string) =>
  i18n.translate('xpack.synthetics.server.projectMonitors.privateLocationSpaceCoverageError', {
    defaultMessage:
      'Private location "{location}" is not available in all spaces this monitor is shared to. ' +
      'Either share the private location to all monitor spaces, or remove those spaces from the monitor.',
    values: {
      location,
    },
  });

export const LOCATION_REQUIRED_ERROR = i18n.translate(
  'xpack.synthetics.createMonitor.validation.noLocations',
  {
    defaultMessage:
      'At least one location is required, either elastic managed or private e.g locations: ["us-east"] or private_locations:["test private location"]',
  }
);

const VAULT_DISABLED_ERROR = i18n.translate(
  'xpack.synthetics.server.monitors.vaultDisabledErrorMessage',
  {
    defaultMessage: 'Vault references are not available in this deployment',
  }
);

const VAULT_DISABLED_DETAILS = i18n.translate(
  'xpack.synthetics.server.monitors.vaultDisabledDetailsErrorMessage',
  {
    defaultMessage: 'Remove the vault:// references from this monitor.',
  }
);

const VAULT_PUBLIC_LOCATION_ERROR = i18n.translate(
  'xpack.synthetics.server.monitors.vaultPublicLocationErrorMessage',
  {
    defaultMessage: 'Vault references cannot be used on Elastic managed locations',
  }
);

const VAULT_PUBLIC_LOCATION_DETAILS = i18n.translate(
  'xpack.synthetics.server.monitors.vaultPublicLocationDetailsErrorMessage',
  {
    defaultMessage:
      'Vault references are resolved by the agent on a private location. Remove the Elastic managed locations from this monitor, or remove the vault:// references.',
  }
);

const API_PUBLIC_LOCATION_ERROR = i18n.translate(
  'xpack.synthetics.server.monitors.apiPublicLocationErrorMessage',
  {
    defaultMessage: 'API Journey monitors cannot run on Elastic managed locations',
  }
);

const API_PUBLIC_LOCATION_DETAILS = i18n.translate(
  'xpack.synthetics.server.monitors.apiPublicLocationDetailsErrorMessage',
  {
    defaultMessage:
      'API Journey monitors can only run on private locations. Remove Elastic managed locations from this monitor.',
  }
);

const API_PUBLIC_LOCATION_PROJECT_ERROR = i18n.translate(
  'xpack.synthetics.server.projectMonitors.apiPublicLocationErrorMessage',
  {
    defaultMessage:
      'API Journey monitors can only run on private locations. Remove "locations" or replace them with "privateLocations".',
  }
);

const API_NOT_SUPPORTED_ON_SERVERLESS_ERROR = i18n.translate(
  'xpack.synthetics.server.monitors.apiNotSupportedOnServerlessErrorMessage',
  {
    defaultMessage: 'API Journey monitors are not yet supported on Serverless',
  }
);

const API_NOT_SUPPORTED_ON_SERVERLESS_DETAILS = i18n.translate(
  'xpack.synthetics.server.monitors.apiNotSupportedOnServerlessDetailsErrorMessage',
  {
    defaultMessage: 'API Journey monitor support is not yet available on Serverless.',
  }
);

const BROWSER_INVALID_TIMEOUT_ERROR = i18n.translate(
  'xpack.synthetics.server.monitors.invalidTimeoutError',
  {
    defaultMessage: 'Browser monitor timeout for private locations is invalid',
  }
);

const BROWSER_INVALID_TIMEOUT_DETAILS = (timeout: number) =>
  i18n.translate('xpack.synthetics.server.monitors.invalidTimeoutDetails', {
    defaultMessage:
      'Timeout of {timeout} seconds is too low. Browser monitors on private locations require a minimum timeout of {heartbeatTimeoutOverhead} seconds.',
    values: {
      timeout,
      heartbeatTimeoutOverhead: HEARTBEAT_BROWSER_MONITOR_TIMEOUT_OVERHEAD_SECONDS,
    },
  });
