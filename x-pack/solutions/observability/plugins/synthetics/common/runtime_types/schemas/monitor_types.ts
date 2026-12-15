/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * zod twins of `../monitor_management/monitor_types.ts`.
 *
 * Per-type field codecs (HTTP/TCP/ICMP/Browser/…) are **flat** `z.looseObject`s
 * (spread, not `z.intersection` / `.and()`), so:
 *  - plain decode keeps unknown top-level keys (matches `t.intersection`)
 *  - `.strip()` strips unknown top-level keys only, while nested
 *    `looseObject`s keep extras (matches shallow `t.exact`)
 *
 * Wrappers that attach ids / heartbeat fields onto a *union* still use `.and()`
 * — same as io-ts `t.intersection([SyntheticsMonitorCodec, t.type(…)])`. Those
 * shapes are not passed through `.strip()` (Phase 3 exact-decode targets the
 * flat per-type codecs only).
 *
 * Every exported codec is wrapped in `lazySchema`, so importing this module only
 * allocates proxies and the GC can reclaim a codec once nothing holds it. To keep
 * it that way, build shared field fragments inside factories (functions, as below)
 * and don't chain (`.optional()`, `.extend()`, …) on an exported codec at module
 * level: that materializes it and pins it for the life of the process.
 */

import { z, lazySchema } from '@kbn/zod';
import { ConfigKey } from '../monitor_management/config_key';
import { MonitorTypeEnum } from '../monitor_management/monitor_configs';
import { AlertConfigsCodec } from './alert_config';
import {
  FormMonitorTypeCodec,
  KerberosConfigCodec,
  ModeCodec,
  MonitorTypeCodec,
  NtlmConfigCodec,
  RequestBodyCheckCodec,
  ResponseBodyIndexPolicyCodec,
  ResponseCheckJSONCodec,
  ScheduleUnitCodec,
  SourceTypeCodec,
  TLSVersionCodec,
  VerificationModeCodec,
} from './monitor_configs';
import { MetadataCodec } from './monitor_meta_data';
import { MonitorServiceLocationCodec, ServiceLocationErrors } from './locations';
import { PrivateLocationCodec } from './synthetics_private_locations';
import {
  getNonEmptyStringCodec,
  InlineScriptString,
  NameSpaceString,
  NonEmptyString,
  nonEmptyArray,
  TimeoutString,
} from './common';

export const WallClockScheduleCodec = lazySchema(() =>
  z.object({
    type: z.enum(['every_minutes', 'daily']),
    every_minutes: z.number().optional(),
    time: z.string().max(5).optional(),
    timezone: z.string().max(64),
  })
);

export const ScheduleCodec = lazySchema(() =>
  z.looseObject({
    // With `wall_clock` set, number and unit hold the cadence, derived from it on write.
    number: z.string(),
    unit: ScheduleUnitCodec,
    wall_clock: WallClockScheduleCodec.optional(),
  })
);

const tlsFields = () => ({
  [ConfigKey.TLS_CERTIFICATE_AUTHORITIES]: z.union([z.string(), z.array(z.string())]).optional(),
  [ConfigKey.TLS_CERTIFICATE]: z.string().optional(),
  [ConfigKey.TLS_VERIFICATION_MODE]: VerificationModeCodec.optional(),
  [ConfigKey.TLS_VERSION]: z.array(TLSVersionCodec).optional(),
});

const tlsSensitiveFields = () => ({
  [ConfigKey.TLS_KEY]: z.string().optional(),
  [ConfigKey.TLS_KEY_PASSPHRASE]: z.string().optional(),
});

export const TLSFieldsCodec = lazySchema(() => z.looseObject(tlsFields()));
export const TLSSensitiveFieldsCodec = lazySchema(() => z.looseObject(tlsSensitiveFields()));
export const TLSCodec = lazySchema(() =>
  z.looseObject({ ...tlsFields(), ...tlsSensitiveFields() })
);

export const MonitorLocationsCodec = lazySchema(() =>
  nonEmptyArray(z.union([MonitorServiceLocationCodec, PrivateLocationCodec]))
);

const commonRequired = () => ({
  [ConfigKey.NAME]: NonEmptyString,
  [ConfigKey.NAMESPACE]: NameSpaceString,
  [ConfigKey.MONITOR_TYPE]: MonitorTypeCodec,
  [ConfigKey.ENABLED]: z.boolean(),
  [ConfigKey.SCHEDULE]: ScheduleCodec,
  [ConfigKey.APM_SERVICE_NAME]: z.string(),
  [ConfigKey.TAGS]: z.array(z.string()),
  [ConfigKey.LOCATIONS]: MonitorLocationsCodec,
  [ConfigKey.MONITOR_QUERY_ID]: z.string(),
  [ConfigKey.CONFIG_ID]: z.string(),
  [ConfigKey.MAX_ATTEMPTS]: z.number(),
});

const commonOptional = () => ({
  [ConfigKey.FORM_MONITOR_TYPE]: FormMonitorTypeCodec.optional(),
  [ConfigKey.TIMEOUT]: z.union([TimeoutString, z.null(), z.number()]).optional(),
  [ConfigKey.REVISION]: z.number().optional(),
  [ConfigKey.MONITOR_SOURCE_TYPE]: SourceTypeCodec.optional(),
  [ConfigKey.CONFIG_HASH]: z.string().optional(),
  [ConfigKey.JOURNEY_ID]: z.string().optional(),
  [ConfigKey.PROJECT_ID]: z.string().optional(),
  [ConfigKey.ORIGINAL_SPACE]: z.string().optional(),
  [ConfigKey.CUSTOM_HEARTBEAT_ID]: z.string().optional(),
  [ConfigKey.ALERT_CONFIG]: AlertConfigsCodec.optional(),
  [ConfigKey.PARAMS]: z.string().optional(),
  [ConfigKey.LABELS]: z.record(z.string(), z.string()).optional(),
  [ConfigKey.MAINTENANCE_WINDOWS]: z.array(z.string()).optional(),
  [ConfigKey.KIBANA_SPACES]: z.array(z.string()).optional(),
  retest_on_failure: z.boolean().optional(),
});

export const CommonFieldsCodec = lazySchema(() =>
  z.looseObject({ ...commonRequired(), ...commonOptional() })
);

const tcpSimple = () => ({
  [ConfigKey.METADATA]: MetadataCodec,
  [ConfigKey.HOSTS]: getNonEmptyStringCodec('host'),
  [ConfigKey.PORT]: z.union([z.number(), z.null()]),
  [ConfigKey.URLS]: z.string().optional(),
});

const tcpAdvanced = () => ({
  [ConfigKey.PROXY_URL]: z.string(),
  [ConfigKey.PROXY_USE_LOCAL_RESOLVER]: z.boolean(),
  [ConfigKey.MODE]: ModeCodec.optional(),
  [ConfigKey.IPV4]: z.boolean().optional(),
  [ConfigKey.IPV6]: z.boolean().optional(),
});

const tcpSensitiveAdvanced = () => ({
  [ConfigKey.RESPONSE_RECEIVE_CHECK]: z.string(),
  [ConfigKey.REQUEST_SEND_CHECK]: z.string(),
});

export const TCPSimpleFieldsCodec = lazySchema(() =>
  z.looseObject({
    ...commonRequired(),
    ...commonOptional(),
    ...tcpSimple(),
  })
);

export const TCPAdvancedFieldsCodec = lazySchema(() => z.looseObject(tcpAdvanced()));
export const TCPSensitiveAdvancedFieldsCodec = lazySchema(() =>
  z.looseObject(tcpSensitiveAdvanced())
);
export const TCPAdvancedCodec = lazySchema(() =>
  z.looseObject({ ...tcpAdvanced(), ...tcpSensitiveAdvanced() })
);

export const EncryptedTCPFieldsCodec = lazySchema(() =>
  z.looseObject({
    ...commonRequired(),
    ...commonOptional(),
    ...tcpSimple(),
    ...tcpAdvanced(),
    ...tlsFields(),
  })
);

export const TCPFieldsCodec = lazySchema(() =>
  z.looseObject({
    ...commonRequired(),
    ...commonOptional(),
    ...tcpSimple(),
    ...tcpAdvanced(),
    ...tcpSensitiveAdvanced(),
    ...tlsFields(),
    ...tlsSensitiveFields(),
  })
);

const icmpSimple = () => ({
  [ConfigKey.HOSTS]: NonEmptyString,
  [ConfigKey.WAIT]: z.string(),
});

const icmpAdvanced = () => ({
  [ConfigKey.MODE]: ModeCodec.optional(),
  [ConfigKey.IPV4]: z.boolean().optional(),
  [ConfigKey.IPV6]: z.boolean().optional(),
});

export const ICMPSimpleFieldsCodec = lazySchema(() =>
  z.looseObject({
    ...commonRequired(),
    ...commonOptional(),
    ...icmpSimple(),
  })
);

export const ICMPAdvancedFieldsCodec = lazySchema(() => z.looseObject(icmpAdvanced()));

export const ICMPFieldsCodec = lazySchema(() =>
  z.looseObject({
    ...commonRequired(),
    ...commonOptional(),
    ...icmpSimple(),
    ...icmpAdvanced(),
  })
);

const httpSimple = () => ({
  [ConfigKey.METADATA]: MetadataCodec,
  [ConfigKey.MAX_REDIRECTS]: z.union([z.string(), z.number()]),
  [ConfigKey.URLS]: getNonEmptyStringCodec('url'),
  [ConfigKey.PORT]: z.union([z.number(), z.null()]),
});

const httpAdvanced = () => ({
  [ConfigKey.PROXY_URL]: z.string(),
  [ConfigKey.RESPONSE_BODY_INDEX]: ResponseBodyIndexPolicyCodec,
  [ConfigKey.RESPONSE_HEADERS_INDEX]: z.boolean(),
  [ConfigKey.RESPONSE_STATUS_CHECK]: z.array(z.string()),
  [ConfigKey.REQUEST_METHOD_CHECK]: z.string(),
  [ConfigKey.MODE]: ModeCodec.optional(),
  [ConfigKey.RESPONSE_BODY_MAX_BYTES]: z.string().optional(),
  [ConfigKey.IPV4]: z.boolean().optional(),
  [ConfigKey.IPV6]: z.boolean().optional(),
});

const httpSensitiveAdvanced = () => ({
  [ConfigKey.PASSWORD]: z.string(),
  [ConfigKey.RESPONSE_BODY_CHECK_NEGATIVE]: z.array(z.string()),
  [ConfigKey.RESPONSE_BODY_CHECK_POSITIVE]: z.array(z.string()),
  [ConfigKey.RESPONSE_HEADERS_CHECK]: z.record(z.string(), z.string()),
  [ConfigKey.REQUEST_BODY_CHECK]: RequestBodyCheckCodec,
  [ConfigKey.REQUEST_HEADERS_CHECK]: z.record(z.string(), z.string()),
  [ConfigKey.USERNAME]: z.string(),
  [ConfigKey.PROXY_HEADERS]: z.record(z.string(), z.string()).optional(),
  [ConfigKey.RESPONSE_JSON_CHECK]: z.array(ResponseCheckJSONCodec).optional(),
  // Nested auth blocks (encrypted wholesale via secretKeys).
  [ConfigKey.KERBEROS]: KerberosConfigCodec.optional(),
  [ConfigKey.NTLM]: NtlmConfigCodec.optional(),
});

export const HTTPSimpleFieldsCodec = lazySchema(() =>
  z.looseObject({
    ...commonRequired(),
    ...commonOptional(),
    ...httpSimple(),
  })
);

export const HTTPAdvancedFieldsCodec = lazySchema(() => z.looseObject(httpAdvanced()));
export const HTTPSensitiveAdvancedFieldsCodec = lazySchema(() =>
  z.looseObject(httpSensitiveAdvanced())
);
export const HTTPAdvancedCodec = lazySchema(() =>
  z.looseObject({ ...httpAdvanced(), ...httpSensitiveAdvanced() })
);

export const EncryptedHTTPFieldsCodec = lazySchema(() =>
  z.looseObject({
    ...commonRequired(),
    ...commonOptional(),
    ...httpSimple(),
    ...httpAdvanced(),
    ...tlsFields(),
  })
);

export const HTTPFieldsCodec = lazySchema(() =>
  z.looseObject({
    ...commonRequired(),
    ...commonOptional(),
    ...httpSimple(),
    ...httpAdvanced(),
    ...httpSensitiveAdvanced(),
    ...tlsFields(),
    ...tlsSensitiveFields(),
  })
);

export const ThrottlingConfigValueCodec = lazySchema(() =>
  z.looseObject({
    download: z.string(),
    upload: z.string(),
    latency: z.string(),
  })
);

export const ThrottlingConfigCodec = lazySchema(() =>
  z.looseObject({
    value: z.union([ThrottlingConfigValueCodec, z.null()]),
    label: z.string(),
    id: z.string(),
  })
);

const browserEncryptedSimple = () => ({
  [ConfigKey.METADATA]: MetadataCodec,
  [ConfigKey.PLAYWRIGHT_OPTIONS]: z.string().optional(),
  [ConfigKey.TEXT_ASSERTION]: z.string().optional(),
});

const browserSensitiveSimple = () => ({
  [ConfigKey.SOURCE_INLINE]: InlineScriptString,
  [ConfigKey.SOURCE_PROJECT_CONTENT]: z.string(),
  [ConfigKey.URLS]: z.union([z.string(), z.null()]),
  [ConfigKey.PORT]: z.union([z.number(), z.null()]),
});

const browserEncryptedAdvanced = () => ({
  [ConfigKey.SCREENSHOTS]: z.string(),
  [ConfigKey.JOURNEY_FILTERS_MATCH]: z.string(),
  [ConfigKey.JOURNEY_FILTERS_TAGS]: z.array(z.string()),
  [ConfigKey.IGNORE_HTTPS_ERRORS]: z.boolean(),
  [ConfigKey.CERTIFICATE_ERROR_SPKI_ALLOWLIST]: z.array(z.string()),
  [ConfigKey.THROTTLING_CONFIG]: ThrottlingConfigCodec,
});

const browserSensitiveAdvanced = () => ({
  [ConfigKey.SYNTHETICS_ARGS]: z.array(z.string()),
});

export const EncryptedBrowserSimpleFieldsCodec = lazySchema(() =>
  z.looseObject({
    ...commonRequired(),
    ...commonOptional(),
    ...browserEncryptedSimple(),
  })
);

export const BrowserSensitiveSimpleFieldsCodec = lazySchema(() =>
  z.looseObject({
    ...commonRequired(),
    ...commonOptional(),
    ...browserSensitiveSimple(),
  })
);

export const EncryptedBrowserAdvancedFieldsCodec = lazySchema(() =>
  z.looseObject(browserEncryptedAdvanced())
);
export const BrowserSensitiveAdvancedFieldsCodec = lazySchema(() =>
  z.looseObject(browserSensitiveAdvanced())
);

export const BrowserSimpleFieldsCodec = lazySchema(() =>
  z.looseObject({
    ...commonRequired(),
    ...commonOptional(),
    ...browserEncryptedSimple(),
    ...browserSensitiveSimple(),
  })
);

export const BrowserAdvancedFieldsCodec = lazySchema(() =>
  z.looseObject({
    ...browserEncryptedAdvanced(),
    ...browserSensitiveAdvanced(),
  })
);

export const EncryptedBrowserFieldsCodec = lazySchema(() =>
  z.looseObject({
    ...commonRequired(),
    ...commonOptional(),
    ...browserEncryptedSimple(),
    ...browserEncryptedAdvanced(),
    ...tlsFields(),
  })
);

export const BrowserFieldsCodec = lazySchema(() =>
  z.looseObject({
    ...commonRequired(),
    ...commonOptional(),
    ...browserEncryptedSimple(),
    ...browserSensitiveSimple(),
    ...browserEncryptedAdvanced(),
    ...browserSensitiveAdvanced(),
    ...tlsFields(),
    ...tlsSensitiveFields(),
  })
);

// API monitor — twin of io-ts's API section in
// ../monitor_management/monitor_types.ts. Shares Browser's simple fields, but
// omits SCREENSHOTS / THROTTLING_CONFIG (browser/CDP-specific; Heartbeat's
// api plugin, elastic/beats#50802, never launches a browser).
const apiEncryptedAdvanced = () => ({
  [ConfigKey.JOURNEY_FILTERS_MATCH]: z.string(),
  [ConfigKey.JOURNEY_FILTERS_TAGS]: z.array(z.string()),
  [ConfigKey.IGNORE_HTTPS_ERRORS]: z.boolean(),
  [ConfigKey.CERTIFICATE_ERROR_SPKI_ALLOWLIST]: z.array(z.string()),
});

export const EncryptedAPISimpleFieldsCodec = EncryptedBrowserSimpleFieldsCodec;
export const APISensitiveSimpleFieldsCodec = BrowserSensitiveSimpleFieldsCodec;
export const APISimpleFieldsCodec = BrowserSimpleFieldsCodec;

export const EncryptedAPIAdvancedFieldsCodec = lazySchema(() =>
  z.looseObject(apiEncryptedAdvanced())
);
export const APISensitiveAdvancedFieldsCodec = BrowserSensitiveAdvancedFieldsCodec;
export const APIAdvancedFieldsCodec = lazySchema(() =>
  z.looseObject({
    ...apiEncryptedAdvanced(),
    ...browserSensitiveAdvanced(),
  })
);

export const EncryptedAPIFieldsCodec = lazySchema(() =>
  z.looseObject({
    ...commonRequired(),
    ...commonOptional(),
    ...browserEncryptedSimple(),
    ...apiEncryptedAdvanced(),
    ...tlsFields(),
  })
);

export const APIFieldsCodec = lazySchema(() =>
  z.looseObject({
    ...commonRequired(),
    ...commonOptional(),
    ...browserEncryptedSimple(),
    ...browserSensitiveSimple(),
    ...apiEncryptedAdvanced(),
    ...browserSensitiveAdvanced(),
    ...tlsFields(),
    ...tlsSensitiveFields(),
  })
);

export const MonitorFieldsCodec = lazySchema(() =>
  z.looseObject({
    ...commonRequired(),
    ...commonOptional(),
    ...httpSimple(),
    ...httpAdvanced(),
    ...httpSensitiveAdvanced(),
    ...tcpSimple(),
    ...tcpAdvanced(),
    ...tcpSensitiveAdvanced(),
    ...icmpSimple(),
    ...browserEncryptedSimple(),
    ...browserSensitiveSimple(),
    ...browserEncryptedAdvanced(),
    ...browserSensitiveAdvanced(),
    ...tlsFields(),
    ...tlsSensitiveFields(),
    // Spread order leaves `urls` as `string | null`. The per-type codecs overlap on `string`.
    [ConfigKey.URLS]: getNonEmptyStringCodec('url'),
  })
);

export const MonitorFieldsResultCodec = lazySchema(() =>
  MonitorFieldsCodec.extend({
    id: z.string(),
    updated_at: z.string(),
    created_at: z.string(),
  })
);

export const SyntheticsMonitorCodec = lazySchema(() =>
  z.union([
    HTTPFieldsCodec,
    TCPFieldsCodec,
    ICMPSimpleFieldsCodec,
    BrowserFieldsCodec,
    APIFieldsCodec,
  ])
);

export const EncryptedSyntheticsMonitorCodec = lazySchema(() =>
  z.union([
    EncryptedHTTPFieldsCodec,
    EncryptedTCPFieldsCodec,
    ICMPSimpleFieldsCodec,
    EncryptedBrowserFieldsCodec,
    EncryptedAPIFieldsCodec,
  ])
);

export const SyntheticsMonitorWithIdCodec = lazySchema(() =>
  SyntheticsMonitorCodec.and(
    z.looseObject({
      id: z.string(),
      updated_at: z.string(),
      created_at: z.string(),
      spaces: z.array(z.string()).optional(),
      spaceId: z.string().optional(),
      revision: z.number().optional(),
    })
  )
);

export const HeartbeatFieldsCodec = lazySchema(() =>
  z.looseObject({
    config_id: z.string(),
    run_once: z.boolean().optional(),
    test_run_id: z.string().optional(),
    'monitor.project.name': z.string().optional(),
    'monitor.id': z.string().optional(),
    'monitor.project.id': z.string().optional(),
    'monitor.fleet_managed': z.boolean().optional(),
    'monitor.interval': z.number().optional(),
    meta: z.record(z.string(), z.union([z.string(), z.array(z.string())])).optional(),
    kibanaUrl: z.string().optional(),
  })
);

export const HeartbeatConfigCodec = lazySchema(() =>
  SyntheticsMonitorCodec.and(
    z.looseObject({
      id: z.string(),
      fields_under_root: z.boolean().optional(),
      fields: HeartbeatFieldsCodec.optional(),
    })
  )
);

export const EncryptedSyntheticsSavedMonitorCodec = lazySchema(() =>
  EncryptedSyntheticsMonitorCodec.and(
    z.looseObject({
      id: z.string(),
      updated_at: z.string(),
      created_at: z.string(),
    })
  )
);

export const MonitorDefaultsCodec = lazySchema(() =>
  z.looseObject({
    [MonitorTypeEnum.HTTP]: HTTPFieldsCodec,
    [MonitorTypeEnum.TCP]: TCPFieldsCodec,
    [MonitorTypeEnum.ICMP]: ICMPSimpleFieldsCodec,
    [MonitorTypeEnum.BROWSER]: BrowserFieldsCodec,
    [MonitorTypeEnum.API]: APIFieldsCodec,
  })
);

export const MonitorManagementListResultCodec = lazySchema(() =>
  z.looseObject({
    monitors: z.array(EncryptedSyntheticsSavedMonitorCodec),
    page: z.number(),
    perPage: z.number(),
    total: z.union([z.number(), z.null()]),
    absoluteTotal: z.union([z.number(), z.null()]),
    syncErrors: z.union([ServiceLocationErrors, z.null()]),
  })
);

export const SyntheticsMonitorWithSecretsCodec = lazySchema(() =>
  EncryptedSyntheticsMonitorCodec.and(
    z.looseObject({
      secrets: z.string(),
    })
  )
);
