/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type React from 'react';
import type {
  UseFormReturn,
  ControllerRenderProps,
  ControllerFieldState,
  FormState,
  UseControllerProps,
  FieldValues,
} from 'react-hook-form';
import type {
  ConfigKey,
  ServiceLocation,
  FormMonitorType,
  HttpAuthMethod,
  KerberosAuthType,
  MonitorFields,
  ResponseCheckJSON,
  RequestBodyCheck,
} from '../../../../../common/runtime_types/monitor_management';
import type { AlertConfigKey } from './constants';

export type StepKey = 'step1' | 'step2' | 'step3' | 'scriptEdit';

export interface Step {
  title: string;
  children: React.ReactNode;
}

export type StepMap = Record<FormMonitorType, Step[]>;

export * from '../../../../../common/runtime_types/monitor_management';
export type * from '../../../../../common/types/monitor_validation';

export interface FormLocation {
  id: string;
  isServiceManaged: boolean;
  label: string;
  isInvalid?: boolean;
}

export type FormConfig = Omit<MonitorFields, ConfigKey.PROCESSORS> & {
  [ConfigKey.PROCESSORS]?: string;
  isTLSEnabled: boolean;
  // UI-only selector that controls which mutually exclusive HTTP auth scheme is shown.
  authType: HttpAuthMethod;
  ['schedule.number']: string;
  ['schedule.unit']: string;
  ['schedule.cron']?: string | null;
  ['schedule.timezone']?: string;
  ['source.inline']: string;
  [AlertConfigKey.STATUS_ENABLED]: boolean;
  [AlertConfigKey.TLS_ENABLED]: boolean;
  [ConfigKey.LOCATIONS]: FormLocation[];

  /* Dot notation keys must have a type configuration both for their flattened and nested
   * variation in order for types to register for react hook form. For example, `AlertConfigKey.STATUS_ENABLED`
   * must be defined both as `alert.config.enabled: boolean` and `alert: { config: { enabled: boolean } }` */
  alert: {
    status: {
      enabled: boolean;
    };
  };
  ssl: {
    supported_protocols: MonitorFields[ConfigKey.TLS_VERSION];
  };
  check: {
    request: {
      body: RequestBodyCheck;
    };
    response: {
      json: ResponseCheckJSON[];
    };
  };
  // Nested auth objects (also present via ConfigKey.KERBEROS / ConfigKey.NTLM on MonitorFields).
  kerberos: {
    enabled: boolean;
    auth_type: KerberosAuthType;
    username: string;
    password: string;
    keytab: string;
    config_path: string;
    krb5_conf: string;
    realm: string;
    service_name: string;
    enable_krb5_fast: boolean;
  };
  ntlm: {
    enabled: boolean;
    username: string;
    password: string;
    domain: string;
    workstation: string;
  };
  ['kerberos.enabled']: boolean;
  ['kerberos.auth_type']: KerberosAuthType;
  ['kerberos.username']: string;
  ['kerberos.password']: string;
  ['kerberos.keytab']: string;
  ['kerberos.config_path']: string;
  ['kerberos.krb5_conf']: string;
  ['kerberos.realm']: string;
  ['kerberos.service_name']: string;
  ['kerberos.enable_krb5_fast']: boolean;
  ['ntlm.enabled']: boolean;
  ['ntlm.username']: string;
  ['ntlm.password']: string;
  ['ntlm.domain']: string;
  ['ntlm.workstation']: string;
};

export interface FieldMeta<TFieldKey extends keyof FormConfig> {
  fieldKey: keyof FormConfig;
  component: React.ComponentType<any>;
  label?: string | React.ReactNode;
  labelAppend?: React.ReactNode;
  ariaLabel?: string;
  helpText?: string | React.ReactNode;
  hidden?: (dependencies: unknown[]) => boolean;
  props?: (params: {
    field?: ControllerRenderProps<FormConfig, TFieldKey>;
    formState: FormState<FormConfig>;
    setValue: UseFormReturn<FormConfig>['setValue'];
    trigger: UseFormReturn<FormConfig>['trigger'];
    reset: UseFormReturn<FormConfig>['reset'];
    locations: Array<ServiceLocation & { key: string }>;
    dependencies: unknown[];
    dependenciesFieldMeta: Record<keyof FormConfig, ControllerFieldState>;
    space?: string;
    isEdit?: boolean;
  }) => Record<string, any>;
  controlled?: boolean;
  showErrorBeforeTouch?: boolean;
  required?: boolean;
  customHook?: (value: unknown) => {
    // custom hooks are only supported for controlled components and only supported for determining error validation
    func: Function;
    params: unknown;
    fieldKey: string;
    error: string;
  };
  onChange?: (
    event: React.ChangeEvent<HTMLInputElement>,
    formOnChange: (event: React.ChangeEvent<HTMLInputElement>) => void
  ) => void;
  validation?: (dependencies: unknown[]) => UseControllerProps<FieldValues, TFieldKey>['rules'];
  error?: React.ReactNode;
  dependencies?: Array<keyof FormConfig>; // fields that another field may depend on or for validation. Values are passed to the validation function
}

export interface FieldMap {
  [ConfigKey.FORM_MONITOR_TYPE]: FieldMeta<ConfigKey.FORM_MONITOR_TYPE>;
  [`urls__single`]: FieldMeta<ConfigKey.URLS>;
  [`urls__http`]: FieldMeta<ConfigKey.URLS>;
  [`hosts__tcp`]: FieldMeta<ConfigKey.HOSTS>;
  [`hosts__icmp`]: FieldMeta<ConfigKey.HOSTS>;
  [ConfigKey.NAME]: FieldMeta<ConfigKey.NAME>;
  ['schedule.number']: FieldMeta<ConfigKey.SCHEDULE>;
  ['schedule.cron']: FieldMeta<'schedule.cron'>;
  ['schedule.timezone']: FieldMeta<'schedule.timezone'>;
  [ConfigKey.TAGS]: FieldMeta<ConfigKey.TAGS>;
  [ConfigKey.TIMEOUT]: FieldMeta<ConfigKey.TIMEOUT>;
  [ConfigKey.APM_SERVICE_NAME]: FieldMeta<ConfigKey.APM_SERVICE_NAME>;
  [ConfigKey.LOCATIONS]: FieldMeta<ConfigKey.LOCATIONS>;
  ['isTLSEnabled']: FieldMeta<'isTLSEnabled'>;
  [ConfigKey.TLS_VERSION]: FieldMeta<ConfigKey.TLS_VERSION>;
  [ConfigKey.TLS_VERIFICATION_MODE]: FieldMeta<ConfigKey.TLS_VERIFICATION_MODE>;
  [ConfigKey.TLS_CERTIFICATE]: FieldMeta<ConfigKey.TLS_CERTIFICATE>;
  [ConfigKey.TLS_CERTIFICATE_AUTHORITIES]: FieldMeta<ConfigKey.TLS_CERTIFICATE_AUTHORITIES>;
  [ConfigKey.TLS_KEY]: FieldMeta<ConfigKey.TLS_KEY>;
  [ConfigKey.TLS_KEY_PASSPHRASE]: FieldMeta<ConfigKey.TLS_KEY_PASSPHRASE>;
  [ConfigKey.SCREENSHOTS]: FieldMeta<ConfigKey.SCREENSHOTS>;
  [ConfigKey.ENABLED]: FieldMeta<ConfigKey.ENABLED>;
  [AlertConfigKey.STATUS_ENABLED]: FieldMeta<AlertConfigKey.STATUS_ENABLED>;
  [AlertConfigKey.TLS_ENABLED]: FieldMeta<AlertConfigKey.TLS_ENABLED>;
  [ConfigKey.NAMESPACE]: FieldMeta<ConfigKey.NAMESPACE>;
  [ConfigKey.MAX_REDIRECTS]: FieldMeta<ConfigKey.MAX_REDIRECTS>;
  [ConfigKey.WAIT]: FieldMeta<ConfigKey.WAIT>;
  ['authType']: FieldMeta<'authType'>;
  [ConfigKey.USERNAME]: FieldMeta<ConfigKey.USERNAME>;
  [ConfigKey.PASSWORD]: FieldMeta<ConfigKey.PASSWORD>;
  ['kerberos.auth_type']: FieldMeta<'kerberos.auth_type'>;
  ['kerberos.username']: FieldMeta<'kerberos.username'>;
  ['kerberos.password']: FieldMeta<'kerberos.password'>;
  ['kerberos.keytab']: FieldMeta<'kerberos.keytab'>;
  ['kerberos.config_path']: FieldMeta<'kerberos.config_path'>;
  ['kerberos.krb5_conf']: FieldMeta<'kerberos.krb5_conf'>;
  ['kerberos.realm']: FieldMeta<'kerberos.realm'>;
  ['kerberos.service_name']: FieldMeta<'kerberos.service_name'>;
  ['kerberos.enable_krb5_fast']: FieldMeta<'kerberos.enable_krb5_fast'>;
  ['ntlm.username']: FieldMeta<'ntlm.username'>;
  ['ntlm.password']: FieldMeta<'ntlm.password'>;
  ['ntlm.domain']: FieldMeta<'ntlm.domain'>;
  ['ntlm.workstation']: FieldMeta<'ntlm.workstation'>;
  [ConfigKey.PROXY_URL]: FieldMeta<ConfigKey.PROXY_URL>;
  [ConfigKey.PROXY_HEADERS]: FieldMeta<ConfigKey.PROXY_HEADERS>;
  ['proxy_url__tcp']: FieldMeta<ConfigKey.PROXY_URL>;
  [ConfigKey.REQUEST_METHOD_CHECK]: FieldMeta<ConfigKey.REQUEST_METHOD_CHECK>;
  [ConfigKey.REQUEST_HEADERS_CHECK]: FieldMeta<ConfigKey.REQUEST_HEADERS_CHECK>;
  [ConfigKey.REQUEST_BODY_CHECK]: FieldMeta<ConfigKey.REQUEST_BODY_CHECK>;
  [ConfigKey.RESPONSE_HEADERS_INDEX]: FieldMeta<ConfigKey.RESPONSE_HEADERS_INDEX>;
  [ConfigKey.RESPONSE_BODY_INDEX]: FieldMeta<ConfigKey.RESPONSE_BODY_INDEX>;
  [ConfigKey.RESPONSE_BODY_MAX_BYTES]: FieldMeta<ConfigKey.RESPONSE_BODY_MAX_BYTES>;
  [ConfigKey.RESPONSE_STATUS_CHECK]: FieldMeta<ConfigKey.RESPONSE_STATUS_CHECK>;
  [ConfigKey.RESPONSE_HEADERS_CHECK]: FieldMeta<ConfigKey.RESPONSE_HEADERS_CHECK>;
  [ConfigKey.RESPONSE_BODY_CHECK_POSITIVE]: FieldMeta<ConfigKey.RESPONSE_BODY_CHECK_POSITIVE>;
  [ConfigKey.RESPONSE_BODY_CHECK_NEGATIVE]: FieldMeta<ConfigKey.RESPONSE_BODY_CHECK_NEGATIVE>;
  [ConfigKey.RESPONSE_JSON_CHECK]: FieldMeta<ConfigKey.RESPONSE_JSON_CHECK>;
  [ConfigKey.RESPONSE_RECEIVE_CHECK]: FieldMeta<ConfigKey.RESPONSE_RECEIVE_CHECK>;
  [ConfigKey.REQUEST_SEND_CHECK]: FieldMeta<ConfigKey.REQUEST_SEND_CHECK>;
  ['source.inline']: FieldMeta<ConfigKey.SOURCE_INLINE>;
  [ConfigKey.TEXT_ASSERTION]: FieldMeta<ConfigKey.TEXT_ASSERTION>;
  [ConfigKey.THROTTLING_CONFIG]: FieldMeta<ConfigKey.THROTTLING_CONFIG>;
  [ConfigKey.PARAMS]: FieldMeta<ConfigKey.PARAMS>;
  [ConfigKey.PROCESSORS]: FieldMeta<ConfigKey.PROCESSORS>;
  [ConfigKey.PLAYWRIGHT_OPTIONS]: FieldMeta<ConfigKey.PLAYWRIGHT_OPTIONS>;
  [ConfigKey.SYNTHETICS_ARGS]: FieldMeta<ConfigKey.SYNTHETICS_ARGS>;
  [ConfigKey.IGNORE_HTTPS_ERRORS]: FieldMeta<ConfigKey.IGNORE_HTTPS_ERRORS>;
  [ConfigKey.CERTIFICATE_ERROR_SPKI_ALLOWLIST]: FieldMeta<ConfigKey.CERTIFICATE_ERROR_SPKI_ALLOWLIST>;
  [ConfigKey.MODE]: FieldMeta<ConfigKey.MODE>;
  [ConfigKey.IPV4]: FieldMeta<ConfigKey.IPV4>;
  [ConfigKey.MAX_ATTEMPTS]: FieldMeta<ConfigKey.MAX_ATTEMPTS>;
  [ConfigKey.LABELS]: FieldMeta<ConfigKey.LABELS>;
  [ConfigKey.MAINTENANCE_WINDOWS]: FieldMeta<ConfigKey.MAINTENANCE_WINDOWS>;
  [ConfigKey.KIBANA_SPACES]: FieldMeta<ConfigKey.KIBANA_SPACES>;
}
