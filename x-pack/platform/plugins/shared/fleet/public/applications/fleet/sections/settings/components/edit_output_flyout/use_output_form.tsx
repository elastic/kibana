/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useRef, useState } from 'react';

import { i18n } from '@kbn/i18n';

import type { EuiComboBoxOptionOption } from '@elastic/eui';

import { useYaml } from '../../../../../../services';

import {
  getDefaultPresetForEsOutput,
  isBeatsOutput,
  isOtelExporterOutput,
  isOtlpOutput,
} from '../../../../../../../common/services/output_helpers';

import type {
  KafkaOutput,
  NewElasticsearchOutput,
  NewLogstashOutput,
  NewOtlpOutput,
  NewOutput,
  NewRemoteElasticsearchOutput,
  OtelExporterOutput,
  SOSecret,
  SOSecretOrNull,
} from '../../../../../../../common/types/models';

import {
  kafkaAcknowledgeReliabilityLevel,
  kafkaAuthType,
  kafkaCompressionType,
  kafkaConnectionType,
  kafkaPartitionType,
  kafkaSaslMechanism,
  kafkaTopicsType,
  kafkaVerificationModes,
  outputType,
} from '../../../../../../../common/constants';

import {
  sendPostOutput,
  useComboInput,
  useInput,
  useSecretInput,
  useNumberInput,
  useSelectInput,
  useSwitchInput,
  useStartServices,
  useConfig,
  useFleetStatus,
  useRadioInput,
  sendPutOutput,
  useKeyValueInput,
  useAuthz,
  useComboBoxWithCustomInput,
} from '../../../../hooks';
import type { Output } from '../../../../types';
import { useConfirmModal } from '../../hooks/use_confirm_modal';
import { ExperimentalFeaturesService } from '../../../../services';

import {
  validateName,
  validateESHosts,
  validateLogstashHosts,
  createValidateYamlConfig,
  validateCATrustedFingerPrint,
  validateServiceToken,
  validateServiceTokenSecret,
  validateSSLCertificate,
  validateSSLKey,
  validateSSLKeySecret,
  validateKafkaUsername,
  validateKafkaPassword,
  validateKafkaPasswordSecret,
  validateKafkaHeaders,
  validateKafkaStaticTopic,
  validateKafkaClientId,
  validateKafkaHosts,
  validateKafkaPartitioningGroupEvents,
  validateDynamicKafkaTopics,
  validateKibanaURL,
  validateKibanaAPIKey,
  validateSslPathInput,
  validateSslPathsCombo,
} from './output_form_validators';
import { confirmUpdate } from './confirm_update';
import type { KafkaKerberosInputs } from './use_kafka_kerberos_inputs';
import {
  buildKafkaKerberosConfig,
  extractKafkaKerberosSecrets,
  hasKafkaKerberosInput,
  isKafkaKerberosWithoutSettings,
  useKafkaKerberosInputs,
  validateKafkaKerberosInputs,
} from './use_kafka_kerberos_inputs';
import type { KafkaOAuth2Inputs } from './use_kafka_oauth2_inputs';
import {
  buildKafkaOAuth2Config,
  extractKafkaOAuth2Secrets,
  useKafkaOAuth2Inputs,
  validateKafkaOAuth2Inputs,
} from './use_kafka_oauth2_inputs';
import type { OtlpInputs } from './use_otlp_inputs';
import {
  buildOtlpExporterConfig,
  getOtlpInputEndpoints,
  useOtlpInputs,
  validateOtlpInputs,
} from './use_otlp_inputs';
import type { OtlpAuthInputs } from './use_otlp_auth_inputs';
import {
  buildOtlpAuth,
  getSelectedOtlpAuthHeaderName,
  isOtlpAuthAvailable,
  isOtlpAuthSelected,
  useOtlpAuthInputs,
  getOtlpAzureEndpoints,
  validateOtlpAuthInputs,
} from './use_otlp_auth_inputs';
import type { OtlpTlsInputs } from './use_otlp_tls_inputs';
import {
  buildOtlpTls,
  buildOtlpTlsSecrets,
  hasOtlpTlsPairedErrors,
  useOtlpTlsInputs,
  validateOtlpTlsInputs,
} from './use_otlp_tls_inputs';

const DEFAULT_QUEUE_MAX_SIZE = 4096;

export interface OutputFormInputsType
  extends KafkaOAuth2Inputs, KafkaKerberosInputs, OtlpInputs, OtlpAuthInputs, OtlpTlsInputs {
  nameInput: ReturnType<typeof useInput>;
  typeInput: ReturnType<typeof useInput>;
  elasticsearchUrlInput: ReturnType<typeof useComboInput>;
  remoteElasticsearchUrlInput: ReturnType<typeof useComboInput>;
  diskQueueEnabledInput: ReturnType<typeof useSwitchInput>;
  diskQueuePathInput: ReturnType<typeof useInput>;
  diskQueueMaxSizeInput: ReturnType<typeof useNumberInput>;
  diskQueueEncryptionEnabled: ReturnType<typeof useSwitchInput>;
  diskQueueCompressionEnabled: ReturnType<typeof useSwitchInput>;
  compressionLevelInput: ReturnType<typeof useSelectInput>;
  logstashEnableSSLInput: ReturnType<typeof useSwitchInput>;
  logstashHostsInput: ReturnType<typeof useComboInput>;
  presetInput: ReturnType<typeof useInput>;
  additionalYamlConfigInput: ReturnType<typeof useInput>;
  otelExporterConfigInput: ReturnType<typeof useInput>;
  defaultOutputInput: ReturnType<typeof useSwitchInput>;
  defaultMonitoringOutputInput: ReturnType<typeof useSwitchInput>;
  caTrustedFingerprintInput: ReturnType<typeof useInput>;
  serviceTokenInput: ReturnType<typeof useInput>;
  serviceTokenSecretInput: ReturnType<typeof useSecretInput>;
  syncIntegrationsInput: ReturnType<typeof useSwitchInput>;
  kibanaURLInput: ReturnType<typeof useInput>;
  kibanaAPIKeyInput: ReturnType<typeof useInput>;
  syncUninstalledIntegrationsInput: ReturnType<typeof useSwitchInput>;
  sslCertificateInput: ReturnType<typeof useInput>;
  sslKeyInput: ReturnType<typeof useInput>;
  sslKeySecretInput: ReturnType<typeof useSecretInput>;
  sslCertificateAuthoritiesInput: ReturnType<typeof useComboInput>;
  proxyIdInput: ReturnType<typeof useInput>;
  loadBalanceEnabledInput: ReturnType<typeof useSwitchInput>;
  memQueueEvents: ReturnType<typeof useNumberInput>;
  queueFlushTimeout: ReturnType<typeof useNumberInput>;
  maxBatchBytes: ReturnType<typeof useNumberInput>;
  kafkaHostsInput: ReturnType<typeof useComboInput>;
  kafkaVersionInput: ReturnType<typeof useInput>;
  kafkaVerificationModeInput: ReturnType<typeof useInput>;
  kafkaAuthMethodInput: ReturnType<typeof useRadioInput>;
  kafkaConnectionTypeInput: ReturnType<typeof useRadioInput>;
  kafkaSaslMechanismInput: ReturnType<typeof useRadioInput>;
  kafkaAuthUsernameInput: ReturnType<typeof useInput>;
  kafkaAuthPasswordInput: ReturnType<typeof useInput>;
  kafkaAuthPasswordSecretInput: ReturnType<typeof useSecretInput>;
  kafkaPartitionTypeInput: ReturnType<typeof useRadioInput>;
  kafkaPartitionTypeRandomInput: ReturnType<typeof useInput>;
  kafkaPartitionTypeHashInput: ReturnType<typeof useInput>;
  kafkaPartitionTypeRoundRobinInput: ReturnType<typeof useInput>;
  kafkaHeadersInput: ReturnType<typeof useKeyValueInput>;
  kafkaClientIdInput: ReturnType<typeof useInput>;
  kafkaTopicsInput: ReturnType<typeof useRadioInput>;
  kafkaStaticTopicInput: ReturnType<typeof useInput>;
  kafkaDynamicTopicInput: ReturnType<typeof useComboBoxWithCustomInput>;
  kafkaCompressionInput: ReturnType<typeof useSwitchInput>;
  kafkaCompressionLevelInput: ReturnType<typeof useInput>;
  kafkaCompressionCodecInput: ReturnType<typeof useInput>;
  kafkaBrokerTimeoutInput: ReturnType<typeof useInput>;
  kafkaBrokerReachabilityTimeoutInput: ReturnType<typeof useInput>;
  kafkaBrokerAckReliabilityInput: ReturnType<typeof useInput>;
  kafkaKeyInput: ReturnType<typeof useInput>;
  kafkaSslCertificateInput: ReturnType<typeof useInput>;
  kafkaSslKeyInput: ReturnType<typeof useInput>;
  kafkaSslKeySecretInput: ReturnType<typeof useSecretInput>;
  kafkaSslCertificateAuthoritiesInput: ReturnType<typeof useComboInput>;
  writeToStreams: ReturnType<typeof useSwitchInput>;
  otelDisableBeatsauthInput: ReturnType<typeof useSwitchInput>;
}

/**
 * The secret to send for a credential, or `undefined` to send none. An update that leaves out a
 * stored secret keeps it, so a stored secret the user cleared, or replaced with a plain text value,
 * is removed with an explicit `null`.
 */
export const getSecretToSend = (
  plainValue: string | undefined,
  secretValue: SOSecret | undefined,
  storedSecret: SOSecret | undefined
): SOSecretOrNull | undefined => {
  if (!plainValue && secretValue) {
    return secretValue;
  }
  return storedSecret ? null : undefined;
};

/** The secrets of a Kafka output payload, where `null` removes a stored secret. */
type KafkaOutputSecretsPayload = Pick<
  NonNullable<KafkaOutput['secrets']>,
  'oauth2' | 'kerberos'
> & {
  ssl?: { key: SOSecretOrNull };
  password?: SOSecretOrNull;
};

export function extractKafkaOutputSecrets(
  inputs: Pick<
    OutputFormInputsType,
    | 'kafkaSslKeyInput'
    | 'kafkaSslKeySecretInput'
    | 'kafkaAuthPasswordInput'
    | 'kafkaAuthPasswordSecretInput'
  >,
  methodSecrets?: Pick<NonNullable<KafkaOutput['secrets']>, 'oauth2' | 'kerberos'>,
  storedSecrets?: KafkaOutput['secrets']
): KafkaOutputSecretsPayload | null {
  const secrets: KafkaOutputSecretsPayload = {};

  if (methodSecrets?.oauth2) {
    secrets.oauth2 = methodSecrets.oauth2;
  }
  if (methodSecrets?.kerberos) {
    secrets.kerberos = methodSecrets.kerberos;
  }

  const sslKey = getSecretToSend(
    inputs.kafkaSslKeyInput.value,
    inputs.kafkaSslKeySecretInput.value,
    storedSecrets?.ssl?.key
  );
  if (sslKey !== undefined) {
    secrets.ssl = { key: sslKey };
  }

  const password = getSecretToSend(
    inputs.kafkaAuthPasswordInput.value,
    inputs.kafkaAuthPasswordSecretInput.value,
    storedSecrets?.password
  );
  if (password !== undefined) {
    secrets.password = password;
  }

  return Object.keys(secrets).length ? secrets : null;
}

export function extractDefaultStaticKafkaTopic(o: KafkaOutput): string {
  if (o?.topic?.includes('%{[')) {
    return '';
  }

  return o?.topic || '';
}

export function extractDefaultDynamicKafkaTopics(
  o: KafkaOutput
): Array<EuiComboBoxOptionOption<string>> {
  if (!o?.topic || (o?.topic && !o.topic?.includes('%{['))) {
    return [];
  }
  const topic = o.topic;
  const simpleToken = topic.match(/^%\{\[([^\]]+)\]\}$/);
  return [
    {
      label: simpleToken ? simpleToken[1] : topic,
      value: topic,
    },
  ];
}

export function useOutputForm(onSucess: () => void, output?: Output, defaultOutput?: Output) {
  const fleetStatus = useFleetStatus();
  const authz = useAuthz();
  const yaml = useYaml();

  const { showExperimentalShipperOptions } = ExperimentalFeaturesService.get();

  const hasEncryptedSavedObjectConfigured = !fleetStatus.missingOptionalFeatures?.includes(
    'encrypted_saved_object_encryption_key_required'
  );

  const [isLoading, setIsloading] = useState(false);
  const { notifications, cloud } = useStartServices();
  const config = useConfig();
  const { confirm } = useConfirmModal();

  // preconfigured output do not allow edition
  const isPreconfigured = output?.is_preconfigured ?? false;
  const allowEdit = output?.allow_edit ?? [];

  function isDisabled(
    field:
      | keyof Output
      | keyof KafkaOutput
      | keyof NewRemoteElasticsearchOutput
      | keyof NewElasticsearchOutput
      | keyof NewOtlpOutput
  ) {
    if (!authz.fleet.allSettings) {
      return true;
    }

    if (!isPreconfigured) {
      return false;
    }

    return !allowEdit.includes(field);
  }

  const validateYamlConfigFn = yaml ? createValidateYamlConfig(yaml.parse) : () => undefined;

  const beatsOutput = output && isBeatsOutput(output) ? output : undefined;

  // Define inputs
  // Shared inputs
  const nameInput = useInput(output?.name ?? '', validateName, isDisabled('name'));
  const typeInput = useInput(output?.type ?? 'elasticsearch', undefined, isDisabled('type'));
  const additionalYamlConfigInput = useInput(
    beatsOutput?.config_yaml ?? '',
    validateYamlConfigFn,
    isDisabled('config_yaml')
  );

  const otelOutput = output && isOtelExporterOutput(output) ? output : undefined;

  const otelExporterConfigInput = useInput(
    otelOutput?.otel_exporter_config_yaml ?? '',
    validateYamlConfigFn,
    isDisabled('otel_exporter_config_yaml')
  );

  const otelDisableBeatsauthInput = useSwitchInput(
    otelOutput?.otel_disable_beatsauth ?? false,
    isDisabled('otel_disable_beatsauth')
  );

  const defaultOutputInput = useSwitchInput(
    output?.is_default ?? false,
    isDisabled('is_default') || output?.is_default
  );
  const defaultMonitoringOutputInput = useSwitchInput(
    output?.is_default_monitoring ?? false,
    isDisabled('is_default_monitoring') || output?.is_default_monitoring
  );

  // ES inputs
  const caTrustedFingerprintInput = useInput(
    beatsOutput?.ca_trusted_fingerprint ?? '',
    validateCATrustedFingerPrint,
    isDisabled('ca_trusted_fingerprint')
  );
  // ES output's host URL is restricted to default in serverless
  const isServerless = cloud?.isServerlessEnabled;
  const isEditingRemoteEsOutput = output?.type === outputType.RemoteElasticsearch;

  // When editing a remote ES output, the saved hosts belong to the remote ES input,
  // not the regular ES input. Use the default output hosts instead.
  // For an existing ES output (incl. the PrivateLink output) always show that output's own
  // hosts; only fall back to the default when creating a new output in serverless.
  const outputHosts = output && isBeatsOutput(output) ? (output.hosts ?? []) : [];
  const defaultHosts =
    defaultOutput && isBeatsOutput(defaultOutput) ? (defaultOutput.hosts ?? []) : [];
  const elasticsearchUrlDefaultValue = isEditingRemoteEsOutput
    ? defaultHosts
    : outputHosts.length
      ? outputHosts
      : isServerless
        ? defaultHosts
        : [];
  const elasticsearchUrlDisabled = isServerless || isDisabled('hosts');
  const elasticsearchUrlInput = useComboInput(
    'esHostsComboxBox',
    elasticsearchUrlDefaultValue,
    validateESHosts,
    elasticsearchUrlDisabled
  );

  // Remote ES has its own hosts input — separate from the regular ES hosts
  const remoteEsUrlDefaultValue =
    output?.type === outputType.RemoteElasticsearch ? output?.hosts || [] : [];
  const remoteElasticsearchUrlInput = useComboInput(
    'remoteEsHostsComboBox',
    remoteEsUrlDefaultValue,
    validateESHosts,
    isDisabled('hosts')
  );

  const presetInput = useInput(
    output && isBeatsOutput(output)
      ? (output.preset ??
          getDefaultPresetForEsOutput(output.config_yaml ?? '', yaml?.parse ?? (() => ({}))))
      : getDefaultPresetForEsOutput('', yaml?.parse ?? (() => ({}))),
    () => undefined,
    isDisabled('preset')
  );

  // Remote ES inputs
  const serviceTokenInput = useInput(
    (output as NewRemoteElasticsearchOutput)?.service_token ?? '',
    validateServiceToken,
    isDisabled('service_token')
  );

  const serviceTokenSecretInput = useSecretInput(
    (output as NewRemoteElasticsearchOutput)?.secrets?.service_token ?? '',
    validateServiceTokenSecret,
    isDisabled('service_token')
  );

  const syncIntegrationsInput = useSwitchInput(
    (output as NewRemoteElasticsearchOutput)?.sync_integrations ?? false,
    isDisabled('sync_integrations')
  );

  const kibanaAPIKeyInput = useInput(
    (output as NewRemoteElasticsearchOutput)?.kibana_api_key ?? '',
    syncIntegrationsInput.value ? validateKibanaAPIKey : undefined,
    isDisabled('kibana_api_key')
  );

  const kibanaURLInput = useInput(
    (output as NewRemoteElasticsearchOutput)?.kibana_url ?? '',
    (val) => validateKibanaURL(val, syncIntegrationsInput.value),
    isDisabled('kibana_url')
  );

  const syncUninstalledIntegrationsInput = useSwitchInput(
    (output as NewRemoteElasticsearchOutput)?.sync_uninstalled_integrations ?? false,
    isDisabled('sync_uninstalled_integrations')
  );
  /*
  Shipper feature flag - currently depends on the content of the yaml
  # Enables the shipper:
  shipper: {}

  # Also enables the shipper:
  shipper:
    enabled: true

  # Yet another way of enabling it:
  shipper:
    queue:
      ...

  # Disables the shipper
  shipper:
    enabled: false
  */
  const beatsShipper = output && isBeatsOutput(output) ? output.shipper : undefined;
  const configJs =
    output && isBeatsOutput(output) && output.config_yaml && yaml
      ? yaml.parse(output.config_yaml)
      : {};
  const isShipperDisabled = !configJs?.shipper || configJs?.shipper?.enabled === false;

  const diskQueueEnabledInput = useSwitchInput(beatsShipper?.disk_queue_enabled ?? false);
  const diskQueuePathInput = useInput(
    beatsShipper?.disk_queue_path ?? '',
    undefined,
    // @ts-expect-error upgrade typescript v5.9.3
    !diskQueueEnabledInput.value ?? false
  );
  const diskQueueMaxSizeInput = useNumberInput(
    beatsShipper?.disk_queue_max_size ?? DEFAULT_QUEUE_MAX_SIZE,
    undefined,
    // @ts-expect-error upgrade typescript v5.9.3
    !diskQueueEnabledInput.value ?? false
  );
  const diskQueueEncryptionEnabled = useSwitchInput(
    beatsShipper?.disk_queue_encryption_enabled ?? false,
    // @ts-expect-error upgrade typescript v5.9.3
    !diskQueueEnabledInput.value ?? false
  );
  const loadBalanceEnabledInput = useSwitchInput(beatsShipper?.disk_queue_enabled ?? false);
  const diskQueueCompressionEnabled = useSwitchInput(
    beatsShipper?.disk_queue_compression_enabled ?? false
  );

  const options = Array.from(Array(10).keys())
    .slice(1)
    .map((val) => {
      return { value: `${val}`, text: `Level ${val}` };
    });
  const compressionLevelInput = useSelectInput(
    options,
    // @ts-expect-error upgrade typescript v5.9.3
    `${beatsShipper?.compression_level}` ?? options[0].value,
    // @ts-expect-error upgrade typescript v5.9.3
    !diskQueueCompressionEnabled.value ?? false
  );

  const memQueueEvents = useNumberInput(beatsShipper?.mem_queue_events || undefined);
  const queueFlushTimeout = useNumberInput(beatsShipper?.queue_flush_timeout || undefined);
  const maxBatchBytes = useNumberInput(beatsShipper?.max_batch_bytes || undefined);

  const isSSLEditable = isDisabled('ssl');
  // Logstash inputs
  const logstashEnableSSLInput = useSwitchInput(
    output?.type === 'logstash' ? Boolean(output?.ssl) : true,
    isSSLEditable
  );

  const logstashHostsInput = useComboInput(
    'logstashHostsComboxBox',
    outputHosts,
    validateLogstashHosts,
    isDisabled('hosts')
  );
  const beatsSsl = output && isBeatsOutput(output) ? output.ssl : undefined;
  const sslCertificateAuthoritiesInput = useComboInput(
    'sslCertificateAuthoritiesComboxBox',
    beatsSsl?.certificate_authorities ?? [],
    validateSslPathsCombo,
    isSSLEditable
  );
  // Live mirror of sibling SSL field values so cross-field validators can read them
  // without forward references (respects no-use-before-define).
  const sslValuesRef = useRef({
    certificate: beatsSsl?.certificate ?? '',
    key: beatsSsl?.key ?? '',
    keySecret: (output as NewLogstashOutput)?.secrets?.ssl?.key,
  });

  // Client cert + key must be supplied as a pair (mTLS). The rule is active for ES and
  // remote-ES always, and for logstash only when its SSL toggle is on.
  // Kafka uses its own auth_type-gated inputs and is excluded here.
  const isSharedSslActive =
    typeInput.value === outputType.Elasticsearch ||
    typeInput.value === outputType.RemoteElasticsearch ||
    (typeInput.value === outputType.Logstash && logstashEnableSSLInput.value);

  const sslCertificateInput = useInput(
    beatsSsl?.certificate ?? '',
    (value: string) => {
      const { key, keySecret } = sslValuesRef.current;
      return isSharedSslActive && (key || keySecret)
        ? validateSSLCertificate(value)
        : validateSslPathInput(value);
    },
    isSSLEditable
  );
  sslValuesRef.current.certificate = sslCertificateInput.value;

  const sslKeyInput = useInput(
    beatsSsl?.key ?? '',
    (value: string) => {
      const { certificate, keySecret } = sslValuesRef.current;
      return isSharedSslActive && certificate && !keySecret
        ? validateSSLKey(value)
        : validateSslPathInput(value);
    },
    isSSLEditable
  );
  sslValuesRef.current.key = sslKeyInput.value;

  const sslKeySecretInput = useSecretInput(
    (output as NewLogstashOutput)?.secrets?.ssl?.key,
    (value) => {
      const { certificate, key } = sslValuesRef.current;
      return isSharedSslActive && certificate && !key ? validateSSLKeySecret(value) : undefined;
    },
    isSSLEditable
  );
  sslValuesRef.current.keySecret = sslKeySecretInput.value;

  const proxyIdInput = useInput(
    (output && isBeatsOutput(output) ? output.proxy_id : undefined) ?? '',
    () => undefined,
    isDisabled('proxy_id')
  );

  /**
   * Kafka inputs
   */

  const kafkaOutput = output as KafkaOutput;

  const kafkaVersionInput = useInput(
    kafkaOutput?.version ?? '1.0.0',
    undefined,
    isDisabled('version')
  );

  const kafkaHostsInput = useComboInput(
    'kafkaHostsComboBox',
    outputHosts,
    validateKafkaHosts,
    isDisabled('hosts')
  );

  const kafkaAuthMethodInput = useRadioInput(
    kafkaOutput?.auth_type ?? kafkaAuthType.None,
    isDisabled('auth_type')
  );

  const kafkaConnectionTypeInput = useRadioInput(
    kafkaOutput?.connection_type ?? kafkaConnectionType.Plaintext,
    isDisabled('connection_type')
  );

  const kafkaAuthUsernameInput = useInput(
    kafkaOutput?.username ?? undefined,
    kafkaAuthMethodInput.value === kafkaAuthType.Userpass ? validateKafkaUsername : undefined,
    isDisabled('username')
  );
  const kafkaAuthPasswordInput = useInput(
    kafkaOutput?.password ?? undefined,
    kafkaAuthMethodInput.value === kafkaAuthType.Userpass ? validateKafkaPassword : undefined,
    isDisabled('password')
  );

  const kafkaAuthPasswordSecretInput = useSecretInput(
    kafkaOutput?.secrets?.password,
    kafkaAuthMethodInput.value === kafkaAuthType.Userpass ? validateKafkaPasswordSecret : undefined,
    isDisabled('password')
  );

  const isKafkaOAuth2Selected = kafkaAuthMethodInput.value === kafkaAuthType.OAuth2;
  const kafkaOAuth2Inputs = useKafkaOAuth2Inputs(
    kafkaOutput,
    isKafkaOAuth2Selected,
    isDisabled('oauth2')
  );

  const isKafkaKerberosSelected = kafkaAuthMethodInput.value === kafkaAuthType.Kerberos;
  const kafkaKerberosInputs = useKafkaKerberosInputs(
    kafkaOutput,
    isKafkaKerberosSelected,
    isDisabled('kerberos')
  );
  // An output with the kerberos type and no settings was set up outside of this form, e.g. in the
  // advanced YAML. Until a Kerberos setting is entered, whether the form is shown or not, there is
  // nothing to validate or to send for it: the update keeps the authentication as it is.
  const isKafkaKerberosConfigured =
    isKafkaKerberosSelected &&
    (!isKafkaKerberosWithoutSettings(kafkaOutput) || hasKafkaKerberosInput(kafkaKerberosInputs));

  const kafkaSslCertificateAuthoritiesInput = useComboInput(
    'kafkaSslCertificateAuthoritiesComboBox',
    kafkaOutput?.ssl?.certificate_authorities ?? [],
    validateSslPathsCombo,
    isSSLEditable
  );
  const kafkaSslCertificateInput = useInput(
    kafkaOutput?.ssl?.certificate,
    kafkaAuthMethodInput.value === kafkaAuthType.Ssl ? validateSSLCertificate : undefined,
    isSSLEditable
  );
  const kafkaSslKeyInput = useInput(
    kafkaOutput?.ssl?.key as string,
    kafkaAuthMethodInput.value === kafkaAuthType.Ssl ? validateSSLKey : undefined,
    isSSLEditable
  );

  const kafkaSslKeySecretInput = useSecretInput(
    kafkaOutput?.secrets?.ssl?.key,
    kafkaAuthMethodInput.value === kafkaAuthType.Ssl ? validateSSLKeySecret : undefined,
    isSSLEditable
  );

  const kafkaVerificationModeInput = useInput(
    kafkaOutput?.ssl?.verification_mode ?? kafkaVerificationModes.Full,
    undefined,
    isSSLEditable
  );

  const kafkaSaslMechanismInput = useRadioInput(
    kafkaOutput?.sasl?.mechanism ?? kafkaSaslMechanism.Plain,
    isDisabled('sasl')
  );

  const kafkaPartitionTypeInput = useRadioInput(
    kafkaOutput?.partition ?? kafkaPartitionType.Random,
    isDisabled('partition')
  );

  const kafkaPartitionTypeRandomInput = useInput(
    kafkaOutput?.random?.group_events ? `${kafkaOutput.random.group_events}` : '1',
    kafkaPartitionTypeInput.value === kafkaPartitionType.Random
      ? validateKafkaPartitioningGroupEvents
      : undefined,
    isDisabled('partition')
  );
  const kafkaPartitionTypeHashInput = useInput(
    kafkaOutput?.hash?.hash,
    undefined,
    isDisabled('partition')
  );
  const kafkaPartitionTypeRoundRobinInput = useInput(
    kafkaOutput?.round_robin?.group_events ? `${kafkaOutput.round_robin.group_events}` : '1',
    kafkaPartitionTypeInput.value === kafkaPartitionType.RoundRobin
      ? validateKafkaPartitioningGroupEvents
      : undefined,
    isDisabled('partition')
  );

  const kafkaTopicsInput = useRadioInput(
    kafkaOutput?.topic && kafkaOutput?.topic?.includes('%{[')
      ? kafkaTopicsType.Dynamic
      : kafkaTopicsType.Static,
    isDisabled('topic')
  );

  const kafkaStaticTopicInput = useInput(
    extractDefaultStaticKafkaTopic(kafkaOutput),
    kafkaTopicsInput.value === kafkaTopicsType.Static ? validateKafkaStaticTopic : undefined,
    isDisabled('topic')
  );

  const kafkaDynamicTopicInput = useComboBoxWithCustomInput(
    'kafkaDynamicTopicComboBox',
    extractDefaultDynamicKafkaTopics(kafkaOutput),
    kafkaTopicsInput.value === kafkaTopicsType.Dynamic ? validateDynamicKafkaTopics : undefined,
    isDisabled('topic')
  );

  const kafkaHeadersInput = useKeyValueInput(
    'kafkaHeadersComboBox',
    kafkaOutput?.headers ?? [{ key: '', value: '' }],
    validateKafkaHeaders,
    isDisabled('headers')
  );

  const kafkaClientIdInput = useInput(
    kafkaOutput?.client_id ?? 'Elastic',
    validateKafkaClientId,
    isDisabled('client_id')
  );

  const kafkaCompressionInput = useSwitchInput(
    !!(kafkaOutput?.compression && kafkaOutput.compression !== kafkaCompressionType.None),
    isDisabled('compression')
  );
  const kafkaCompressionLevelInput = useInput(
    `${kafkaOutput?.compression_level ?? 4}`,
    undefined,
    isDisabled('compression_level')
  );
  const kafkaCompressionCodecInput = useInput(
    kafkaOutput?.compression && kafkaOutput.compression !== kafkaCompressionType.None
      ? kafkaOutput.compression
      : kafkaCompressionType.Gzip,
    undefined,
    isDisabled('compression')
  );

  const kafkaBrokerTimeoutInput = useInput(
    `${kafkaOutput?.timeout ?? 30}`,
    undefined,
    isDisabled('broker_timeout')
  );

  const kafkaBrokerReachabilityTimeoutInput = useInput(
    `${kafkaOutput?.broker_timeout ?? 30}`,
    undefined,
    isDisabled('timeout')
  );

  const kafkaBrokerAckReliabilityInput = useInput(
    `${kafkaOutput?.required_acks ?? kafkaAcknowledgeReliabilityLevel.Commit}`,
    undefined,
    isDisabled('required_acks')
  );

  const kafkaKeyInput = useInput(kafkaOutput?.key, undefined, isDisabled('key'));

  // Write to streams input - defaults to false
  const writeToStreams = useSwitchInput(
    (output as any)?.write_to_logs_streams ?? false,
    isDisabled('write_to_logs_streams')
  );

  const isLogstash = typeInput.value === outputType.Logstash;
  const isKafka = typeInput.value === outputType.Kafka;
  const isRemoteElasticsearch = typeInput.value === outputType.RemoteElasticsearch;
  const isOtlp = typeInput.value === outputType.Otlp;

  const isOtlpAuthDisabled = isDisabled('auth');
  const otlpAuthInputs = useOtlpAuthInputs(
    output && isOtlpOutput(output) ? output : undefined,
    isOtlp,
    isOtlpAuthDisabled
  );
  const isOtlpExporterDisabled = isDisabled('otlp_exporter');
  const otlpInputs = useOtlpInputs(
    output && isOtlpOutput(output) ? output : undefined,
    isOtlp,
    isOtlpExporterDisabled,
    {
      headerName: getSelectedOtlpAuthHeaderName(otlpAuthInputs),
      managedOtlpUrl: cloud?.managedOtlp?.url,
      allowManagedEndpoint: config.internal?.allowOtlpManagedEndpoint ?? false,
    }
  );
  // the client key is saved under `secrets` only, which a preconfigured output allows editing
  // separately from the exporter. While the other TLS settings are read-only, a saved key can be
  // replaced, and a key can only be added when those settings need one: a client certificate, set
  // either as PEM or as a file (not both), without a key file.
  const savedOtlpOutput = output && isOtlpOutput(output) ? output : undefined;
  const savedOtlpTls = savedOtlpOutput?.otlp_exporter?.tls;
  const canSetOtlpTlsKeyPemWithReadOnlyTls =
    !!savedOtlpOutput?.secrets?.otlp_exporter?.tls?.key_pem ||
    (!!savedOtlpTls?.cert_pem !== !!savedOtlpTls?.cert_file && !savedOtlpTls?.key_file);
  const isOtlpTlsKeyPemDisabled =
    isDisabled('secrets') || (isOtlpExporterDisabled && !canSetOtlpTlsKeyPemWithReadOnlyTls);
  const otlpTlsInputs = useOtlpTlsInputs(
    output && isOtlpOutput(output) ? output : undefined,
    isOtlp,
    isOtlpExporterDisabled,
    isOtlpTlsKeyPemDisabled
  );
  const isOtlpAuthEnabled = isOtlpAuthAvailable(
    getOtlpInputEndpoints(otlpInputs),
    cloud?.managedOtlp?.url
  );

  const inputs: OutputFormInputsType = {
    nameInput,
    typeInput,
    elasticsearchUrlInput,
    remoteElasticsearchUrlInput,
    diskQueueEnabledInput,
    diskQueuePathInput,
    diskQueueEncryptionEnabled,
    diskQueueMaxSizeInput,
    diskQueueCompressionEnabled,
    compressionLevelInput,
    logstashEnableSSLInput,
    logstashHostsInput,
    presetInput,
    additionalYamlConfigInput,
    otelExporterConfigInput,
    otelDisableBeatsauthInput,
    defaultOutputInput,
    defaultMonitoringOutputInput,
    caTrustedFingerprintInput,
    serviceTokenInput,
    serviceTokenSecretInput,
    kibanaAPIKeyInput,
    syncIntegrationsInput,
    kibanaURLInput,
    syncUninstalledIntegrationsInput,
    sslCertificateInput,
    sslKeyInput,
    sslKeySecretInput,
    sslCertificateAuthoritiesInput,
    proxyIdInput,
    loadBalanceEnabledInput,
    memQueueEvents,
    queueFlushTimeout,
    maxBatchBytes,
    kafkaVersionInput,
    kafkaHostsInput,
    kafkaVerificationModeInput,
    kafkaAuthMethodInput,
    kafkaConnectionTypeInput,
    kafkaAuthUsernameInput,
    kafkaAuthPasswordInput,
    kafkaAuthPasswordSecretInput,
    ...kafkaOAuth2Inputs,
    ...kafkaKerberosInputs,
    ...otlpInputs,
    ...otlpAuthInputs,
    ...otlpTlsInputs,
    kafkaSaslMechanismInput,
    kafkaPartitionTypeInput,
    kafkaPartitionTypeRandomInput,
    kafkaPartitionTypeHashInput,
    kafkaPartitionTypeRoundRobinInput,
    kafkaHeadersInput,
    kafkaClientIdInput,
    kafkaCompressionInput,
    kafkaCompressionLevelInput,
    kafkaCompressionCodecInput,
    kafkaBrokerTimeoutInput,
    kafkaBrokerReachabilityTimeoutInput,
    kafkaBrokerAckReliabilityInput,
    kafkaKeyInput,
    kafkaSslCertificateAuthoritiesInput,
    kafkaSslCertificateInput,
    kafkaSslKeyInput,
    kafkaSslKeySecretInput,
    kafkaTopicsInput,
    kafkaStaticTopicInput,
    kafkaDynamicTopicInput,
    writeToStreams,
  };

  const hasChanged = Object.values(inputs).some((input) => input.hasChanged);

  const validate = useCallback(() => {
    const nameInputValid = nameInput.validate();
    const elasticsearchUrlsValid = elasticsearchUrlInput.validate();
    const remoteElasticsearchUrlsValid = remoteElasticsearchUrlInput.validate();
    const kafkaHostsValid = kafkaHostsInput.validate();
    const kafkaUsernameValid = kafkaAuthUsernameInput.validate();
    const kafkaPasswordPlainValid = kafkaAuthPasswordInput.validate();
    const kafkaPasswordSecretValid = kafkaAuthPasswordSecretInput.validate();
    const kafkaOAuth2Valid = validateKafkaOAuth2Inputs(kafkaOAuth2Inputs);
    const kafkaKerberosValid =
      !isKafkaKerberosConfigured || validateKafkaKerberosInputs(kafkaKerberosInputs);
    const kafkaClientIDValid = kafkaClientIdInput.validate();
    const kafkaSslCertificateAuthoritiesValid = kafkaSslCertificateAuthoritiesInput.validate();
    const kafkaSslCertificateValid = kafkaSslCertificateInput.validate();
    const kafkaSslKeyPlainValid = kafkaSslKeyInput.validate();
    const kafkaSslKeySecretValid = kafkaSslKeySecretInput.validate();
    const kafkaHeadersValid = kafkaHeadersInput.validate();
    const logstashHostsValid = logstashHostsInput.validate();
    const additionalYamlConfigValid = additionalYamlConfigInput.validate();
    const otelExporterConfigValid = otelExporterConfigInput.validate();
    const caTrustedFingerprintValid = caTrustedFingerprintInput.validate();
    const serviceTokenValid = serviceTokenInput.validate();
    const serviceTokenSecretValid = serviceTokenSecretInput.validate();
    const kibanaAPIKeyValid = kibanaAPIKeyInput.validate();
    const kibanaURLInputValid = kibanaURLInput.validate();
    const sslCertificateAuthoritiesValid = sslCertificateAuthoritiesInput.validate();
    const sslCertificateValid = sslCertificateInput.validate();
    const sslKeyValid = sslKeyInput.validate();
    const sslKeySecretValid = sslKeySecretInput.validate();
    const diskQueuePathValid = diskQueuePathInput.validate();
    const partitioningRandomGroupEventsValid = kafkaPartitionTypeRandomInput.validate();
    const partitioningRoundRobinGroupEventsValid = kafkaPartitionTypeRoundRobinInput.validate();
    const kafkaStaticTopicInputValid = kafkaStaticTopicInput.validate();
    const kafkaStaticDynamicTopicInputValid = kafkaDynamicTopicInput.validate();

    const kafkaSslKeyValid = kafkaSslKeyInput.value
      ? kafkaSslKeyPlainValid
      : kafkaSslKeySecretValid;

    const kafkaPasswordValid = kafkaAuthPasswordInput.value
      ? kafkaPasswordPlainValid
      : kafkaPasswordSecretValid;

    if (isOtlp) {
      return [
        nameInputValid,
        // an exporter that can not be edited is not sent, so its settings are not checked
        (output && isOtlpExporterDisabled) || validateOtlpInputs(otlpInputs),
        // the TLS inputs are not validated when they are read-only
        validateOtlpTlsInputs(otlpTlsInputs),
        // an authentication that is kept for the managed OTLP endpoint has to be removed explicitly
        isOtlpAuthEnabled
          ? validateOtlpAuthInputs(otlpAuthInputs, {
              protocol: otlpInputs.otlpProtocolInput.value,
              endpoints: getOtlpAzureEndpoints(otlpInputs),
              insecureSkipVerify: otlpTlsInputs.otlpTlsInsecureSkipVerifyInput.value,
            })
          : !isOtlpAuthSelected(otlpAuthInputs),
      ].every(Boolean);
    }
    if (isLogstash) {
      // validate logstash
      return (
        logstashHostsValid &&
        additionalYamlConfigValid &&
        nameInputValid &&
        sslCertificateAuthoritiesValid &&
        sslCertificateValid &&
        (sslKeyValid || sslKeySecretValid)
      );
    }
    if (isKafka) {
      // validate kafka
      return (
        nameInputValid &&
        kafkaHostsValid &&
        kafkaSslCertificateAuthoritiesValid &&
        kafkaSslCertificateValid &&
        kafkaSslKeyValid &&
        kafkaUsernameValid &&
        kafkaPasswordValid &&
        kafkaOAuth2Valid &&
        kafkaKerberosValid &&
        kafkaHeadersValid &&
        additionalYamlConfigValid &&
        kafkaClientIDValid &&
        partitioningRandomGroupEventsValid &&
        partitioningRoundRobinGroupEventsValid &&
        kafkaStaticTopicInputValid &&
        kafkaStaticDynamicTopicInputValid
      );
    }
    if (isRemoteElasticsearch) {
      return (
        remoteElasticsearchUrlsValid &&
        additionalYamlConfigValid &&
        otelExporterConfigValid &&
        nameInputValid &&
        sslCertificateAuthoritiesValid &&
        sslCertificateValid &&
        sslKeyValid &&
        ((serviceTokenInput.value && serviceTokenValid) ||
          (serviceTokenSecretInput.value && serviceTokenSecretValid)) &&
        ((!syncIntegrationsInput.value && kibanaURLInputValid) ||
          (syncIntegrationsInput.value &&
            kibanaAPIKeyInput.value &&
            kibanaAPIKeyValid &&
            kibanaURLInputValid))
      );
    } else {
      // validate ES
      return (
        elasticsearchUrlsValid &&
        additionalYamlConfigValid &&
        otelExporterConfigValid &&
        nameInputValid &&
        caTrustedFingerprintValid &&
        diskQueuePathValid &&
        sslCertificateAuthoritiesValid &&
        sslCertificateValid &&
        sslKeyValid
      );
    }
  }, [
    nameInput,
    elasticsearchUrlInput,
    remoteElasticsearchUrlInput,
    kafkaHostsInput,
    kafkaOAuth2Inputs,
    kafkaKerberosInputs,
    isKafkaKerberosConfigured,
    kafkaAuthUsernameInput,
    kafkaAuthPasswordInput,
    kafkaAuthPasswordSecretInput,
    kafkaClientIdInput,
    kafkaSslCertificateAuthoritiesInput,
    kafkaSslCertificateInput,
    kafkaSslKeyInput,
    kafkaSslKeySecretInput,
    kafkaHeadersInput,
    logstashHostsInput,
    additionalYamlConfigInput,
    otelExporterConfigInput,
    caTrustedFingerprintInput,
    serviceTokenInput,
    serviceTokenSecretInput,
    kibanaAPIKeyInput,
    syncIntegrationsInput,
    kibanaURLInput,
    sslCertificateAuthoritiesInput,
    sslCertificateInput,
    sslKeyInput,
    sslKeySecretInput,
    diskQueuePathInput,
    kafkaPartitionTypeRandomInput,
    kafkaPartitionTypeRoundRobinInput,
    kafkaStaticTopicInput,
    kafkaDynamicTopicInput,
    otlpInputs,
    otlpAuthInputs,
    otlpTlsInputs,
    isOtlpAuthEnabled,
    isOtlpExporterDisabled,
    output,
    isLogstash,
    isKafka,
    isRemoteElasticsearch,
    isOtlp,
  ]);

  const submit = useCallback(async () => {
    try {
      if (!validate()) {
        return;
      }
      setIsloading(true);

      let shipperParams = {};

      if (!isShipperDisabled) {
        shipperParams = {
          shipper: {
            mem_queue_events: memQueueEvents.value ? Number(memQueueEvents.value) : null,
            queue_flush_timeout: queueFlushTimeout.value ? Number(queueFlushTimeout.value) : null,
            max_batch_bytes: maxBatchBytes.value ? Number(maxBatchBytes.value) : null,
          },
        };
      }

      if (!isShipperDisabled && showExperimentalShipperOptions) {
        shipperParams = {
          ...shipperParams,
          shipper: {
            disk_queue_enabled: diskQueueEnabledInput.value,
            disk_queue_path:
              diskQueueEnabledInput.value && diskQueuePathInput.value
                ? diskQueuePathInput.value
                : '',
            disk_queue_max_size:
              diskQueueEnabledInput.value && diskQueueMaxSizeInput.value
                ? diskQueueMaxSizeInput.value
                : null,
            disk_queue_encryption_enabled:
              diskQueueEnabledInput.value && diskQueueEncryptionEnabled.value,
            disk_queue_compression_enabled: diskQueueCompressionEnabled.value,
            compression_level: diskQueueCompressionEnabled.value
              ? Number(compressionLevelInput.value)
              : null,
            loadbalance: loadBalanceEnabledInput.value,
          },
        };
      }

      const proxyIdValue = proxyIdInput.value !== '' ? proxyIdInput.value : null;

      const otelExporterParams: OtelExporterOutput = {
        otel_exporter_config_yaml: otelExporterConfigInput.value || null,
        // Send the toggle value only when the user changed it; otherwise keep the stored value
        // (or null when unset) so saving other fields does not turn "unset" into `false`
        otel_disable_beatsauth: otelDisableBeatsauthInput.hasChanged
          ? otelDisableBeatsauthInput.value
          : (otelOutput?.otel_disable_beatsauth ?? null),
      };

      // the client SSL key of the Elasticsearch, remote Elasticsearch and Logstash outputs
      const sslKeySecret = getSecretToSend(
        sslKeyInput.value,
        sslKeySecretInput.value,
        (output as NewElasticsearchOutput | undefined)?.secrets?.ssl?.key
      );

      const payload: NewOutput = (() => {
        const parseIntegerIfStringDefined = (value: string | undefined): number | undefined => {
          if (value !== undefined) {
            const parsedInt = parseInt(value, 10);
            if (!isNaN(parsedInt)) {
              return parsedInt;
            }
          }
          return undefined;
        };

        switch (typeInput.value) {
          case outputType.Otlp:
            const storedOtlpOutput = output && isOtlpOutput(output) ? output : undefined;
            const storedOtlpTls = storedOtlpOutput?.otlp_exporter?.tls;
            const storedOtlpTlsSecrets = storedOtlpOutput?.secrets?.otlp_exporter?.tls;
            const { secrets: otlpAuthSecrets, ...otlpAuthPayload } =
              output && isOtlpAuthDisabled
                ? {}
                : buildOtlpAuth(otlpAuthInputs, { hasStoredAuth: !!storedOtlpOutput?.auth });
            // a preconfigured output that does not allow editing the exporter and its secrets must
            // not send the TLS secrets, or the server rejects the update
            const otlpTlsSecrets =
              output && isOtlpTlsKeyPemDisabled
                ? undefined
                : buildOtlpTlsSecrets(otlpTlsInputs, {
                    hasStoredKeyPem: !!storedOtlpTlsSecrets?.key_pem,
                  });
            // an OTLP output can be the default neither for data nor for monitoring
            return {
              name: nameInput.value,
              type: outputType.Otlp,
              is_default: false,
              is_default_monitoring: false,
              // an update without the exporter keeps it as it is: a preconfigured output that
              // does not allow editing it must not send it, or the server rejects the update
              ...(output && isOtlpExporterDisabled
                ? {}
                : {
                    otlp_exporter: buildOtlpExporterConfig(
                      otlpInputs,
                      buildOtlpTls(otlpTlsInputs, {
                        storedTls: storedOtlpTls,
                        hasStoredKeyPem: !!storedOtlpTlsSecrets?.key_pem,
                        // a removed secret can be kept as a `null` reference
                        hasStoredTpmSecrets: !!(
                          storedOtlpTlsSecrets?.tpm?.owner_auth || storedOtlpTlsSecrets?.tpm?.auth
                        ),
                      })
                    ),
                  }),
              ...otlpAuthPayload,
              // the authentication and the TLS secrets are separate keys of the same `secrets`
              ...(otlpAuthSecrets || otlpTlsSecrets
                ? { secrets: { ...otlpAuthSecrets, ...otlpTlsSecrets } }
                : {}),
            } as NewOtlpOutput;
          case outputType.Kafka:
            const definedCA = kafkaSslCertificateAuthoritiesInput.value.filter(
              (val) => val !== ''
            ).length;

            const maybeSecrets = extractKafkaOutputSecrets(
              {
                kafkaSslKeyInput,
                kafkaSslKeySecretInput,
                kafkaAuthPasswordInput,
                kafkaAuthPasswordSecretInput,
              },
              {
                ...(isKafkaOAuth2Selected && {
                  oauth2: extractKafkaOAuth2Secrets(kafkaOAuth2Inputs),
                }),
                ...(isKafkaKerberosConfigured && {
                  kerberos: extractKafkaKerberosSecrets(kafkaKerberosInputs),
                }),
              },
              kafkaOutput?.secrets
            );

            return {
              name: nameInput.value,
              type: outputType.Kafka,
              hosts: kafkaHostsInput.value,
              is_default: defaultOutputInput.value,
              is_default_monitoring: defaultMonitoringOutputInput.value,
              config_yaml: additionalYamlConfigInput.value,
              ...(kafkaConnectionTypeInput.value !== kafkaConnectionType.Plaintext ||
              kafkaAuthMethodInput.value !== kafkaAuthType.None
                ? {
                    ssl: {
                      ...(definedCA
                        ? {
                            certificate_authorities:
                              kafkaSslCertificateAuthoritiesInput.value.filter((val) => val !== ''),
                          }
                        : {}),
                      ...(kafkaAuthMethodInput.value === kafkaAuthType.Ssl
                        ? {
                            certificate: kafkaSslCertificateInput.value,
                            key: kafkaSslKeyInput.value,
                          }
                        : {}),
                      verification_mode: kafkaVerificationModeInput.value,
                    },
                  }
                : {}),
              client_id: kafkaClientIdInput.value || undefined,
              version: kafkaVersionInput.value,
              ...(kafkaKeyInput.value ? { key: kafkaKeyInput.value } : {}),
              compression: kafkaCompressionInput.value
                ? kafkaCompressionCodecInput.value
                : kafkaCompressionType.None,
              ...(kafkaCompressionInput.value &&
              kafkaCompressionCodecInput.value === kafkaCompressionType.Gzip
                ? {
                    compression_level: parseIntegerIfStringDefined(
                      kafkaCompressionLevelInput.value
                    ),
                  }
                : {}),

              auth_type: kafkaAuthMethodInput.value,
              ...(kafkaAuthMethodInput.value === kafkaAuthType.None
                ? { connection_type: kafkaConnectionTypeInput.value }
                : {}),
              ...(kafkaAuthMethodInput.value === kafkaAuthType.Userpass &&
              kafkaAuthUsernameInput.value
                ? { username: kafkaAuthUsernameInput.value }
                : {}),
              ...(kafkaAuthMethodInput.value === kafkaAuthType.Userpass &&
              kafkaAuthPasswordInput.value
                ? { password: kafkaAuthPasswordInput.value }
                : {}),
              ...(kafkaAuthMethodInput.value === kafkaAuthType.Userpass &&
              kafkaSaslMechanismInput.value
                ? { sasl: { mechanism: kafkaSaslMechanismInput.value } }
                : {}),
              ...(isKafkaOAuth2Selected
                ? {
                    oauth2: buildKafkaOAuth2Config(kafkaOutput?.oauth2, kafkaOAuth2Inputs),
                  }
                : {}),
              ...(isKafkaKerberosConfigured
                ? {
                    kerberos: buildKafkaKerberosConfig(kafkaOutput?.kerberos, kafkaKerberosInputs),
                  }
                : {}),

              partition: kafkaPartitionTypeInput.value,
              ...(kafkaPartitionTypeInput.value === kafkaPartitionType.Random &&
              kafkaPartitionTypeRandomInput.value
                ? {
                    random: {
                      group_events: parseIntegerIfStringDefined(
                        kafkaPartitionTypeRandomInput.value
                      ),
                    },
                  }
                : {}),
              ...(kafkaPartitionTypeInput.value === kafkaPartitionType.RoundRobin &&
              kafkaPartitionTypeRoundRobinInput.value
                ? {
                    round_robin: {
                      group_events: parseIntegerIfStringDefined(
                        kafkaPartitionTypeRoundRobinInput.value
                      ),
                    },
                  }
                : {}),
              ...(kafkaPartitionTypeInput.value === kafkaPartitionType.Hash &&
              kafkaPartitionTypeHashInput.value
                ? {
                    hash: {
                      hash: kafkaPartitionTypeHashInput.value,
                    },
                  }
                : {}),
              ...(kafkaTopicsInput.value === kafkaTopicsType.Static && kafkaStaticTopicInput.value
                ? {
                    topic: kafkaStaticTopicInput.value,
                  }
                : kafkaTopicsInput.value === kafkaTopicsType.Dynamic && kafkaDynamicTopicInput.value
                  ? {
                      topic: kafkaDynamicTopicInput.value,
                    }
                  : {}),
              headers: kafkaHeadersInput.value,
              // not supported with OAuth2, the form does not show it then
              ...(isKafkaOAuth2Selected
                ? {}
                : { timeout: parseIntegerIfStringDefined(kafkaBrokerTimeoutInput.value) }),
              broker_timeout: parseIntegerIfStringDefined(
                kafkaBrokerReachabilityTimeoutInput.value
              ),
              required_acks: parseIntegerIfStringDefined(kafkaBrokerAckReliabilityInput.value),
              ...shipperParams,
              ...(maybeSecrets ? { secrets: maybeSecrets } : {}),
            } as KafkaOutput;
          case outputType.Logstash:
            return {
              name: nameInput.value,
              type: outputType.Logstash,
              hosts: logstashHostsInput.value,
              is_default: defaultOutputInput.value,
              is_default_monitoring: defaultMonitoringOutputInput.value,
              config_yaml: additionalYamlConfigInput.value,
              ssl: logstashEnableSSLInput.value
                ? {
                    certificate: sslCertificateInput.value,
                    key: sslKeyInput.value || undefined,
                    certificate_authorities: sslCertificateAuthoritiesInput.value.filter(
                      (val) => val !== ''
                    ),
                  }
                : null,
              // with SSL disabled, `ssl: null` removes the stored key along with the SSL settings
              ...(logstashEnableSSLInput.value &&
                sslKeySecret !== undefined && {
                  secrets: { ssl: { key: sslKeySecret } },
                }),
              proxy_id: proxyIdValue,
              ...shipperParams,
            } as NewLogstashOutput;
          case outputType.RemoteElasticsearch:
            const serviceTokenSecret = getSecretToSend(
              serviceTokenInput.value,
              serviceTokenSecretInput.value,
              (output as NewRemoteElasticsearchOutput | undefined)?.secrets?.service_token
            );
            const secrets = {
              ...(serviceTokenSecret !== undefined && { service_token: serviceTokenSecret }),
              ...(sslKeySecret !== undefined && { ssl: { key: sslKeySecret } }),
            };
            return {
              name: nameInput.value,
              type: outputType.RemoteElasticsearch,
              hosts: remoteElasticsearchUrlInput.value,
              is_default: defaultOutputInput.value,
              is_default_monitoring: defaultMonitoringOutputInput.value,
              preset: presetInput.value,
              config_yaml: additionalYamlConfigInput.value,
              ...otelExporterParams,
              service_token: serviceTokenInput.value || undefined,
              kibana_api_key: kibanaAPIKeyInput.value || undefined,
              ...(Object.keys(secrets).length ? { secrets } : {}),
              sync_integrations: syncIntegrationsInput.value,
              kibana_url: kibanaURLInput.value || null,
              sync_uninstalled_integrations: syncUninstalledIntegrationsInput.value,
              proxy_id: proxyIdValue,
              write_to_logs_streams: writeToStreams.value,
              ...shipperParams,
              ssl: {
                certificate: sslCertificateInput.value,
                key: sslKeyInput.value || undefined,
                certificate_authorities: sslCertificateAuthoritiesInput.value.filter(
                  (val) => val !== ''
                ),
              },
            } as NewRemoteElasticsearchOutput;
          case outputType.Elasticsearch:
          default:
            return {
              name: nameInput.value,
              type: outputType.Elasticsearch,
              hosts: elasticsearchUrlInput.value,
              is_default: defaultOutputInput.value,
              is_default_monitoring: defaultMonitoringOutputInput.value,
              preset: presetInput.value,
              config_yaml: additionalYamlConfigInput.value,
              ...otelExporterParams,
              ca_trusted_fingerprint: caTrustedFingerprintInput.value,
              proxy_id: proxyIdValue,
              write_to_logs_streams: writeToStreams.value,
              ...shipperParams,
              ssl: {
                certificate: sslCertificateInput.value,
                key: sslKeyInput.value || undefined,
                certificate_authorities: sslCertificateAuthoritiesInput.value.filter(
                  (val) => val !== ''
                ),
              },
              ...(sslKeySecret !== undefined && {
                secrets: { ssl: { key: sslKeySecret } },
              }),
            } as NewElasticsearchOutput;
        }
      })();

      if (output) {
        // Update
        if (!(await confirmUpdate(output, confirm))) {
          setIsloading(false);
          return;
        }
        const res = await sendPutOutput(output.id, payload);
        if (res.error) {
          throw res.error;
        }
      } else {
        // Create
        const res = await sendPostOutput(payload);
        if (res.error) {
          throw res.error;
        }
      }

      onSucess();
      setIsloading(false);
    } catch (err) {
      setIsloading(false);
      notifications.toasts.addError(err, {
        title: i18n.translate('xpack.fleet.settings.outputForm.errorToastTitle', {
          defaultMessage: 'Error while saving output',
        }),
      });
    }
  }, [
    validate,
    isShipperDisabled,
    showExperimentalShipperOptions,
    proxyIdInput.value,
    output,
    onSucess,
    memQueueEvents.value,
    queueFlushTimeout.value,
    maxBatchBytes.value,
    diskQueueEnabledInput.value,
    diskQueuePathInput.value,
    diskQueueMaxSizeInput.value,
    diskQueueEncryptionEnabled.value,
    diskQueueCompressionEnabled.value,
    compressionLevelInput.value,
    loadBalanceEnabledInput.value,
    typeInput.value,
    kafkaSslCertificateAuthoritiesInput.value,
    kafkaSslKeyInput,
    kafkaSslKeySecretInput,
    kafkaAuthPasswordInput,
    kafkaAuthPasswordSecretInput,
    kafkaOAuth2Inputs,
    isKafkaOAuth2Selected,
    kafkaKerberosInputs,
    isKafkaKerberosConfigured,
    kafkaOutput,
    otlpInputs,
    isOtlpExporterDisabled,
    otlpAuthInputs,
    isOtlpAuthDisabled,
    otlpTlsInputs,
    isOtlpTlsKeyPemDisabled,
    nameInput.value,
    kafkaHostsInput.value,
    defaultOutputInput.value,
    defaultMonitoringOutputInput.value,
    additionalYamlConfigInput.value,
    kafkaConnectionTypeInput.value,
    kafkaAuthMethodInput.value,
    kafkaSslCertificateInput.value,
    kafkaVerificationModeInput.value,
    kafkaClientIdInput.value,
    kafkaVersionInput.value,
    kafkaKeyInput.value,
    kafkaCompressionInput.value,
    kafkaCompressionCodecInput.value,
    kafkaCompressionLevelInput.value,
    kafkaAuthUsernameInput.value,
    kafkaSaslMechanismInput.value,
    kafkaPartitionTypeInput.value,
    kafkaPartitionTypeRandomInput.value,
    kafkaPartitionTypeRoundRobinInput.value,
    kafkaPartitionTypeHashInput.value,
    kafkaTopicsInput.value,
    kafkaStaticTopicInput.value,
    kafkaDynamicTopicInput.value,
    kafkaHeadersInput.value,
    kafkaBrokerTimeoutInput.value,
    kafkaBrokerReachabilityTimeoutInput.value,
    kafkaBrokerAckReliabilityInput.value,
    logstashHostsInput.value,
    logstashEnableSSLInput.value,
    sslCertificateInput.value,
    sslKeyInput.value,
    sslCertificateAuthoritiesInput.value,
    sslKeySecretInput.value,
    serviceTokenInput.value,
    serviceTokenSecretInput.value,
    elasticsearchUrlInput.value,
    remoteElasticsearchUrlInput.value,
    presetInput.value,
    kibanaAPIKeyInput.value,
    syncIntegrationsInput.value,
    kibanaURLInput.value,
    syncUninstalledIntegrationsInput.value,
    writeToStreams.value,
    otelExporterConfigInput.value,
    otelDisableBeatsauthInput.value,
    otelDisableBeatsauthInput.hasChanged,
    otelOutput?.otel_disable_beatsauth,
    caTrustedFingerprintInput.value,
    confirm,
    notifications.toasts,
  ]);

  const isHostsMissing = isOtlp
    ? !otlpInputs.otlpEndpointInput.value.trim()
    : isKafka
      ? !kafkaHostsInput.value.some((v) => v.trim())
      : isLogstash
        ? !logstashHostsInput.value.some((v) => v.trim())
        : isRemoteElasticsearch
          ? !remoteElasticsearchUrlInput.value.some((v) => v.trim())
          : !elasticsearchUrlInput.value.some((v) => v.trim());

  return {
    inputs,
    submit,
    isLoading,
    hasEncryptedSavedObjectConfigured,
    isShipperEnabled: !isShipperDisabled,
    isDisabled:
      isLoading ||
      (output && !hasChanged) ||
      !nameInput.value ||
      isHostsMissing ||
      (isOtlp &&
        ([...Object.values(otlpInputs), ...Object.values(otlpTlsInputs)].some(
          (input) => (input.formRowProps as { isInvalid?: boolean }).isInvalid
        ) ||
          hasOtlpTlsPairedErrors(otlpTlsInputs))) ||
      (isLogstash && !hasEncryptedSavedObjectConfigured) ||
      (!isKafka &&
        (sslCertificateAuthoritiesInput.props.isInvalid ||
          sslCertificateInput.props.isInvalid ||
          (sslKeySecretInput.value
            ? sslKeySecretInput.props.isInvalid
            : sslKeyInput.props.isInvalid))) ||
      (isKafka &&
        (kafkaSslCertificateAuthoritiesInput.props.isInvalid ||
          kafkaSslCertificateInput.props.isInvalid ||
          (kafkaSslKeySecretInput.value
            ? kafkaSslKeySecretInput.props.isInvalid
            : kafkaSslKeyInput.props.isInvalid))),
  };
}
