/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema, type Type } from '@kbn/config-schema';
import { ConfigKey } from '../../../common/constants/monitor_management';

/**
 * Attribute names stored on a monitor saved object: every ConfigKey, `secrets`
 * (the packed secretKeys payload) and `retest_on_failure`, which the monitor
 * codecs add outside ConfigKey.
 */
// Keep this schema snapshot static. New saved object attributes need a new model version.
const MONITOR_ATTRIBUTE_KEYS_V1 = [
  ConfigKey.ALERT_CONFIG,
  ConfigKey.APM_SERVICE_NAME,
  ConfigKey.CUSTOM_HEARTBEAT_ID,
  ConfigKey.CONFIG_ID,
  ConfigKey.CONFIG_HASH,
  ConfigKey.ENABLED,
  ConfigKey.FORM_MONITOR_TYPE,
  ConfigKey.HOSTS,
  ConfigKey.IGNORE_HTTPS_ERRORS,
  ConfigKey.CERTIFICATE_ERROR_SPKI_ALLOWLIST,
  ConfigKey.MONITOR_SOURCE_TYPE,
  ConfigKey.JOURNEY_FILTERS_MATCH,
  ConfigKey.JOURNEY_FILTERS_TAGS,
  ConfigKey.JOURNEY_ID,
  ConfigKey.KERBEROS,
  ConfigKey.NTLM,
  ConfigKey.MAX_REDIRECTS,
  ConfigKey.METADATA,
  ConfigKey.LABELS,
  ConfigKey.MODE,
  ConfigKey.MONITOR_TYPE,
  ConfigKey.NAME,
  ConfigKey.NAMESPACE,
  ConfigKey.LOCATIONS,
  ConfigKey.PARAMS,
  ConfigKey.PASSWORD,
  ConfigKey.PLAYWRIGHT_OPTIONS,
  ConfigKey.ORIGINAL_SPACE,
  ConfigKey.PORT,
  ConfigKey.PROXY_URL,
  ConfigKey.PROXY_HEADERS,
  ConfigKey.PROXY_USE_LOCAL_RESOLVER,
  ConfigKey.RESPONSE_BODY_CHECK_NEGATIVE,
  ConfigKey.RESPONSE_BODY_CHECK_POSITIVE,
  ConfigKey.RESPONSE_JSON_CHECK,
  ConfigKey.RESPONSE_BODY_INDEX,
  ConfigKey.RESPONSE_HEADERS_CHECK,
  ConfigKey.RESPONSE_HEADERS_INDEX,
  ConfigKey.RESPONSE_BODY_MAX_BYTES,
  ConfigKey.RESPONSE_RECEIVE_CHECK,
  ConfigKey.RESPONSE_STATUS_CHECK,
  ConfigKey.REQUEST_BODY_CHECK,
  ConfigKey.REQUEST_HEADERS_CHECK,
  ConfigKey.REQUEST_METHOD_CHECK,
  ConfigKey.REQUEST_SEND_CHECK,
  ConfigKey.REVISION,
  ConfigKey.SCHEDULE,
  ConfigKey.SCREENSHOTS,
  ConfigKey.SOURCE_PROJECT_CONTENT,
  ConfigKey.SOURCE_INLINE,
  ConfigKey.IPV4,
  ConfigKey.IPV6,
  ConfigKey.PROJECT_ID,
  ConfigKey.SYNTHETICS_ARGS,
  ConfigKey.TEXT_ASSERTION,
  ConfigKey.TLS_CERTIFICATE_AUTHORITIES,
  ConfigKey.TLS_CERTIFICATE,
  ConfigKey.TLS_KEY,
  ConfigKey.TLS_KEY_PASSPHRASE,
  ConfigKey.TLS_VERIFICATION_MODE,
  ConfigKey.TLS_VERSION,
  ConfigKey.TAGS,
  ConfigKey.TIMEOUT,
  ConfigKey.THROTTLING_CONFIG,
  ConfigKey.URLS,
  ConfigKey.USERNAME,
  ConfigKey.WAIT,
  ConfigKey.MONITOR_QUERY_ID,
  ConfigKey.MAX_ATTEMPTS,
  ConfigKey.MAINTENANCE_WINDOWS,
  ConfigKey.KIBANA_SPACES,
  'secrets',
  'retest_on_failure',
];

export const MONITOR_ATTRIBUTE_KEYS: string[] = [
  ...MONITOR_ATTRIBUTE_KEYS_V1,
  ConfigKey.PROCESSORS,
];

const getMonitorAttributeSchema = (keys: string[], unknowns: 'forbid' | 'ignore') => {
  const props = Object.fromEntries(keys.map((key) => [key, schema.maybe(schema.any())])) as Record<
    string,
    Type<unknown>
  >;
  return schema.object(props, { unknowns });
};

// Only the keys are checked. The routes already validate values, and a value check
// here could reject a document that was stored earlier: a space change deletes the
// saved object before it creates it again, and after a rollback one rejected
// document fails the whole find request.
/** Rejects an attribute this version does not store. */
export const monitorCreateSchemaV1 = getMonitorAttributeSchema(MONITOR_ATTRIBUTE_KEYS_V1, 'forbid');

/** Drops attributes a later version added, so a rolled-back release can still save the monitor. */
export const monitorForwardCompatibilitySchemaV1 = getMonitorAttributeSchema(
  MONITOR_ATTRIBUTE_KEYS_V1,
  'ignore'
);

/** Rejects an attribute this version does not store. */
export const monitorCreateSchema = getMonitorAttributeSchema(MONITOR_ATTRIBUTE_KEYS, 'forbid');

/** Drops attributes a later version added, so a rolled-back release can still save the monitor. */
export const monitorForwardCompatibilitySchema = getMonitorAttributeSchema(
  MONITOR_ATTRIBUTE_KEYS,
  'ignore'
);
