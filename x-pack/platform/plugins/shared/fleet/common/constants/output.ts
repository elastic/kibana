/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { NewOutput, OutputType, ValueOf } from '../types';

export const OUTPUT_SAVED_OBJECT_TYPE = 'ingest-outputs';

export const MAX_HOSTS = 100;

export const outputType = {
  Elasticsearch: 'elasticsearch',
  Logstash: 'logstash',
  Kafka: 'kafka',
  RemoteElasticsearch: 'remote_elasticsearch',
  Otlp: 'otlp',
} as const;

export const DEFAULT_OUTPUT_ID = 'fleet-default-output';

export const DEFAULT_OUTPUT: NewOutput = {
  name: 'default',
  is_default: true,
  is_default_monitoring: true,
  type: outputType.Elasticsearch,
  hosts: [''],
};

export const SERVERLESS_DEFAULT_OUTPUT_ID = 'es-default-output';

// Output IDs used for agentless policies:
//  - For ECH, this is an output created by Fleet, see `ensureDefaultOutputs()` in
//    `x-pack/plugins/fleet/server/services/output.ts`
//  - For Serverless, this is the `es-internal-output` output that is created from
//    preconfiguration via project controller with internal cluster URLs
//  - Both are uneditable by users due to having `is_preconfigured: true` set
export const ECH_AGENTLESS_OUTPUT_ID = 'es-agentless-output';
export const SERVERLESS_AGENTLESS_OUTPUT_ID = 'es-default-output-internal';

// Output IDs for the agentless managed outputs that point to the managed bulk endpoint
export const ECH_AGENTLESS_MANAGED_BULK_OUTPUT_ID = 'es-managed-bulk-agentless-output';
export const SERVERLESS_AGENTLESS_MANAGED_BULK_OUTPUT_ID =
  'es-managed-bulk-agentless-output-internal';

export const AGENTLESS_MANAGED_BULK_OUTPUT_IDS: ReadonlySet<string> = new Set([
  ECH_AGENTLESS_MANAGED_BULK_OUTPUT_ID,
  SERVERLESS_AGENTLESS_MANAGED_BULK_OUTPUT_ID,
]);

// Output ID for the private endpoint (PrivateLink) in serverless.
// Injected by project-controller/kibana-controller when PrivateLink is enabled.
export const SERVERLESS_PRIVATE_OUTPUT_ID = 'es-private-output';

export const LICENCE_FOR_PER_POLICY_OUTPUT = 'platinum';
export const LICENCE_FOR_OUTPUT_PER_INTEGRATION = 'enterprise';

/**
 * Kafka constants
 */

export const kafkaCompressionType = {
  None: 'none',
  Snappy: 'snappy',
  Lz4: 'lz4',
  Gzip: 'gzip',
} as const;

export const kafkaAuthType = {
  Userpass: 'user_pass',
  Ssl: 'ssl',
  Kerberos: 'kerberos',
  OAuth2: 'oauth2',
  None: 'none',
} as const;

export const kafkaConnectionType = {
  Plaintext: 'plaintext',
  Encryption: 'encryption',
} as const;

export const kafkaSaslMechanism = {
  Plain: 'PLAIN',
  ScramSha256: 'SCRAM-SHA-256',
  ScramSha512: 'SCRAM-SHA-512',
} as const;

// SASL mechanism sent to the agent for the OAuth2 authentication method. It is not part of
// `kafkaSaslMechanism` because users never select it: it comes with `auth_type: oauth2`.
export const KAFKA_OAUTHBEARER_SASL_MECHANISM = 'OAUTHBEARER';

export const kafkaOAuth2GrantType = {
  ClientCredentials: 'client_credentials',
  JwtBearer: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
} as const;

export const kafkaOAuth2SignatureAlgorithm = {
  Rs256: 'RS256',
  Rs384: 'RS384',
  Rs512: 'RS512',
} as const;

// Elastic Agent supports OAUTHBEARER for the Kafka output from this version.
export const KAFKA_OAUTH2_MINIMUM_FLEET_SERVER_VERSION = '9.6.0';

// How the agent authenticates to the Kerberos server: with a keytab file or with a password.
export const kafkaKerberosAuthType = {
  Keytab: 'keytab',
  Password: 'password',
} as const;

// The longest Kerberos username (principal) accepted, by the API and by the form.
export const KAFKA_KERBEROS_USERNAME_MAX_LENGTH = 256;

export const kafkaPartitionType = {
  Random: 'random',
  RoundRobin: 'round_robin',
  Hash: 'hash',
} as const;

export const kafkaTopicsType = {
  Static: 'static',
  Dynamic: 'dynamic',
} as const;

export const kafkaTopicWhenType = {
  Equals: 'equals',
  Contains: 'contains',
  Regexp: 'regexp',
} as const;

export const kafkaAcknowledgeReliabilityLevel = {
  Commit: 1,
  Replica: -1,
  DoNotWait: 0,
} as const;

export const kafkaVerificationModes = {
  Full: 'full',
  None: 'none',
  Strict: 'strict',
  Certificate: 'certificate',
} as const;

export const otlpProtocol = {
  Grpc: 'grpc',
  HttpProtobuf: 'http/protobuf',
} as const;

export const otlpCompressionType = {
  Gzip: 'gzip',
  Snappy: 'snappy',
  Zstd: 'zstd',
  None: 'none',
} as const;

/** How an OTLP output authenticates with an endpoint that is not the managed OTLP endpoint. */
export const otlpAuthType = {
  // `Authorization: <scheme> <credential>`
  AuthHeader: 'auth_header',
  // `<name>: <credential>`
  CustomHeader: 'custom_header',
  // a Microsoft Entra ID token, that the collector requests with the identity of the host
  Azure: 'azure',
} as const;

/** How the collector gets the Microsoft Entra ID token of an OTLP output with Azure authentication. */
export const otlpAzureAuthMethod = {
  // the managed identity of the Azure resource the agent runs on, no secret is involved
  ManagedIdentity: 'managed_identity',
  // an application registration, authenticated with its client secret
  ServicePrincipal: 'service_principal',
} as const;

/** The OTel Collector extension that authenticates the exporter with a Microsoft Entra ID token. */
export const OTLP_AZURE_AUTH_EXTENSION = 'azure_auth';

/** The first Elastic Agent version whose collector includes the `azure_auth` extension. */
export const OTLP_AZURE_AUTH_MINIMUM_AGENT_VERSION = '9.3.0';

// Microsoft Entra ID ids are GUIDs, a tenant can also be given by one of its domain names
export const OTLP_AZURE_ID_MAX_LENGTH = 256;
export const OTLP_AZURE_SCOPE_MAX_LENGTH = 2048;

export const otlpAuthScheme = {
  ApiKey: 'api_key',
  BearerToken: 'bearer_token',
} as const;

/** The literal prefix of the `Authorization` header of each scheme. */
export const OTLP_AUTH_SCHEME_PREFIX: Readonly<Record<ValueOf<typeof otlpAuthScheme>, string>> = {
  [otlpAuthScheme.ApiKey]: 'ApiKey',
  [otlpAuthScheme.BearerToken]: 'Bearer',
};

export const OTLP_AUTHORIZATION_HEADER = 'Authorization';

// snappy and zstd are gRPC-only; HTTP/protobuf only supports gzip and none
export const OTLP_GRPC_ONLY_COMPRESSION_TYPES: ReadonlyArray<string> = [
  otlpCompressionType.Snappy,
  otlpCompressionType.Zstd,
];

// Fleet Server gained OTLP output support in this version. Placeholder until the
// supporting Fleet Server release is confirmed.
export const OTLP_MINIMUM_FLEET_SERVER_VERSION = '9.6.0';

export const kafkaSupportedVersions = [
  '0.8.2.0',
  '0.8.2.1',
  '0.8.2.2',
  '0.9.0.0',
  '0.9.0.1',
  '0.10.0.0',
  '0.10.0.1',
  '0.10.1.0',
  '0.10.1.1',
  '0.10.2.0',
  '0.10.2.1',
  '0.10.2.2',
  '0.11.0.0',
  '0.11.0.1',
  '0.11.0.2',
  '0.11.0.3',
  '1.0.0',
  '1.0.1',
  '1.0.2',
  '1.1.0',
  '1.1.1',
  '2.0.0',
  '2.0.1',
  '2.1.0',
  '2.1.1',
  '2.2.0',
  '2.2.1',
  '2.2.2',
  '2.3.0',
  '2.3.1',
  '2.4.0',
  '2.4.1',
  '2.5.0',
  '2.5.1',
  '2.6.0',
];

export const RESERVED_CONFIG_YML_KEYS = [
  'bulk_max_size',
  'compression_level',
  'connection_idle_timeout',
  'queue.mem.events',
  'queue.mem.flush.min_events',
  'queue.mem.flush.timeout',
  'worker',
];

export const kafkaTopicsOptions = [
  {
    id: kafkaTopicsType.Static,
    label: 'Static Topic',
    'data-test-subj': 'kafkaTopicStaticRadioButton',
  },
  {
    id: kafkaTopicsType.Dynamic,
    label: 'Dynamic Topic',
    'data-test-subj': 'kafkaTopicDynamicRadioButton',
  },
];

export const KAFKA_DYNAMIC_FIELDS = [
  'data_stream.type',
  'data_stream.dataset',
  'data_stream.namespace',
  '@timestamp',
  'event.dataset',
];

export const OUTPUT_TYPES_WITH_PRESET_SUPPORT: Array<ValueOf<OutputType>> = [
  outputType.Elasticsearch,
  outputType.RemoteElasticsearch,
];

// Beats-based output types available to standard (non-OTel) agent policies.
// otlp is intentionally excluded — it is only valid for OTel-only policies.
export const BEATS_OUTPUT_TYPES: Array<ValueOf<OutputType>> = [
  outputType.Elasticsearch,
  outputType.Logstash,
  outputType.Kafka,
  outputType.RemoteElasticsearch,
];

// Output types valid for agent policies that mix OTel and Beats inputs, and that carry the
// `otel_exporter_config_yaml` / `otel_disable_beatsauth` settings ("OpenTelemetry exporter" UI section).
// otlp is excluded: Beats inputs cannot ship to it, and it is configured through `otlp_exporter`.
// OTel-only policies can use otlp, see OUTPUT_TYPES_FOR_OTEL_ONLY_POLICIES.
export const OUTPUT_TYPES_WITH_OTEL_EXPORTER_SUPPORT: Array<ValueOf<OutputType>> = [
  outputType.Elasticsearch,
  outputType.RemoteElasticsearch,
];

export const OUTPUT_TYPES_FOR_OTEL_ONLY_POLICIES: Array<ValueOf<OutputType>> = [
  outputType.Elasticsearch,
  outputType.RemoteElasticsearch,
  outputType.Otlp,
];

export const OUTPUT_HEALTH_DATA_STREAM = 'logs-fleet_server.output_health-default';

/**
 * Recommended sending_queue settings for outputs pointed at the managed OTLP endpoint.
 * Source: https://www.elastic.co/docs/reference/opentelemetry/managed-inputs/managed-otlp-endpoint#otlp-client-configuration
 * Applied automatically at SO creation time when isManagedOtlpEndpoint() matches.
 */
export const MANAGED_OTLP_EXPORTER_DEFAULTS = {
  sending_queue: {
    enabled: true,
    sizer: 'bytes' as const,
    queue_size: 50_000_000,
    block_on_overflow: true,
    batch: {
      flush_timeout: '1s',
      min_size: 1_000_000,
      max_size: 4_000_000,
      sizer: 'bytes' as const,
    },
  },
};

export const LOGSTASH_API_KEY_CLUSTER_PERMISSIONS = ['monitor', 'manage_own_api_key'];

export const LOGSTASH_API_KEY_INDICES_PRIVILEGES = ['auto_configure', 'create_doc'];

export const LOGSTASH_API_KEY_INDICES = [
  'logs-*-*',
  'metrics-*-*',
  'traces-*-*',
  'synthetics-*-*',
  '.logs-endpoint.diagnostic.collection-*',
  '.logs-endpoint.action.responses-*',
  'profiling-*',
  '.profiling-*',
  'profiles-*',
];
