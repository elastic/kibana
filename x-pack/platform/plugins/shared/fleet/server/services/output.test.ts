/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { savedObjectsClientMock, elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { securityMock } from '@kbn/security-plugin/server/mocks';
import type { Logger } from '@kbn/logging';
import type { EncryptedSavedObjectsClient } from '@kbn/encrypted-saved-objects-plugin/server';

import {
  RESERVED_CONFIG_YML_KEYS,
  SERVERLESS_DEFAULT_OUTPUT_ID,
  SERVERLESS_PRIVATE_OUTPUT_ID,
} from '../../common/constants';
import type { OutputSOAttributes } from '../types';
import type { NewElasticsearchOutput, UpdateOutput } from '../../common/types';
import { OUTPUT_SAVED_OBJECT_TYPE, SO_SEARCH_LIMIT } from '../constants';

import { outputService, outputIdToUuid } from './output';
import { appContextService } from './app_context';
import { agentPolicyService } from './agent_policy';
import { packagePolicyService } from './package_policy';
import { auditLoggingService } from './audit_logging';
import {
  findAgentlessPolicies,
  checkOtlpOutputAllowed,
  checkKafkaKerberosAllowed,
  checkKafkaOAuth2Allowed,
} from './outputs/helpers';
import { outputSavedObjectToOutput, withRemovedOtlpHeaders } from './output';
import { OutputResponseSchema, UpdateOutputSchema } from '../types/models/output';
import {
  extractAndWriteOutputSecrets,
  extractAndUpdateOutputSecrets,
  isOutputSecretStorageEnabled,
} from './secrets';
import { getAgentCountForAgentPolicies } from './agent_policies/agent_policy_agent_count';
import { buildAgentStatusRuntimeField } from './agents/build_status_runtime_field';
import { getAllSpaceIds, isSpaceAwarenessEnabled } from './spaces/helpers';
import { FleetUnauthorizedError } from '../errors';

jest.mock('./app_context');
jest.mock('./agent_policy');
jest.mock('./spaces/helpers', () => ({
  ...jest.requireActual('./spaces/helpers'),
  isSpaceAwarenessEnabled: jest.fn(),
  getAllSpaceIds: jest.fn(),
}));
jest.mock('./package_policy');
jest.mock('./audit_logging');
jest.mock('./secrets');
jest.mock('./outputs/helpers');
jest.mock('./agent_policies/agent_policy_agent_count');
jest.mock('./agents/build_status_runtime_field');

const mockedGetAgentCountForAgentPolicies = getAgentCountForAgentPolicies as jest.MockedFunction<
  typeof getAgentCountForAgentPolicies
>;

const mockedBuildAgentStatusRuntimeField = buildAgentStatusRuntimeField as jest.MockedFunction<
  typeof buildAgentStatusRuntimeField
>;

const mockedFindAgentlessPolicies = findAgentlessPolicies as jest.MockedFunction<
  typeof findAgentlessPolicies
>;
const mockedCheckKafkaOAuth2Allowed = checkKafkaOAuth2Allowed as jest.MockedFunction<
  typeof checkKafkaOAuth2Allowed
>;
const mockedCheckKafkaKerberosAllowed = checkKafkaKerberosAllowed as jest.MockedFunction<
  typeof checkKafkaKerberosAllowed
>;
const mockedCheckOtlpOutputAllowed = checkOtlpOutputAllowed as jest.MockedFunction<
  typeof checkOtlpOutputAllowed
>;

const mockedExtractAndWriteOutputSecrets = extractAndWriteOutputSecrets as jest.MockedFunction<
  typeof extractAndWriteOutputSecrets
>;
const mockedExtractAndUpdateOutputSecrets = extractAndUpdateOutputSecrets as jest.MockedFunction<
  typeof extractAndUpdateOutputSecrets
>;
const mockedIsOutputSecretStorageEnabled = isOutputSecretStorageEnabled as jest.MockedFunction<
  typeof isOutputSecretStorageEnabled
>;

const mockedAuditLoggingService = auditLoggingService as jest.Mocked<typeof auditLoggingService>;
const mockedAppContextService = appContextService as jest.Mocked<typeof appContextService>;
mockedAppContextService.getSecuritySetup.mockImplementation(() => ({
  ...securityMock.createSetup(),
}));

const mockedLogger = {
  debug: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
} as unknown as Logger;
mockedAppContextService.getLogger.mockImplementation(() => {
  return mockedLogger;
});

mockedAppContextService.getExperimentalFeatures.mockReturnValue({} as any);

const mockedAgentPolicyService = agentPolicyService as jest.Mocked<typeof agentPolicyService>;
const mockedPackagePolicyService = packagePolicyService as jest.Mocked<typeof packagePolicyService>;

const CLOUD_ID =
  'dXMtZWFzdC0xLmF3cy5mb3VuZC5pbyRjZWM2ZjI2MWE3NGJmMjRjZTMzYmI4ODExYjg0Mjk0ZiRjNmMyY2E2ZDA0MjI0OWFmMGNjN2Q3YTllOTYyNTc0Mw==';

const CONFIG_WITH_ES_HOSTS = {
  enabled: true,
  agents: {
    enabled: true,
    elasticsearch: {
      hosts: ['http://host1.com'],
    },
  },
};

const CONFIG_WITHOUT_ES_HOSTS = {
  enabled: true,
  agents: {
    enabled: true,
    elasticsearch: {},
  },
};

function mockOutputSO(id: string, attributes: any = {}, updatedAt?: string) {
  return {
    id: outputIdToUuid(id),
    type: 'ingest-outputs',
    references: [],
    attributes: {
      name: 'Test',
      output_id: id,
      ...attributes,
    },
    updated_at: updatedAt,
  };
}

function getMockedSoClient(
  options: { defaultOutputId?: string; defaultOutputMonitoringId?: string } = {}
) {
  const soClient = savedObjectsClientMock.create();

  soClient.get.mockImplementation(async (type: string, id: string) => {
    switch (id) {
      case outputIdToUuid('output-test'): {
        return mockOutputSO('output-test');
      }
      case outputIdToUuid('existing-default-output'): {
        return mockOutputSO('existing-default-output');
      }
      case outputIdToUuid('existing-default-monitoring-output'): {
        return mockOutputSO('existing-default-monitoring-output', {
          is_default: true,
          type: 'elasticsearch',
        });
      }
      case outputIdToUuid('existing-default-and-default-monitoring-output'): {
        return mockOutputSO('existing-default-and-default-monitoring-output', {
          is_default: true,
          is_default_monitoring: true,
        });
      }
      case outputIdToUuid('existing-preconfigured-default-output'): {
        return mockOutputSO('existing-preconfigured-default-output', {
          is_default: true,
          is_preconfigured: true,
        });
      }

      case outputIdToUuid(
        'existing-preconfigured-default-output-allow-edit-write-to-logs-streams'
      ): {
        return mockOutputSO(
          'existing-preconfigured-default-output-allow-edit-write-to-logs-streams',
          {
            is_default: true,
            is_preconfigured: true,
            allow_edit: ['write_to_logs_streams'],
          }
        );
      }

      case outputIdToUuid('existing-preconfigured-default-output-allow-edit-name'): {
        return mockOutputSO('existing-preconfigured-default-output-allow-edit-name', {
          name: 'test',
          allow_edit: ['name'],
        });
      }

      case outputIdToUuid('existing-logstash-output'): {
        return mockOutputSO('existing-logstash-output', {
          type: 'logstash',
          is_default: false,
        });
      }

      case outputIdToUuid('existing-logstash-output-with-ssl'): {
        return mockOutputSO('existing-logstash-output-with-ssl', {
          type: 'logstash',
          is_default: false,
          ssl: {
            certificate: 'cert-value',
            certificate_authorities: ['/path/to/CAs'],
          },
          secrets: {
            ssl: {
              key: {
                id: 'wnES3pUBqsj3cVixODPG',
              },
            },
          },
        });
      }

      case outputIdToUuid('existing-preconfigured-logstash-output'): {
        return mockOutputSO('existing-preconfigured-logstash-output', {
          type: 'logstash',
          is_default: false,
          is_preconfigured: true,
        });
      }

      case outputIdToUuid('existing-kafka-output'): {
        return mockOutputSO('existing-kafka-output', {
          type: 'kafka',
          is_default: false,
        });
      }
      case outputIdToUuid('existing-kafka-kerberos-legacy-output'): {
        // set up before Kerberos had settings in the output: only the type, and the advanced YAML
        return mockOutputSO('existing-kafka-kerberos-legacy-output', {
          type: 'kafka',
          is_default: false,
          auth_type: 'kerberos',
          config_yaml: 'kerberos:\n  enabled: true\n  auth_type: keytab\n',
        });
      }
      case outputIdToUuid('existing-kafka-kerberos-password-output'): {
        return mockOutputSO('existing-kafka-kerberos-password-output', {
          type: 'kafka',
          is_default: false,
          auth_type: 'kerberos',
          kerberos: {
            auth_type: 'password',
            config_path: '/etc/krb5.conf',
            username: 'kafka',
            realm: 'EXAMPLE.COM',
          },
          secrets: { kerberos: { password: { id: 'saved-password-id' } } },
        });
      }
      case outputIdToUuid('existing-kafka-kerberos-keytab-output'): {
        return mockOutputSO('existing-kafka-kerberos-keytab-output', {
          type: 'kafka',
          is_default: false,
          auth_type: 'kerberos',
          kerberos: {
            auth_type: 'keytab',
            config_path: '/etc/krb5.conf',
            keytab: '/etc/kafka.keytab',
            username: 'kafka',
            realm: 'EXAMPLE.COM',
          },
        });
      }
      case outputIdToUuid('existing-kafka-oauth2-output'): {
        return mockOutputSO('existing-kafka-oauth2-output', {
          type: 'kafka',
          is_default: false,
          auth_type: 'oauth2',
          oauth2: { client_id: 'my-client', token_url: 'https://idp.example.com/oauth2/token' },
          secrets: { oauth2: { client_secret: { id: 'saved-secret-id' } } },
        });
      }
      case outputIdToUuid('existing-kafka-oauth2-tls-output'): {
        return mockOutputSO('existing-kafka-oauth2-tls-output', {
          type: 'kafka',
          is_default: false,
          auth_type: 'oauth2',
          oauth2: {
            client_id: 'my-client',
            token_url: 'https://idp.example.com/oauth2/token',
            scopes: ['read'],
            tls: { ca_file: '/ca.pem', insecure_skip_verify: true },
          },
          secrets: { oauth2: { client_secret: { id: 'saved-secret-id' } } },
        });
      }

      case outputIdToUuid('existing-es-output'): {
        return mockOutputSO('existing-es-output', {
          type: 'elasticsearch',
          is_default: false,
          write_to_logs_streams: false,
        });
      }

      case outputIdToUuid('existing-remote-es-output'): {
        return mockOutputSO('existing-remote-es-output', {
          type: 'remote_elasticsearch',
          is_default: false,
          service_token: 'plain',
        });
      }

      // outputs that keep a credential as a secret, to check that an update that does not touch it
      // keeps it (see `withSavedSecrets`)
      case outputIdToUuid('existing-kafka-output-with-password-secret'): {
        return mockOutputSO('existing-kafka-output-with-password-secret', {
          type: 'kafka',
          is_default: false,
          auth_type: 'user_pass',
          username: 'kafka',
          secrets: { password: { id: 'kafka-password-secret-id' } },
        });
      }

      case outputIdToUuid('existing-remote-es-output-with-secret'): {
        return mockOutputSO('existing-remote-es-output-with-secret', {
          type: 'remote_elasticsearch',
          is_default: false,
          secrets: { service_token: { id: 'service-token-secret-id' } },
        });
      }

      case outputIdToUuid('existing-otlp-output-with-headers'): {
        return mockOutputSO('existing-otlp-output-with-headers', {
          type: 'otlp',
          is_default: false,
          otlp_exporter: {
            endpoint: 'https://otel.example.com:4317',
            protocol: 'grpc',
            headers: { Authorization: 'Basic abc' },
          },
        });
      }

      case outputIdToUuid('existing-otlp-output-with-auth'): {
        return mockOutputSO('existing-otlp-output-with-auth', {
          type: 'otlp',
          is_default: false,
          otlp_exporter: {
            endpoint: 'https://otel.example.com:4317',
            protocol: 'grpc',
          },
          auth: { type: 'auth_header', scheme: 'api_key' },
          secrets: { auth: { credential: { id: 'credential-secret-id' } } },
        });
      }

      case outputIdToUuid('existing-otlp-output-with-insecure-tls'): {
        return mockOutputSO('existing-otlp-output-with-insecure-tls', {
          type: 'otlp',
          is_default: false,
          otlp_exporter: {
            endpoint: 'https://otel.example.com:4318',
            protocol: 'http/protobuf',
            tls: { insecure_skip_verify: true },
          },
        });
      }

      case outputIdToUuid('existing-otlp-output-with-azure-auth'): {
        return mockOutputSO('existing-otlp-output-with-azure-auth', {
          type: 'otlp',
          is_default: false,
          otlp_exporter: {
            endpoint: 'https://otel.example.com:4318',
            protocol: 'http/protobuf',
          },
          auth: {
            type: 'azure',
            azure_auth_method: 'service_principal',
            tenant_id: 'tenant',
            client_id: 'client',
          },
          secrets: { auth: { azure_client_secret: { id: 'client-secret-id' } } },
        });
      }

      case outputIdToUuid('existing-otlp-output-with-secret'): {
        return mockOutputSO('existing-otlp-output-with-secret', {
          type: 'otlp',
          is_default: false,
          otlp_exporter: {
            endpoint: 'https://otel.example.com:4317',
            protocol: 'grpc',
          },
          secrets: { otlp_exporter: { tls: { key_pem: { id: 'key-pem-secret-id' } } } },
        });
      }

      case outputIdToUuid('existing-otlp-output'): {
        return mockOutputSO('existing-otlp-output', {
          type: 'otlp',
          is_default: false,
          otlp_exporter: {
            endpoint: 'https://otel.example.com:4317',
            protocol: 'grpc',
            compression: 'gzip',
            timeout: '30s',
          },
        });
      }

      case outputIdToUuid('existing-preconfigured-otlp-output'): {
        return mockOutputSO('existing-preconfigured-otlp-output', {
          type: 'otlp',
          is_default: false,
          is_preconfigured: true,
          allow_edit: ['otlp_exporter'],
          otlp_exporter: {
            endpoint: 'https://otel.example.com:4317',
            protocol: 'grpc',
          },
        });
      }

      default:
        return mockOutputSO(id, {
          type: 'remote_elasticsearch',
        });
    }
  });
  soClient.update.mockImplementation(async (type, id, data) => {
    return {
      id,
      type,
      attributes: {},
      references: [],
    };
  });
  soClient.create.mockImplementation(async (type, data, createOptions) => {
    return {
      id: createOptions?.id || 'generated-id',
      type,
      attributes: {},
      references: [],
    };
  });
  soClient.find.mockImplementation(async (findOptions) => {
    if (
      options?.defaultOutputMonitoringId &&
      findOptions.searchFields &&
      findOptions.searchFields.includes('is_default_monitoring') &&
      findOptions.search === 'true'
    ) {
      return {
        page: 1,
        per_page: 10,
        saved_objects: [
          {
            score: 0,
            ...(await soClient.get(
              'ingest-outputs',
              outputIdToUuid(options.defaultOutputMonitoringId)
            )),
          },
        ],
        total: 1,
      };
    }

    if (
      options?.defaultOutputId &&
      findOptions.searchFields &&
      findOptions.searchFields.includes('is_default') &&
      findOptions.search === 'true'
    ) {
      return {
        page: 1,
        per_page: 10,
        saved_objects: [
          {
            score: 0,
            ...(await soClient.get('ingest-outputs', outputIdToUuid(options.defaultOutputId))),
          },
        ],
        total: 1,
      };
    }

    return {
      page: 1,
      per_page: 10,
      saved_objects: [],
      total: 0,
    };
  });

  mockedAppContextService.getInternalUserSOClient.mockReturnValue(soClient);
  mockedAppContextService.getInternalUserSOClientWithoutSpaceExtension.mockReturnValue(soClient);
  mockedAppContextService.getInternalUserSOClientForSpaceId.mockReturnValue(soClient);

  return soClient;
}

function getMockedEncryptedSoClient() {
  const esoClientMock: jest.Mocked<EncryptedSavedObjectsClient> = {
    getDecryptedAsInternalUser: jest.fn(),
    createPointInTimeFinderDecryptedAsInternalUser: jest.fn(),
  };

  esoClientMock.getDecryptedAsInternalUser.mockImplementation(async (type: string, id: string) => {
    switch (id) {
      case outputIdToUuid('output-test'): {
        return mockOutputSO('output-test');
      }
      case outputIdToUuid('existing-default-output'): {
        return mockOutputSO('existing-default-output');
      }
      case outputIdToUuid('existing-default-monitoring-output'): {
        return mockOutputSO('existing-default-monitoring-output', {
          is_default: true,
          type: 'elasticsearch',
        });
      }
      case outputIdToUuid('existing-default-and-default-monitoring-output'): {
        return mockOutputSO('existing-default-and-default-monitoring-output', {
          is_default: true,
          is_default_monitoring: true,
        });
      }
      case outputIdToUuid('existing-preconfigured-default-output'): {
        return mockOutputSO('existing-preconfigured-default-output', {
          is_default: true,
          is_preconfigured: true,
        });
      }
      case outputIdToUuid('existing-preconfigured-default-output-allow-edit-name'): {
        return mockOutputSO('existing-preconfigured-default-output-allow-edit-name', {
          name: 'test',
          allow_edit: ['name'],
        });
      }
      case outputIdToUuid('existing-logstash-output'): {
        return mockOutputSO('existing-logstash-output', {
          type: 'logstash',
          is_default: false,
        });
      }
      case outputIdToUuid('existing-logstash-output-with-ssl'): {
        return mockOutputSO('existing-logstash-output-with-ssl', {
          type: 'logstash',
          is_default: false,
          ssl: {
            certificate: 'cert-value',
            certificate_authorities: ['/path/to/CAs'],
          },
          secrets: {
            ssl: {
              key: {
                id: 'wnES3pUBqsj3cVixODPG',
              },
            },
          },
        });
      }
      case outputIdToUuid('existing-preconfigured-logstash-output'): {
        return mockOutputSO('existing-preconfigured-logstash-output', {
          type: 'logstash',
          is_default: false,
          is_preconfigured: true,
        });
      }
      case outputIdToUuid('existing-kafka-output'): {
        return mockOutputSO('existing-kafka-output', {
          type: 'kafka',
          is_default: false,
        });
      }
      case outputIdToUuid('existing-kafka-kerberos-legacy-output'): {
        // set up before Kerberos had settings in the output: only the type, and the advanced YAML
        return mockOutputSO('existing-kafka-kerberos-legacy-output', {
          type: 'kafka',
          is_default: false,
          auth_type: 'kerberos',
          config_yaml: 'kerberos:\n  enabled: true\n  auth_type: keytab\n',
        });
      }
      case outputIdToUuid('existing-kafka-kerberos-password-output'): {
        return mockOutputSO('existing-kafka-kerberos-password-output', {
          type: 'kafka',
          is_default: false,
          auth_type: 'kerberos',
          kerberos: {
            auth_type: 'password',
            config_path: '/etc/krb5.conf',
            username: 'kafka',
            realm: 'EXAMPLE.COM',
          },
          secrets: { kerberos: { password: { id: 'saved-password-id' } } },
        });
      }
      case outputIdToUuid('existing-kafka-kerberos-keytab-output'): {
        return mockOutputSO('existing-kafka-kerberos-keytab-output', {
          type: 'kafka',
          is_default: false,
          auth_type: 'kerberos',
          kerberos: {
            auth_type: 'keytab',
            config_path: '/etc/krb5.conf',
            keytab: '/etc/kafka.keytab',
            username: 'kafka',
            realm: 'EXAMPLE.COM',
          },
        });
      }
      case outputIdToUuid('existing-kafka-oauth2-output'): {
        return mockOutputSO('existing-kafka-oauth2-output', {
          type: 'kafka',
          is_default: false,
          auth_type: 'oauth2',
          oauth2: { client_id: 'my-client', token_url: 'https://idp.example.com/oauth2/token' },
          secrets: { oauth2: { client_secret: { id: 'saved-secret-id' } } },
        });
      }
      case outputIdToUuid('existing-kafka-oauth2-tls-output'): {
        return mockOutputSO('existing-kafka-oauth2-tls-output', {
          type: 'kafka',
          is_default: false,
          auth_type: 'oauth2',
          oauth2: {
            client_id: 'my-client',
            token_url: 'https://idp.example.com/oauth2/token',
            scopes: ['read'],
            tls: { ca_file: '/ca.pem', insecure_skip_verify: true },
          },
          secrets: { oauth2: { client_secret: { id: 'saved-secret-id' } } },
        });
      }
      case outputIdToUuid('existing-es-output'): {
        return mockOutputSO('existing-es-output', {
          type: 'elasticsearch',
          is_default: false,
          write_to_logs_streams: false,
        });
      }
      case outputIdToUuid('existing-remote-es-output'): {
        return mockOutputSO('existing-remote-es-output', {
          type: 'remote_elasticsearch',
          is_default: false,
          service_token: 'plain',
        });
      }

      // outputs that keep a credential as a secret, to check that an update that does not touch it
      // keeps it (see `withSavedSecrets`)
      case outputIdToUuid('existing-kafka-output-with-password-secret'): {
        return mockOutputSO('existing-kafka-output-with-password-secret', {
          type: 'kafka',
          is_default: false,
          auth_type: 'user_pass',
          username: 'kafka',
          secrets: { password: { id: 'kafka-password-secret-id' } },
        });
      }

      case outputIdToUuid('existing-remote-es-output-with-secret'): {
        return mockOutputSO('existing-remote-es-output-with-secret', {
          type: 'remote_elasticsearch',
          is_default: false,
          secrets: { service_token: { id: 'service-token-secret-id' } },
        });
      }

      case outputIdToUuid('existing-otlp-output-with-headers'): {
        return mockOutputSO('existing-otlp-output-with-headers', {
          type: 'otlp',
          is_default: false,
          otlp_exporter: {
            endpoint: 'https://otel.example.com:4317',
            protocol: 'grpc',
            headers: { Authorization: 'Basic abc' },
          },
        });
      }

      case outputIdToUuid('existing-otlp-output-with-auth'): {
        return mockOutputSO('existing-otlp-output-with-auth', {
          type: 'otlp',
          is_default: false,
          otlp_exporter: {
            endpoint: 'https://otel.example.com:4317',
            protocol: 'grpc',
          },
          auth: { type: 'auth_header', scheme: 'api_key' },
          secrets: { auth: { credential: { id: 'credential-secret-id' } } },
        });
      }

      case outputIdToUuid('existing-otlp-output-with-insecure-tls'): {
        return mockOutputSO('existing-otlp-output-with-insecure-tls', {
          type: 'otlp',
          is_default: false,
          otlp_exporter: {
            endpoint: 'https://otel.example.com:4318',
            protocol: 'http/protobuf',
            tls: { insecure_skip_verify: true },
          },
        });
      }

      case outputIdToUuid('existing-otlp-output-with-azure-auth'): {
        return mockOutputSO('existing-otlp-output-with-azure-auth', {
          type: 'otlp',
          is_default: false,
          otlp_exporter: {
            endpoint: 'https://otel.example.com:4318',
            protocol: 'http/protobuf',
          },
          auth: {
            type: 'azure',
            azure_auth_method: 'service_principal',
            tenant_id: 'tenant',
            client_id: 'client',
          },
          secrets: { auth: { azure_client_secret: { id: 'client-secret-id' } } },
        });
      }

      case outputIdToUuid('existing-otlp-output-with-secret'): {
        return mockOutputSO('existing-otlp-output-with-secret', {
          type: 'otlp',
          is_default: false,
          otlp_exporter: {
            endpoint: 'https://otel.example.com:4317',
            protocol: 'grpc',
          },
          secrets: { otlp_exporter: { tls: { key_pem: { id: 'key-pem-secret-id' } } } },
        });
      }
      case outputIdToUuid('existing-preconfigured-otlp-output'): {
        return mockOutputSO('existing-preconfigured-otlp-output', {
          type: 'otlp',
          is_default: false,
          is_preconfigured: true,
          allow_edit: ['otlp_exporter'],
          otlp_exporter: {
            endpoint: 'https://otel.example.com:4317',
            protocol: 'grpc',
          },
        });
      }

      case outputIdToUuid('existing-otlp-output'): {
        return mockOutputSO('existing-otlp-output', {
          type: 'otlp',
          is_default: false,
          otlp_exporter: {
            endpoint: 'https://otel.example.com:4317',
            protocol: 'grpc',
            compression: 'gzip',
            timeout: '30s',
          },
          secrets: {},
        });
      }
      default:
        return mockOutputSO(id, {
          type: 'remote_elasticsearch',
        });
    }
  });

  mockedAppContextService.getEncryptedSavedObjects.mockReturnValue(esoClientMock);

  return esoClientMock;
}

describe('Output Service', () => {
  const esClientMock = elasticsearchServiceMock.createElasticsearchClient();
  const esoClientMock = getMockedEncryptedSoClient();

  const mockedAgentPolicyWithFleetServerResolvedValue = {
    items: [
      {
        name: 'fleet server policy',
        id: 'fleet_server_policy',
        is_default_fleet_server: true,
        package_policies: [
          {
            name: 'fleet-server-123',
            package: {
              name: 'fleet_server',
            },
          },
        ],
      },
      {
        name: 'agent policy 1',
        id: 'agent_policy_1',
        is_managed: false,
        package_policies: [
          {
            name: 'nginx',
            package: {
              name: 'nginx',
            },
          },
        ],
      },
    ],
  } as unknown as ReturnType<typeof mockedAgentPolicyService.list>;

  const mockedPackagePolicyWithFleetServerResolvedValue = {
    items: [
      {
        name: 'fleet-server-123',
        policy_ids: ['fleet_server_policy'],
        package: {
          name: 'fleet_server',
        },
      },
    ],
  } as unknown as ReturnType<typeof mockedPackagePolicyService.list>;

  const mockedAgentPolicyWithSyntheticsResolvedValue = {
    items: [
      {
        name: 'synthetics policy',
        id: 'synthetics_policy',
        package_policies: [
          {
            name: 'synthetics-123',
            package: {
              name: 'synthetics',
            },
          },
        ],
      },
      {
        name: 'agent policy 1',
        id: 'agent_policy_1',
        is_managed: false,
        package_policies: [
          {
            name: 'nginx',
            package: {
              name: 'nginx',
            },
          },
        ],
      },
    ],
  } as unknown as ReturnType<typeof mockedAgentPolicyService.list>;

  const mockedPackagePolicyWithSyntheticsResolvedValue = {
    items: [
      {
        name: 'synthetics-123',
        policy_ids: ['synthetics_policy'],
        package: {
          name: 'synthetics',
        },
      },
    ],
  } as unknown as ReturnType<typeof mockedPackagePolicyService.list>;

  const mockedAgentlessPolicyResolvedValue = {
    items: [
      {
        name: 'agentless policy',
        id: 'agentless_policy',
        supports_agentless: true,
        package_policies: [
          {
            name: 'elastic_connectors',
            package: {
              name: 'elastic_connectors',
            },
          },
        ],
      },
    ],
  } as unknown as ReturnType<typeof mockedAgentPolicyService.list>;

  beforeEach(() => {
    mockedAgentPolicyService.getByIds.mockResolvedValue([]);
    mockedAgentPolicyService.list.mockClear();
    mockedPackagePolicyService.list.mockReset();
    mockedPackagePolicyService.fetchAllItems.mockReset();
    mockedAgentPolicyService.hasAPMIntegration.mockClear();
    mockedAgentPolicyService.hasFleetServerIntegration.mockClear();
    mockedAgentPolicyService.hasSyntheticsIntegration.mockClear();
    mockedAgentPolicyService.removeOutputFromAll.mockReset();
    mockedPackagePolicyService.removeOutputFromAll.mockReset();
    mockedAppContextService.getInternalUserSOClient.mockReset();
    mockedAppContextService.getEncryptedSavedObjectsSetup.mockReset();
    mockedAuditLoggingService.writeCustomSoAuditLog.mockReset();
    mockedAgentPolicyService.update.mockReset();
    mockedPackagePolicyService.list.mockResolvedValue({
      items: [],
    } as any);
    mockedPackagePolicyService.fetchAllItems.mockResolvedValue((async function* () {})());
    mockedFindAgentlessPolicies.mockResolvedValue([]);
    mockedCheckOtlpOutputAllowed.mockResolvedValue({ result: true });
    mockedCheckKafkaOAuth2Allowed.mockResolvedValue({ result: true });
    mockedCheckKafkaKerberosAllowed.mockResolvedValue({ result: true });
    mockedIsOutputSecretStorageEnabled.mockResolvedValue(false);
  });

  afterEach(() => {
    mockedAgentPolicyService.getByIds.mockClear();
  });

  describe('create', () => {
    describe('elasticsearch output', () => {
      beforeEach(() => {
        mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
          canEncrypt: true,
        } as any);
      });

      it('should throw if encryptedSavedObject is not configured', async () => {
        const soClient = getMockedSoClient();
        mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
          canEncrypt: false,
        } as any);

        await expect(
          outputService.create(
            soClient,
            esClientMock,
            {
              is_default: false,
              is_default_monitoring: false,
              name: 'Test',
              type: 'elasticsearch',
            },
            { id: 'output-test' }
          )
        ).rejects.toThrow(`elasticsearch output needs encrypted saved object api key to be set`);
      });

      it('works with a predefined id', async () => {
        const soClient = getMockedSoClient();

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: false,
            is_default_monitoring: false,
            name: 'Test',
            type: 'elasticsearch',
          },
          { id: 'output-test' }
        );

        expect(soClient.create).toHaveBeenCalled();

        // ID should always be the same for a predefined id
        expect(soClient.create.mock.calls[0][2]?.id).toEqual(outputIdToUuid('output-test'));
        expect((soClient.create.mock.calls[0][1] as OutputSOAttributes).output_id).toEqual(
          'output-test'
        );
      });

      it('should create a new default output if none exists before', async () => {
        const soClient = getMockedSoClient();

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: true,
            is_default_monitoring: false,
            name: 'Test',
            type: 'elasticsearch',
          },
          { id: 'output-test' }
        );

        expect(soClient.update).not.toHaveBeenCalled();
      });

      it('should update existing default output when creating a new default output', async () => {
        const soClient = getMockedSoClient({
          defaultOutputId: 'existing-default-output',
        });

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: true,
            is_default_monitoring: false,
            name: 'Test',
            type: 'elasticsearch',
          },
          { id: 'output-test' }
        );

        expect(soClient.update).toHaveBeenCalledTimes(1);
        expect(soClient.update).toHaveBeenCalledWith(
          expect.anything(),
          outputIdToUuid('existing-default-output'),
          { is_default: false }
        );
      });

      it('should create a new default monitoring output if none exists before', async () => {
        const soClient = getMockedSoClient();

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: false,
            is_default_monitoring: true,
            name: 'Test',
            type: 'elasticsearch',
          },
          { id: 'output-test' }
        );

        expect(soClient.update).not.toHaveBeenCalled();
      });

      it('should update existing default monitoring output when creating a new default output', async () => {
        const soClient = getMockedSoClient({
          defaultOutputMonitoringId: 'existing-default-monitoring-output',
        });

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: true,
            is_default_monitoring: true,
            name: 'Test',
            type: 'elasticsearch',
          },
          { id: 'output-test' }
        );

        expect(soClient.update).toHaveBeenCalledTimes(1);
        expect(soClient.update).toHaveBeenCalledWith(
          expect.anything(),
          outputIdToUuid('existing-default-monitoring-output'),
          { is_default_monitoring: false }
        );
      });

      it('should call audit logger', async () => {
        const soClient = getMockedSoClient();

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: false,
            is_default_monitoring: true,
            name: 'Test',
            type: 'elasticsearch',
          },
          { id: 'output-test' }
        );

        expect(mockedAuditLoggingService.writeCustomSoAuditLog).toHaveBeenCalledWith({
          action: 'create',
          id: outputIdToUuid('output-test'),
          name: 'Test',
          savedObjectType: OUTPUT_SAVED_OBJECT_TYPE,
        });
      });

      it('should set preset: balanced by default when creating a new ES output', async () => {
        const soClient = getMockedSoClient({});

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: false,
            is_default_monitoring: false,
            name: 'Test',
            type: 'elasticsearch',
          },
          {
            id: 'output-1',
          }
        );

        expect(soClient.create).toHaveBeenCalledWith(
          OUTPUT_SAVED_OBJECT_TYPE,
          // Preset should be inferred as balanced if not provided
          expect.objectContaining({
            preset: 'balanced',
          }),
          expect.anything()
        );
      });

      it('should set preset: balanced by default when creating a new remote ES output', async () => {
        const soClient = getMockedSoClient({});
        mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
          canEncrypt: true,
        } as any);

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: false,
            is_default_monitoring: false,
            name: 'Test',
            type: 'remote_elasticsearch',
          },
          {
            id: 'output-1',
          }
        );

        expect(soClient.create).toHaveBeenCalledWith(
          OUTPUT_SAVED_OBJECT_TYPE,
          // Preset should be inferred as balanced if not provided
          expect.objectContaining({
            preset: 'balanced',
          }),
          expect.anything()
        );
      });

      it('should set preset: custom when config_yaml contains a reserved key', async () => {
        const soClient = getMockedSoClient({});

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: false,
            is_default_monitoring: false,
            name: 'Test',
            type: 'elasticsearch',
            config_yaml: `
              bulk_max_size: 1000
            `,
          },
          {
            id: 'output-1',
          }
        );

        expect(soClient.create).toHaveBeenCalledWith(
          OUTPUT_SAVED_OBJECT_TYPE,
          expect.objectContaining({
            preset: 'custom',
          }),
          expect.anything()
        );
      });

      it('should honor preset: custom in attributes', async () => {
        const soClient = getMockedSoClient({});

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: false,
            is_default_monitoring: false,
            name: 'Test',
            type: 'elasticsearch',
            config_yaml: `
              some_non_reserved_key: foo
            `,
            preset: 'custom',
          },
          {
            id: 'output-1',
          }
        );

        expect(soClient.create).toHaveBeenCalledWith(
          OUTPUT_SAVED_OBJECT_TYPE,
          expect.objectContaining({
            preset: 'custom',
          }),
          expect.anything()
        );
      });

      it('should throw an error when preset: balanced is provided but config_yaml contains a reserved key', async () => {
        const soClient = getMockedSoClient({});

        await expect(
          outputService.create(
            soClient,
            esClientMock,
            {
              is_default: false,
              is_default_monitoring: false,
              name: 'Test',
              type: 'elasticsearch',
              config_yaml: `
              bulk_max_size: 1000
            `,
              preset: 'balanced',
            },
            {
              id: 'output-1',
            }
          )
        ).rejects.toThrow(
          `preset cannot be balanced when config_yaml contains one of ${RESERVED_CONFIG_YML_KEYS.join(
            ', '
          )}`
        );

        expect(soClient.create).not.toHaveBeenCalled();
      });

      // With preconfigured outputs
      it('should throw when an existing preconfigured default output and creating a new default output outside of preconfiguration', async () => {
        const soClient = getMockedSoClient({
          defaultOutputId: 'existing-preconfigured-default-output',
        });

        await expect(
          outputService.create(
            soClient,
            esClientMock,
            {
              is_default: true,
              is_default_monitoring: false,
              name: 'Test',
              type: 'elasticsearch',
            },
            { id: 'output-test' }
          )
        ).rejects.toThrow(
          `Preconfigured output existing-preconfigured-default-output is_default cannot be updated outside of kibana config file.`
        );
      });

      it('should update existing default preconfigured monitoring output when creating a new default output from preconfiguration', async () => {
        const soClient = getMockedSoClient({
          defaultOutputId: 'existing-preconfigured-default-output',
        });

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: true,
            is_default_monitoring: true,
            name: 'Test',
            type: 'elasticsearch',
          },
          { id: 'output-test', fromPreconfiguration: true }
        );

        expect(soClient.update).toHaveBeenCalledTimes(1);
        expect(soClient.update).toHaveBeenCalledWith(
          expect.anything(),
          outputIdToUuid('existing-preconfigured-default-output'),
          { is_default: false }
        );
      });
    });

    describe('logstash output', () => {
      it('should throw if encryptedSavedObject is not configured', async () => {
        const soClient = getMockedSoClient({});

        await expect(
          outputService.create(
            soClient,
            esClientMock,
            {
              is_default: false,
              is_default_monitoring: false,
              name: 'Test',
              type: 'logstash',
            },
            { id: 'output-test' }
          )
        ).rejects.toThrow(`logstash output needs encrypted saved object api key to be set`);
      });

      it('should work if encryptedSavedObject is configured', async () => {
        const soClient = getMockedSoClient({});
        mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
          canEncrypt: true,
        } as any);
        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: false,
            is_default_monitoring: false,
            name: 'Test',
            type: 'logstash',
          },
          { id: 'output-test' }
        );
        expect(soClient.create).toHaveBeenCalled();
      });

      it('should update fleet server policies with data_output_id=default_output_id if a new default logstash output is created', async () => {
        const soClient = getMockedSoClient({
          defaultOutputId: 'output-test',
        });
        mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
          canEncrypt: true,
        } as any);
        mockedAgentPolicyService.list.mockResolvedValue(
          mockedAgentPolicyWithFleetServerResolvedValue
        );
        mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(true);
        mockedPackagePolicyService.list.mockResolvedValue(
          mockedPackagePolicyWithFleetServerResolvedValue
        );
        mockedAgentPolicyService.getByIds.mockResolvedValue(
          (await mockedAgentPolicyWithFleetServerResolvedValue).items
        );

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: true,
            is_default_monitoring: false,
            name: 'Test',
            type: 'logstash',
          },
          { id: 'output-1' }
        );

        expect(mockedAgentPolicyService.update).toHaveBeenCalledWith(
          expect.anything(),
          expect.anything(),
          'fleet_server_policy',
          { data_output_id: 'output-test' },
          { force: false }
        );
      });

      it('reassigns policy data outputs through a space-scoped internal client, not the caller client', async () => {
        // Creating a non-ES default output reassigns the data output of Fleet Server / Synthetics /
        // agentless policies. That is a Fleet internal side effect: the caller only holds the
        // privilege to write the output (Settings: All), not agent policies, so the reassignment
        // must go through the internal client or it 403s. It must also be scoped to each policy's
        // own space, or a policy in a non-default space is not found. Regression guard for the
        // privilege narrowing (403) and its space-scoping follow-up.
        const soClient = getMockedSoClient({
          defaultOutputId: 'output-test',
        });
        const internalSpaceSoClient = savedObjectsClientMock.create();
        mockedAppContextService.getInternalUserSOClientForSpaceId.mockReturnValue(
          internalSpaceSoClient
        );
        mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
          canEncrypt: true,
        } as any);
        mockedAgentPolicyService.list.mockResolvedValue(
          mockedAgentPolicyWithFleetServerResolvedValue
        );
        mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(true);
        mockedPackagePolicyService.list.mockResolvedValue(
          mockedPackagePolicyWithFleetServerResolvedValue
        );
        mockedAgentPolicyService.getByIds.mockResolvedValue(
          (await mockedAgentPolicyWithFleetServerResolvedValue).items
        );

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: true,
            is_default_monitoring: false,
            name: 'Test',
            type: 'logstash',
          },
          { id: 'output-1' }
        );

        expect(mockedAppContextService.getInternalUserSOClientForSpaceId).toHaveBeenCalled();
        expect(mockedAgentPolicyService.update).toHaveBeenCalledWith(
          internalSpaceSoClient,
          expect.anything(),
          'fleet_server_policy',
          { data_output_id: 'output-test' },
          { force: false }
        );
        // the caller client is never used to write agent policies
        expect(mockedAgentPolicyService.update).not.toHaveBeenCalledWith(
          soClient,
          expect.anything(),
          expect.anything(),
          expect.anything(),
          expect.anything()
        );
      });

      it('should update synthetics policies with data_output_id=default_output_id if a new default logstash output is created', async () => {
        const soClient = getMockedSoClient({
          defaultOutputId: 'output-test',
        });
        mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
          canEncrypt: true,
        } as any);
        mockedAgentPolicyService.list.mockResolvedValue(
          mockedAgentPolicyWithSyntheticsResolvedValue
        );
        mockedAgentPolicyService.hasSyntheticsIntegration.mockReturnValue(true);
        mockedPackagePolicyService.list.mockResolvedValue(
          mockedPackagePolicyWithSyntheticsResolvedValue
        );
        mockedAgentPolicyService.getByIds.mockResolvedValue(
          (await mockedAgentPolicyWithSyntheticsResolvedValue).items
        );

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: true,
            is_default_monitoring: false,
            name: 'Test',
            type: 'logstash',
          },
          { id: 'output-1' }
        );

        expect(mockedAgentPolicyService.update).toHaveBeenCalledWith(
          expect.anything(),
          expect.anything(),
          'synthetics_policy',
          { data_output_id: 'output-test' },
          { force: false }
        );
      });

      it('should update agentless policies with data_output_id=default_output_id if a new default logstash output is created', async () => {
        const soClient = getMockedSoClient({
          defaultOutputId: 'output-test',
        });
        mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
          canEncrypt: true,
        } as any);
        mockedAgentPolicyService.list.mockResolvedValue(mockedAgentlessPolicyResolvedValue);
        mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(false);
        mockedAgentPolicyService.hasSyntheticsIntegration.mockReturnValue(false);
        mockedFindAgentlessPolicies.mockResolvedValueOnce(
          (await mockedAgentlessPolicyResolvedValue).items
        );
        mockedAgentPolicyService.getByIds.mockResolvedValue(
          (await mockedAgentlessPolicyResolvedValue).items
        );

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: true,
            is_default_monitoring: false,
            name: 'Test',
            type: 'logstash',
          },
          { id: 'output-1' }
        );

        expect(mockedAgentPolicyService.update).toHaveBeenCalledWith(
          expect.anything(),
          expect.anything(),
          'agentless_policy',
          { data_output_id: 'output-test' },
          { force: false }
        );
      });

      it('should allow to create a new logstash output with no errors if is not set as default', async () => {
        const soClient = getMockedSoClient({
          defaultOutputId: 'output-test',
        });
        mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
          canEncrypt: true,
        } as any);
        mockedAgentPolicyService.list.mockResolvedValue(
          mockedAgentPolicyWithFleetServerResolvedValue
        );
        mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(true);

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: false,
            is_default_monitoring: false,
            name: 'Test',
            type: 'logstash',
          },
          { id: 'output-1' }
        );
      });

      it('should store output secrets as plain text if disabled', async () => {
        const soClient = getMockedSoClient({});
        mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
          canEncrypt: true,
        } as any);
        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: false,
            is_default_monitoring: false,
            name: 'Test',
            type: 'logstash',
            ssl: {
              certificate: 'xxx',
            },
            secrets: {
              ssl: {
                key: 'secretKey',
              },
            },
          },
          { id: 'output-test' }
        );
        expect(soClient.create).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({
            ssl: JSON.stringify({ certificate: 'xxx', key: 'secretKey' }),
          }),
          expect.anything()
        );
      });
    });

    describe('kafka output', () => {
      it('should throw if encryptedSavedObject is not configured', async () => {
        const soClient = getMockedSoClient({});

        await expect(
          outputService.create(
            soClient,
            esClientMock,
            {
              is_default: false,
              is_default_monitoring: false,
              name: 'Test',
              type: 'kafka',
              topic: 'test',
            },
            { id: 'output-test' }
          )
        ).rejects.toThrow(`kafka output needs encrypted saved object api key to be set`);
      });

      it('should update fleet server policies with data_output_id=default_output_id if a new default kafka output is created', async () => {
        const soClient = getMockedSoClient({
          defaultOutputId: 'output-test',
        });
        mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
          canEncrypt: true,
        } as any);
        mockedAgentPolicyService.list.mockResolvedValue(
          mockedAgentPolicyWithFleetServerResolvedValue
        );
        mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(true);
        mockedPackagePolicyService.list.mockResolvedValue(
          mockedPackagePolicyWithFleetServerResolvedValue
        );
        mockedAgentPolicyService.getByIds.mockResolvedValue(
          (await mockedAgentPolicyWithFleetServerResolvedValue).items
        );

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: true,
            is_default_monitoring: false,
            name: 'Test',
            type: 'kafka',
          },
          { id: 'output-1' }
        );

        expect(mockedAgentPolicyService.update).toHaveBeenCalledWith(
          expect.anything(),
          expect.anything(),
          'fleet_server_policy',
          { data_output_id: 'output-test' },
          { force: false }
        );
      });

      it('should update synthetics policies with data_output_id=default_output_id if a new default kafka output is created', async () => {
        const soClient = getMockedSoClient({
          defaultOutputId: 'output-test',
        });
        mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
          canEncrypt: true,
        } as any);
        mockedAgentPolicyService.list.mockResolvedValue(
          mockedAgentPolicyWithSyntheticsResolvedValue
        );
        mockedAgentPolicyService.hasSyntheticsIntegration.mockReturnValue(true);
        mockedPackagePolicyService.list.mockResolvedValue(
          mockedPackagePolicyWithSyntheticsResolvedValue
        );
        mockedAgentPolicyService.getByIds.mockResolvedValue(
          (await mockedAgentPolicyWithSyntheticsResolvedValue).items
        );

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: true,
            is_default_monitoring: false,
            name: 'Test',
            type: 'kafka',
          },
          { id: 'output-1' }
        );

        expect(mockedAgentPolicyService.update).toHaveBeenCalledWith(
          expect.anything(),
          expect.anything(),
          'synthetics_policy',
          { data_output_id: 'output-test' },
          { force: false }
        );
      });

      it('should update agentless policies with data_output_id=default_output_id if a new default kafka output is created', async () => {
        const soClient = getMockedSoClient({
          defaultOutputId: 'output-test',
        });
        mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
          canEncrypt: true,
        } as any);
        mockedAgentPolicyService.list.mockResolvedValue(mockedAgentlessPolicyResolvedValue);
        mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(false);
        mockedAgentPolicyService.hasSyntheticsIntegration.mockReturnValue(false);
        mockedFindAgentlessPolicies.mockResolvedValueOnce(
          (await mockedAgentlessPolicyResolvedValue).items
        );
        mockedAgentPolicyService.getByIds.mockResolvedValue(
          (await mockedAgentlessPolicyResolvedValue).items
        );

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: true,
            is_default_monitoring: false,
            name: 'Test',
            type: 'kafka',
          },
          { id: 'output-1' }
        );

        expect(mockedAgentPolicyService.update).toHaveBeenCalledWith(
          expect.anything(),
          expect.anything(),
          'agentless_policy',
          { data_output_id: 'output-test' },
          { force: false }
        );
      });

      it('should allow to create a new kafka output with no errors if is not set as default', async () => {
        const soClient = getMockedSoClient({
          defaultOutputId: 'output-test',
        });
        mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
          canEncrypt: true,
        } as any);
        mockedAgentPolicyService.list.mockResolvedValue(
          mockedAgentPolicyWithFleetServerResolvedValue
        );
        mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(true);

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: false,
            is_default_monitoring: false,
            name: 'Test',
            type: 'kafka',
          },
          { id: 'output-1' }
        );
      });

      it('should clear proxy_id when creating a kafka output that has proxy_id set', async () => {
        const soClient = getMockedSoClient({
          defaultOutputId: 'output-test',
        });
        mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
          canEncrypt: true,
        } as any);
        mockedAgentPolicyService.list.mockResolvedValue(
          mockedAgentPolicyWithFleetServerResolvedValue
        );
        mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(true);

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: false,
            is_default_monitoring: false,
            name: 'Test',
            type: 'kafka',
            proxy_id: 'proxy-1',
          },
          { id: 'output-1' }
        );

        expect(soClient.create).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({ proxy_id: null }),
          expect.anything()
        );
      });
    });

    describe('kafka output authentication fields', () => {
      const createKafkaOutput = async (kafkaFields: Record<string, unknown>) => {
        const soClient = getMockedSoClient({
          defaultOutputId: 'output-test',
        });
        mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
          canEncrypt: true,
        } as any);
        mockedAgentPolicyService.list.mockResolvedValue(
          mockedAgentPolicyWithFleetServerResolvedValue
        );
        mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(true);

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: false,
            is_default_monitoring: false,
            name: 'Test',
            type: 'kafka',
            ...kafkaFields,
          } as any,
          { id: 'output-1' }
        );

        return soClient.create.mock.calls[0][1] as Record<string, unknown>;
      };

      it('should clear the credentials and keep connection_type for the none auth type', async () => {
        const saved = await createKafkaOutput({
          auth_type: 'none',
          connection_type: 'encryption',
          username: 'user',
          password: 'pass',
        });

        expect(saved.connection_type).toEqual('encryption');
        expect(saved.username).toBeUndefined();
        expect(saved.password).toBeUndefined();
      });

      it('should clear connection_type and keep the credentials for the user_pass auth type', async () => {
        const saved = await createKafkaOutput({
          auth_type: 'user_pass',
          connection_type: 'encryption',
          username: 'user',
          password: 'pass',
        });

        expect(saved.connection_type).toBeUndefined();
        expect(saved.username).toEqual('user');
        expect(saved.password).toEqual('pass');
        expect(saved.sasl).toEqual({ mechanism: 'PLAIN' });
      });

      it('should clear the credentials and connection_type for the ssl auth type', async () => {
        const saved = await createKafkaOutput({
          auth_type: 'ssl',
          connection_type: 'encryption',
          username: 'user',
          password: 'pass',
        });

        expect(saved.connection_type).toBeUndefined();
        expect(saved.username).toBeUndefined();
        expect(saved.password).toBeUndefined();
      });

      it.each(['none', 'ssl'])(
        'should keep a sasl mechanism sent with the %s auth type, as before',
        async (authType) => {
          const saved = await createKafkaOutput({
            auth_type: authType,
            sasl: { mechanism: 'SCRAM-SHA-256' },
          });

          expect(saved.sasl).toEqual({ mechanism: 'SCRAM-SHA-256' });
        }
      );
    });

    describe('kafka output with Kerberos authentication', () => {
      const kerberosOutput = (fields: Record<string, unknown> = {}) =>
        ({
          is_default: false,
          is_default_monitoring: false,
          name: 'Test',
          type: 'kafka',
          auth_type: 'kerberos',
          kerberos: {
            auth_type: 'password',
            config_path: '/etc/krb5.conf',
            username: 'kafka',
            realm: 'EXAMPLE.COM',
          },
          secrets: { kerberos: { password: 'my-password' } },
          ...fields,
        }) as any;

      beforeEach(() => {
        mockedCheckKafkaKerberosAllowed.mockClear();
        mockedCheckKafkaOAuth2Allowed.mockClear();
        mockedExtractAndWriteOutputSecrets.mockReset();
        mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
          canEncrypt: true,
        } as any);
        mockedAgentPolicyService.list.mockResolvedValue(
          mockedAgentPolicyWithFleetServerResolvedValue
        );
        mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(true);
        mockedIsOutputSecretStorageEnabled.mockResolvedValue(true);
        mockedExtractAndWriteOutputSecrets.mockImplementation(
          async ({ output }) => ({ output, secretReferences: [] }) as any
        );
      });

      it('should create the output when Kerberos is allowed, with its settings and no credentials', async () => {
        const soClient = getMockedSoClient({ defaultOutputId: 'output-test' });

        await outputService.create(
          soClient,
          esClientMock,
          kerberosOutput({ username: 'user', password: 'pass', sasl: { mechanism: 'PLAIN' } }),
          { id: 'output-1' }
        );

        expect(mockedCheckKafkaKerberosAllowed).toHaveBeenCalledWith(
          esClientMock,
          soClient,
          expect.objectContaining({ kerberos: expect.any(Object) })
        );
        expect(mockedCheckKafkaOAuth2Allowed).not.toHaveBeenCalled();
        const saved = soClient.create.mock.calls[0][1] as Record<string, unknown>;
        expect(saved.auth_type).toEqual('kerberos');
        expect(saved.kerberos).toEqual({
          auth_type: 'password',
          config_path: '/etc/krb5.conf',
          username: 'kafka',
          realm: 'EXAMPLE.COM',
        });
        expect(saved.username).toBeUndefined();
        expect(saved.password).toBeUndefined();
        expect(saved.sasl).toBeUndefined();
        expect(saved.secrets).toEqual({ kerberos: { password: 'my-password' } });
      });

      it('should not create the output when Kerberos is not allowed', async () => {
        const soClient = getMockedSoClient({ defaultOutputId: 'output-test' });
        mockedCheckKafkaKerberosAllowed.mockResolvedValueOnce({
          result: false,
          error: 'Kerberos authentication of Kafka outputs is not enabled',
        });

        await expect(
          outputService.create(soClient, esClientMock, kerberosOutput(), { id: 'output-1' })
        ).rejects.toThrow('Kerberos authentication of Kafka outputs is not enabled');
        expect(soClient.create).not.toHaveBeenCalled();
      });

      it('should require the settings the Kerberos authentication needs', async () => {
        const soClient = getMockedSoClient({ defaultOutputId: 'output-test' });

        await expect(
          outputService.create(soClient, esClientMock, kerberosOutput({ kerberos: undefined }), {
            id: 'output-1',
          })
        ).rejects.toThrow('kerberos is required when auth_type is kerberos');
        expect(soClient.create).not.toHaveBeenCalled();
      });

      it('should not check Kerberos when the output uses another authentication', async () => {
        const soClient = getMockedSoClient({ defaultOutputId: 'output-test' });

        await outputService.create(soClient, esClientMock, kerberosOutput({ auth_type: 'ssl' }), {
          id: 'output-1',
        });

        expect(mockedCheckKafkaKerberosAllowed).not.toHaveBeenCalled();
        // the settings left in the payload do not apply to the authentication in use
        expect(
          (soClient.create.mock.calls[0][1] as Record<string, unknown>).kerberos
        ).toBeUndefined();
      });
    });

    describe('kafka output with OAuth2 authentication', () => {
      const oauth2Output = (fields: Record<string, unknown> = {}) =>
        ({
          is_default: false,
          is_default_monitoring: false,
          name: 'Test',
          type: 'kafka',
          auth_type: 'oauth2',
          oauth2: {
            client_id: 'my-client',
            token_url: 'https://idp.example.com/oauth2/token',
          },
          secrets: { oauth2: { client_secret: 'my-secret' } },
          ...fields,
        }) as any;

      beforeEach(() => {
        mockedCheckKafkaOAuth2Allowed.mockClear();
        mockedExtractAndWriteOutputSecrets.mockReset();
        mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
          canEncrypt: true,
        } as any);
        mockedAgentPolicyService.list.mockResolvedValue(
          mockedAgentPolicyWithFleetServerResolvedValue
        );
        mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(true);
        mockedIsOutputSecretStorageEnabled.mockResolvedValue(true);
        mockedExtractAndWriteOutputSecrets.mockImplementation(
          async ({ output }) => ({ output, secretReferences: [] }) as any
        );
      });

      it('should create the output when OAuth2 is allowed, with its settings and no credentials', async () => {
        const soClient = getMockedSoClient({ defaultOutputId: 'output-test' });

        await outputService.create(
          soClient,
          esClientMock,
          oauth2Output({ username: 'user', password: 'pass', sasl: { mechanism: 'PLAIN' } }),
          { id: 'output-1' }
        );

        expect(mockedCheckKafkaOAuth2Allowed).toHaveBeenCalledWith(esClientMock, soClient);
        const saved = soClient.create.mock.calls[0][1] as Record<string, unknown>;
        expect(saved.auth_type).toEqual('oauth2');
        expect(saved.oauth2).toEqual({
          client_id: 'my-client',
          token_url: 'https://idp.example.com/oauth2/token',
        });
        expect(saved.username).toBeUndefined();
        expect(saved.password).toBeUndefined();
        expect(saved.sasl).toBeUndefined();
        // the secrets are not part of the saved attributes, they are stored apart
        expect(saved.secrets).toEqual({ oauth2: { client_secret: 'my-secret' } });
      });

      it('should not create the output when OAuth2 is not allowed', async () => {
        const soClient = getMockedSoClient({ defaultOutputId: 'output-test' });
        mockedCheckKafkaOAuth2Allowed.mockResolvedValueOnce({
          result: false,
          error: 'OAuth2 authentication of Kafka outputs is not enabled',
        });

        await expect(
          outputService.create(soClient, esClientMock, oauth2Output(), { id: 'output-1' })
        ).rejects.toThrow('OAuth2 authentication of Kafka outputs is not enabled');
        expect(soClient.create).not.toHaveBeenCalled();
      });

      it('should not check the output when it does not use OAuth2', async () => {
        const soClient = getMockedSoClient({ defaultOutputId: 'output-test' });

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: false,
            is_default_monitoring: false,
            name: 'Test',
            type: 'kafka',
            auth_type: 'ssl',
          },
          { id: 'output-1' }
        );

        expect(mockedCheckKafkaOAuth2Allowed).not.toHaveBeenCalled();
      });

      it('should not check a preconfigured output, it is checked before it is created', async () => {
        const soClient = getMockedSoClient({ defaultOutputId: 'output-test' });

        await outputService.create(soClient, esClientMock, oauth2Output(), {
          id: 'output-1',
          fromPreconfiguration: true,
        });

        expect(mockedCheckKafkaOAuth2Allowed).not.toHaveBeenCalled();
        expect(soClient.create).toHaveBeenCalled();
      });

      it('should not store the oauth2 secrets of an output that does not use OAuth2', async () => {
        const soClient = getMockedSoClient({ defaultOutputId: 'output-test' });

        await outputService.create(
          soClient,
          esClientMock,
          oauth2Output({
            auth_type: 'ssl',
            secrets: { oauth2: { client_secret: 'my-secret' }, password: 'pass' },
          }),
          { id: 'output-1' }
        );

        const saved = soClient.create.mock.calls[0][1] as Record<string, unknown>;
        expect(saved.oauth2).toBeUndefined();
        expect(mockedExtractAndWriteOutputSecrets.mock.calls[0][0].output).toEqual(
          expect.objectContaining({ secrets: { password: 'pass' } })
        );
      });

      it('should require the settings the OAuth2 authentication needs', async () => {
        const soClient = getMockedSoClient({ defaultOutputId: 'output-test' });

        await expect(
          outputService.create(
            soClient,
            esClientMock,
            oauth2Output({ oauth2: { token_url: 'https://idp.example.com/oauth2/token' } }),
            { id: 'output-1' }
          )
        ).rejects.toThrow('oauth2.client_id or oauth2.client_id_file is required');
      });
    });

    describe('remote elasticsearch output', () => {
      beforeEach(() => {
        mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
          canEncrypt: true,
        } as any);
      });
      it('should throw if encryptedSavedObject is not configured', async () => {
        const soClient = getMockedSoClient();
        mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
          canEncrypt: false,
        } as any);

        await expect(
          outputService.create(
            soClient,
            esClientMock,
            {
              is_default: true,
              is_default_monitoring: false,
              name: 'Test',
              type: 'remote_elasticsearch',
            },
            { id: 'output-1' }
          )
        ).rejects.toThrow(
          `remote_elasticsearch output needs encrypted saved object api key to be set`
        );
      });

      it('should update agentless policies with data_output_id=default_output_id if a new default remote es output is created', async () => {
        const soClient = getMockedSoClient({
          defaultOutputId: 'output-test',
        });
        mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
          canEncrypt: true,
        } as any);
        mockedAgentPolicyService.list.mockResolvedValue(mockedAgentlessPolicyResolvedValue);
        mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(false);
        mockedAgentPolicyService.hasSyntheticsIntegration.mockReturnValue(false);
        mockedFindAgentlessPolicies.mockResolvedValueOnce(
          (await mockedAgentlessPolicyResolvedValue).items
        );
        mockedAgentPolicyService.getByIds.mockResolvedValue(
          (await mockedAgentlessPolicyResolvedValue).items
        );

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: true,
            is_default_monitoring: false,
            name: 'Test',
            type: 'remote_elasticsearch',
          },
          { id: 'output-1' }
        );

        expect(mockedAgentPolicyService.update).toHaveBeenCalledWith(
          expect.anything(),
          expect.anything(),
          'agentless_policy',
          { data_output_id: 'output-test' },
          { force: false }
        );
      });
      it('should not throw when a remote es output is attempted to be created as default data output', async () => {
        const soClient = getMockedSoClient({
          defaultOutputId: 'output-test',
        });

        await expect(
          outputService.create(
            soClient,
            esClientMock,
            {
              is_default: true,
              is_default_monitoring: false,
              name: 'Test',
              type: 'remote_elasticsearch',
            },
            { id: 'output-1' }
          )
        ).resolves.not.toThrow();
      });
    });

    describe('otlp output', () => {
      beforeEach(() => {
        mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
          canEncrypt: true,
        } as any);
        mockedExtractAndWriteOutputSecrets.mockResolvedValue({ output: { type: 'otlp' } } as any);
        mockedIsOutputSecretStorageEnabled.mockResolvedValue(true);
      });

      it('should throw if OTLP output type is not enabled', async () => {
        const soClient = getMockedSoClient();
        mockedCheckOtlpOutputAllowed.mockResolvedValueOnce({
          result: false,
          error: 'OTLP output type is not enabled',
        });

        await expect(
          outputService.create(
            soClient,
            esClientMock,
            {
              is_default: false,
              is_default_monitoring: false,
              name: 'Test OTLP',
              type: 'otlp',
              otlp_exporter: {
                endpoint: 'https://otel.example.com:4317',
                protocol: 'grpc',
              },
            },
            { id: 'output-test' }
          )
        ).rejects.toThrow('OTLP output type is not enabled');
      });

      it('should throw if the Fleet Server version requirement is not met', async () => {
        const soClient = getMockedSoClient();
        mockedCheckOtlpOutputAllowed.mockResolvedValueOnce({
          result: false,
          error: 'OTLP output requires all Fleet Servers to be on version 9.6.0 or later.',
        });

        await expect(
          outputService.create(
            soClient,
            esClientMock,
            {
              is_default: false,
              is_default_monitoring: false,
              name: 'Test OTLP',
              type: 'otlp',
              otlp_exporter: {
                endpoint: 'https://otel.example.com:4317',
                protocol: 'grpc',
              },
            },
            { id: 'output-test' }
          )
        ).rejects.toThrow('9.6.0 or later');
      });

      it('should create an otlp output and persist otlp_exporter config', async () => {
        const soClient = getMockedSoClient();
        mockedAgentPolicyService.list.mockResolvedValue({
          items: [],
        } as unknown as ReturnType<typeof mockedAgentPolicyService.list>);
        mockedPackagePolicyService.list.mockResolvedValue({ items: [] } as any);

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: false,
            is_default_monitoring: false,
            name: 'Test OTLP',
            type: 'otlp',
            otlp_exporter: {
              endpoint: 'https://otel.example.com:4317',
              protocol: 'grpc',
            },
          },
          { id: 'output-test' }
        );

        expect(soClient.create).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({
            type: 'otlp',
            otlp_exporter: {
              endpoint: 'https://otel.example.com:4317',
              protocol: 'grpc',
            },
          }),
          expect.anything()
        );
      });

      describe('authentication', () => {
        const newOtlpOutput = {
          is_default: false,
          is_default_monitoring: false,
          name: 'OTLP with auth',
          type: 'otlp' as const,
          otlp_exporter: { endpoint: 'https://otel.example.com:4317', protocol: 'grpc' as const },
        };

        beforeEach(() => {
          mockedAgentPolicyService.list.mockResolvedValue({ items: [] } as any);
          mockedPackagePolicyService.list.mockResolvedValue({ items: [] } as any);
          mockedIsOutputSecretStorageEnabled.mockResolvedValue(true);
        });

        it('stores the credential as a secret and the authentication as plain settings', async () => {
          const soClient = getMockedSoClient();
          mockedExtractAndWriteOutputSecrets.mockResolvedValueOnce({
            output: {
              ...newOtlpOutput,
              auth: { type: 'auth_header', scheme: 'bearer_token' },
              secrets: { auth: { credential: { id: 'credential-secret-id' } } },
            },
          } as any);

          await outputService.create(
            soClient,
            esClientMock,
            {
              ...newOtlpOutput,
              auth: { type: 'auth_header', scheme: 'bearer_token' },
              secrets: { auth: { credential: 'my-token' } },
            },
            { id: 'output-test' }
          );

          expect(soClient.create).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
              auth: { type: 'auth_header', scheme: 'bearer_token' },
              secrets: { auth: { credential: { id: 'credential-secret-id' } } },
            }),
            expect.anything()
          );
        });

        it('rejects an authentication without a credential', async () => {
          await expect(
            outputService.create(
              getMockedSoClient(),
              esClientMock,
              { ...newOtlpOutput, auth: { type: 'custom_header', name: 'x-api-key' } },
              { id: 'output-test' }
            )
          ).rejects.toThrow('secrets.auth.credential is required when auth is set');
        });

        it('stores the Azure client secret as a secret', async () => {
          const soClient = getMockedSoClient();
          const auth = {
            type: 'azure' as const,
            azure_auth_method: 'service_principal' as const,
            tenant_id: 'tenant',
            client_id: 'client',
          };
          const otlpExporter = {
            endpoint: 'https://otel.example.com:4318',
            protocol: 'http/protobuf' as const,
          };
          mockedExtractAndWriteOutputSecrets.mockResolvedValueOnce({
            output: {
              ...newOtlpOutput,
              otlp_exporter: otlpExporter,
              auth,
              secrets: { auth: { azure_client_secret: { id: 'client-secret-id' } } },
            },
          } as any);

          await outputService.create(
            soClient,
            esClientMock,
            {
              ...newOtlpOutput,
              otlp_exporter: otlpExporter,
              auth,
              secrets: { auth: { azure_client_secret: ' my-secret\n' } },
            },
            { id: 'output-test' }
          );

          expect(mockedExtractAndWriteOutputSecrets.mock.lastCall![0].output.secrets).toEqual({
            auth: { azure_client_secret: 'my-secret' },
          });
          expect(soClient.create).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
              auth,
              secrets: { auth: { azure_client_secret: { id: 'client-secret-id' } } },
            }),
            expect.anything()
          );
        });

        it('rejects an Azure authentication with the gRPC protocol', async () => {
          await expect(
            outputService.create(
              getMockedSoClient(),
              esClientMock,
              { ...newOtlpOutput, auth: { type: 'azure', azure_auth_method: 'managed_identity' } },
              { id: 'output-test' }
            )
          ).rejects.toThrow('auth.type "azure" requires otlp_exporter.protocol "http/protobuf"');
        });

        it('rejects a header that the authentication sets', async () => {
          await expect(
            outputService.create(
              getMockedSoClient(),
              esClientMock,
              {
                ...newOtlpOutput,
                otlp_exporter: { ...newOtlpOutput.otlp_exporter, headers: { 'X-Api-Key': 'v' } },
                auth: { type: 'custom_header', name: 'x-api-key' },
                secrets: { auth: { credential: 'my-key' } },
              },
              { id: 'output-test' }
            )
          ).rejects.toThrow('otlp_exporter.headers cannot contain the "X-Api-Key" header');
        });

        it('rejects an authentication for the managed OTLP endpoint of a preconfigured output', async () => {
          mockedAppContextService.getCloud.mockReturnValue({
            managedOtlp: { url: 'managed-otlp.ingest.elastic.cloud' },
          } as any);
          try {
            await expect(
              outputService.create(
                getMockedSoClient(),
                esClientMock,
                {
                  ...newOtlpOutput,
                  otlp_exporter: {
                    endpoint: 'managed-otlp.ingest.elastic.cloud:443',
                    protocol: 'grpc',
                  },
                  auth: { type: 'auth_header', scheme: 'api_key' },
                  secrets: { auth: { credential: 'my-key' } },
                },
                { id: 'output-test', fromPreconfiguration: true }
              )
            ).rejects.toThrow('auth cannot be set for an output that sends data to the managed');
          } finally {
            mockedAppContextService.getCloud.mockReturnValue({} as any);
          }
        });

        it('rejects a reference to a secret instead of a credential', async () => {
          await expect(
            outputService.create(
              getMockedSoClient(),
              esClientMock,
              {
                ...newOtlpOutput,
                auth: { type: 'auth_header', scheme: 'api_key' },
                secrets: { auth: { credential: { id: 'another-secret-id' } } },
              },
              { id: 'output-test' }
            )
          ).rejects.toThrow(
            'secrets.auth.credential must be a new value, or the reference to the credential of this output'
          );
        });

        it('trims the credential', async () => {
          await outputService.create(
            getMockedSoClient(),
            esClientMock,
            {
              ...newOtlpOutput,
              auth: { type: 'auth_header', scheme: 'api_key' },
              secrets: { auth: { credential: ' my-key\n' } },
            },
            { id: 'output-test' }
          );

          expect(mockedExtractAndWriteOutputSecrets.mock.lastCall![0].output).toEqual(
            expect.objectContaining({ secrets: { auth: { credential: 'my-key' } } })
          );
        });

        it('rejects an authentication when secret storage is disabled', async () => {
          mockedIsOutputSecretStorageEnabled.mockResolvedValue(false);

          await expect(
            outputService.create(
              getMockedSoClient(),
              esClientMock,
              {
                ...newOtlpOutput,
                auth: { type: 'auth_header', scheme: 'api_key' },
                secrets: { auth: { credential: 'my-key' } },
              },
              { id: 'output-test' }
            )
          ).rejects.toThrow('requires secret storage to be enabled');
        });
      });

      describe('TLS secrets', () => {
        const newOtlpOutput = {
          is_default: false,
          is_default_monitoring: false,
          name: 'OTLP with TLS',
          type: 'otlp' as const,
          otlp_exporter: { endpoint: 'https://otel.example.com:4317', protocol: 'grpc' as const },
        };

        it.each([
          ['key_pem', { key_pem: 'my-key-pem' }],
          ['tpm.owner_auth', { tpm: { owner_auth: 'my-owner-auth' } }],
          ['tpm.auth', { tpm: { auth: 'my-auth' } }],
        ])('rejects %s when secret storage is disabled', async (_name, tls) => {
          mockedIsOutputSecretStorageEnabled.mockResolvedValue(false);

          await expect(
            outputService.create(
              getMockedSoClient(),
              esClientMock,
              { ...newOtlpOutput, secrets: { otlp_exporter: { tls } } },
              { id: 'output-test' }
            )
          ).rejects.toThrow(
            'secrets.otlp_exporter.tls of an OTLP output requires secret storage to be enabled'
          );
        });

        it('accepts TLS settings without secrets when secret storage is disabled', async () => {
          mockedIsOutputSecretStorageEnabled.mockResolvedValue(false);
          const soClient = getMockedSoClient();

          await outputService.create(
            soClient,
            esClientMock,
            {
              ...newOtlpOutput,
              otlp_exporter: { ...newOtlpOutput.otlp_exporter, tls: { ca_pem: 'my-ca' } },
            },
            { id: 'output-test' }
          );

          expect(soClient.create).toHaveBeenCalled();
        });

        it('rejects a private key in the client certificate, which is stored in plain text', async () => {
          await expect(
            outputService.create(
              getMockedSoClient(),
              esClientMock,
              {
                ...newOtlpOutput,
                otlp_exporter: {
                  ...newOtlpOutput.otlp_exporter,
                  tls: {
                    cert_pem:
                      '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n-----BEGIN PRIVATE KEY-----\nMIIE\n-----END PRIVATE KEY-----',
                  },
                },
              },
              { id: 'output-test' }
            )
          ).rejects.toThrow('otlp_exporter.tls.cert_pem cannot contain a private key');
        });

        it('accepts TLS secrets when secret storage is enabled', async () => {
          mockedIsOutputSecretStorageEnabled.mockResolvedValue(true);
          const soClient = getMockedSoClient();

          await outputService.create(
            soClient,
            esClientMock,
            { ...newOtlpOutput, secrets: { otlp_exporter: { tls: { key_pem: 'my-key-pem' } } } },
            { id: 'output-test' }
          );

          expect(soClient.create).toHaveBeenCalled();
        });
      });

      it('should always write tls secrets as fleet-secret refs regardless of storage state', async () => {
        const soClient = getMockedSoClient();
        mockedAgentPolicyService.list.mockResolvedValue({ items: [] } as any);
        mockedPackagePolicyService.list.mockResolvedValue({ items: [] } as any);
        mockedExtractAndWriteOutputSecrets.mockResolvedValueOnce({
          output: {
            is_default: false,
            is_default_monitoring: false,
            name: 'Test OTLP secrets',
            type: 'otlp',
            otlp_exporter: { endpoint: 'https://otel.example.com:4317', protocol: 'grpc' },
            secrets: {
              otlp_exporter: {
                tls: {
                  key_pem: { id: 'key-pem-secret-id' },
                  tpm: {
                    owner_auth: { id: 'owner-auth-secret-id' },
                    auth: { id: 'auth-secret-id' },
                  },
                },
              },
            },
          },
        } as any);

        await outputService.create(
          soClient,
          esClientMock,
          {
            is_default: false,
            is_default_monitoring: false,
            name: 'Test OTLP secrets',
            type: 'otlp',
            otlp_exporter: {
              endpoint: 'https://otel.example.com:4317',
              protocol: 'grpc',
            },
            secrets: {
              otlp_exporter: {
                tls: {
                  key_pem: 'my-key-pem',
                  tpm: { owner_auth: 'my-owner-auth', auth: 'my-auth' },
                },
              },
            },
          },
          { id: 'output-test' }
        );

        expect(soClient.create).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({
            type: 'otlp',
            secrets: {
              otlp_exporter: {
                tls: {
                  key_pem: { id: 'key-pem-secret-id' },
                  tpm: {
                    owner_auth: { id: 'owner-auth-secret-id' },
                    auth: { id: 'auth-secret-id' },
                  },
                },
              },
            },
          }),
          expect.anything()
        );
        expect(soClient.create).not.toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({ otlp_exporter_secrets: expect.anything() }),
          expect.anything()
        );
      });

      describe('managed OTLP endpoint is unsupported', () => {
        const MANAGED_HOST = 'managed-otlp.ingest.elastic.cloud';
        const unsupportedError = 'The managed OTLP endpoint is currently unsupported';

        beforeEach(() => {
          mockedAppContextService.getCloud.mockReturnValue({
            managedOtlp: { url: `https://${MANAGED_HOST}` },
          } as any);
          mockedAgentPolicyService.list.mockResolvedValue({ items: [] } as any);
          mockedPackagePolicyService.list.mockResolvedValue({ items: [] } as any);
        });

        afterEach(() => {
          mockedAppContextService.getCloud.mockReturnValue({} as any);
        });

        const createOtlp = (
          otlp_exporter: Record<string, unknown>,
          options: { fromPreconfiguration?: boolean } = {}
        ) =>
          outputService.create(
            getMockedSoClient(),
            esClientMock,
            {
              is_default: false,
              is_default_monitoring: false,
              name: 'OTLP',
              type: 'otlp',
              otlp_exporter,
            } as any,
            { id: 'output-test', ...options }
          );

        it.each([
          ['with a port', `${MANAGED_HOST}:443`],
          ['with a scheme and a port', `https://${MANAGED_HOST}:443`],
        ])('rejects the managed endpoint as the gRPC endpoint %s', async (_name, endpoint) => {
          await expect(createOtlp({ endpoint, protocol: 'grpc' })).rejects.toThrow(
            unsupportedError
          );
        });

        it('rejects the managed endpoint as the HTTP endpoint', async () => {
          await expect(
            createOtlp({ endpoint: `https://${MANAGED_HOST}:443`, protocol: 'http/protobuf' })
          ).rejects.toThrow(unsupportedError);
        });

        it.each(['traces_endpoint', 'metrics_endpoint', 'logs_endpoint', 'profiles_endpoint'])(
          'rejects the managed endpoint as the %s of an HTTP output',
          async (field) => {
            await expect(
              createOtlp({
                endpoint: 'https://gateway.example.com:4318',
                protocol: 'http/protobuf',
                [field]: `https://${MANAGED_HOST}/v1/signal`,
              })
            ).rejects.toThrow(unsupportedError);
          }
        );

        it('allows an external endpoint, also with signal endpoints', async () => {
          await expect(
            createOtlp({
              endpoint: 'https://gateway.example.com:4318',
              protocol: 'http/protobuf',
              traces_endpoint: 'https://other.example.com:4318/v1/traces',
            })
          ).resolves.toBeDefined();
        });

        it('rejects the managed endpoint when the request only claims to be preconfigured', async () => {
          await expect(
            outputService.create(
              getMockedSoClient(),
              esClientMock,
              {
                is_default: false,
                is_default_monitoring: false,
                is_preconfigured: true,
                name: 'OTLP',
                type: 'otlp',
                otlp_exporter: { endpoint: `${MANAGED_HOST}:443`, protocol: 'grpc' },
              } as any,
              { id: 'output-test' }
            )
          ).rejects.toThrow(unsupportedError);
        });

        it('allows the managed endpoint in a preconfigured output', async () => {
          await expect(
            createOtlp(
              { endpoint: `${MANAGED_HOST}:443`, protocol: 'grpc' },
              { fromPreconfiguration: true }
            )
          ).resolves.toBeDefined();
        });

        it('allows the managed endpoint when the internal setting allows it', async () => {
          mockedAppContextService.getConfig.mockReturnValue({
            internal: { allowOtlpManagedEndpoint: true },
          } as any);
          try {
            await expect(
              createOtlp({ endpoint: `${MANAGED_HOST}:443`, protocol: 'grpc' })
            ).resolves.toBeDefined();
          } finally {
            mockedAppContextService.getConfig.mockReset();
          }
        });

        it('allows any endpoint when there is no managed OTLP endpoint', async () => {
          mockedAppContextService.getCloud.mockReturnValue({} as any);

          await expect(
            createOtlp({ endpoint: `${MANAGED_HOST}:443`, protocol: 'grpc' })
          ).resolves.toBeDefined();
        });
      });

      describe('managed OTLP endpoint defaults', () => {
        const MANAGED_HOST = 'managed-otlp.ingest.elastic.cloud';

        beforeEach(() => {
          mockedAppContextService.getCloud.mockReturnValue({
            managedOtlp: { url: MANAGED_HOST },
          } as any);
          mockedAgentPolicyService.list.mockResolvedValue({ items: [] } as any);
          mockedPackagePolicyService.list.mockResolvedValue({ items: [] } as any);
        });

        afterEach(() => {
          mockedAppContextService.getCloud.mockReturnValue({} as any);
        });

        it('applies recommended sending_queue defaults when none is provided', async () => {
          const soClient = getMockedSoClient();

          await outputService.create(
            soClient,
            esClientMock,
            {
              is_default: false,
              is_default_monitoring: false,
              name: 'Managed OTLP',
              type: 'otlp',
              otlp_exporter: { endpoint: MANAGED_HOST, protocol: 'grpc' },
            },
            { id: 'output-test', fromPreconfiguration: true }
          );

          expect(soClient.create).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
              otlp_exporter: expect.objectContaining({
                sending_queue: expect.objectContaining({
                  enabled: true,
                  sizer: 'bytes',
                  queue_size: 50_000_000,
                  block_on_overflow: true,
                  batch: expect.objectContaining({
                    flush_timeout: '1s',
                    min_size: 1_000_000,
                    max_size: 4_000_000,
                  }),
                }),
              }),
            }),
            expect.anything()
          );
        });

        it('merges user-provided sending_queue over defaults', async () => {
          const soClient = getMockedSoClient();

          await outputService.create(
            soClient,
            esClientMock,
            {
              is_default: false,
              is_default_monitoring: false,
              name: 'Managed OTLP custom queue',
              type: 'otlp',
              otlp_exporter: {
                endpoint: MANAGED_HOST,
                protocol: 'grpc',
                sending_queue: { enabled: false, queue_size: 10_000_000 },
              },
            },
            { id: 'output-test', fromPreconfiguration: true }
          );

          expect(soClient.create).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
              otlp_exporter: expect.objectContaining({
                sending_queue: expect.objectContaining({
                  enabled: false, // user wins
                  queue_size: 10_000_000, // user wins
                  sizer: 'bytes', // from defaults
                  block_on_overflow: true, // from defaults
                }),
              }),
            }),
            expect.anything()
          );
        });

        it('does not apply defaults when sending_queue is explicitly null', async () => {
          const soClient = getMockedSoClient();

          await outputService.create(
            soClient,
            esClientMock,
            {
              is_default: false,
              is_default_monitoring: false,
              name: 'Managed OTLP no queue',
              type: 'otlp',
              otlp_exporter: {
                endpoint: MANAGED_HOST,
                protocol: 'grpc',
                sending_queue: null,
              },
            },
            { id: 'output-test', fromPreconfiguration: true }
          );

          expect(soClient.create).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
              otlp_exporter: expect.objectContaining({ sending_queue: null }),
            }),
            expect.anything()
          );
        });

        it('rejects a sending queue whose sizes the collector rejects', async () => {
          await expect(
            outputService.create(
              getMockedSoClient(),
              esClientMock,
              {
                is_default: false,
                is_default_monitoring: false,
                name: 'OTLP batch too big',
                type: 'otlp',
                otlp_exporter: {
                  endpoint: 'my-own-collector.example.com:4317',
                  protocol: 'grpc',
                  sending_queue: { sizer: 'items', queue_size: 100, batch: { sizer: 'items' } },
                },
              },
              { id: 'output-test' }
            )
          ).rejects.toThrow(
            /min_size \(8192\) can not be more than sending_queue.queue_size \(100\)/
          );
        });

        it('does not apply defaults for a non-managed OTLP endpoint', async () => {
          const soClient = getMockedSoClient();

          await outputService.create(
            soClient,
            esClientMock,
            {
              is_default: false,
              is_default_monitoring: false,
              name: 'Non-managed OTLP',
              type: 'otlp',
              otlp_exporter: {
                endpoint: 'my-own-collector.example.com:4317',
                protocol: 'grpc',
              },
            },
            { id: 'output-test' }
          );

          expect(soClient.create).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
              otlp_exporter: expect.not.objectContaining({
                sending_queue: expect.anything(),
              }),
            }),
            expect.anything()
          );
        });

        it('deep-merges a partial nested batch over defaults, preserving batch.sizer', async () => {
          const soClient = getMockedSoClient();

          await outputService.create(
            soClient,
            esClientMock,
            {
              is_default: false,
              is_default_monitoring: false,
              name: 'Managed OTLP partial batch',
              type: 'otlp',
              otlp_exporter: {
                endpoint: MANAGED_HOST,
                protocol: 'grpc',
                sending_queue: { batch: { max_size: 2_000_000 } },
              },
            },
            { id: 'output-test', fromPreconfiguration: true }
          );

          expect(soClient.create).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
              otlp_exporter: expect.objectContaining({
                sending_queue: expect.objectContaining({
                  sizer: 'bytes', // top-level default preserved
                  batch: expect.objectContaining({
                    max_size: 2_000_000, // user value wins
                    flush_timeout: '1s', // nested default preserved
                    min_size: 1_000_000, // nested default preserved
                    // nested sizer preserved; otelcol own default is 'items' so this matters
                    sizer: 'bytes',
                  }),
                }),
              }),
            }),
            expect.anything()
          );
        });

        it('preserves sending_queue.batch: null to disable batching when explicitly set', async () => {
          const soClient = getMockedSoClient();

          await outputService.create(
            soClient,
            esClientMock,
            {
              is_default: false,
              is_default_monitoring: false,
              name: 'Managed OTLP null batch',
              type: 'otlp',
              otlp_exporter: {
                endpoint: MANAGED_HOST,
                protocol: 'grpc',
                sending_queue: { batch: null },
              },
            },
            { id: 'output-test', fromPreconfiguration: true }
          );

          expect(soClient.create).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
              otlp_exporter: expect.objectContaining({
                sending_queue: expect.objectContaining({ batch: null }),
              }),
            }),
            expect.anything()
          );
        });
      });

      it.each([
        {
          flag: 'is_default',
          input: { is_default: true, is_default_monitoring: false },
          expectedError: 'An OTLP output cannot be the default data output.',
        },
        {
          flag: 'is_default_monitoring',
          input: { is_default: false, is_default_monitoring: true },
          expectedError: 'An OTLP output cannot be the default monitoring output.',
        },
      ])(
        'should throw when creating an OTLP output with $flag: true',
        async ({ input, expectedError }) => {
          const soClient = getMockedSoClient();
          await expect(
            outputService.create(soClient, esClientMock, {
              ...input,
              name: 'Test OTLP',
              type: 'otlp',
              otlp_exporter: { endpoint: 'https://otel.example.com:4317', protocol: 'grpc' },
            })
          ).rejects.toThrow(expectedError);
        }
      );

      it.each([
        {
          flag: 'is_default',
          input: { is_default: true, is_default_monitoring: false },
          defaultOutputOption: { defaultOutputId: 'existing-default-output' },
          expectedWarning: 'An OTLP output cannot be the default data output.',
          previousDefaultId: 'existing-default-output',
          unsetKey: 'is_default' as const,
        },
        {
          flag: 'is_default_monitoring',
          input: { is_default: false, is_default_monitoring: true },
          defaultOutputOption: { defaultOutputMonitoringId: 'existing-default-monitoring-output' },
          expectedWarning: 'An OTLP output cannot be the default monitoring output.',
          previousDefaultId: 'existing-default-monitoring-output',
          unsetKey: 'is_default_monitoring' as const,
        },
      ])(
        'sanitizes $flag for preconfigured OTLP create and preserves the existing default',
        async ({ input, defaultOutputOption, expectedWarning, previousDefaultId, unsetKey }) => {
          const soClient = getMockedSoClient(defaultOutputOption);

          await outputService.create(
            soClient,
            esClientMock,
            {
              ...input,
              name: 'Preconfigured OTLP',
              type: 'otlp',
              otlp_exporter: { endpoint: 'https://otel.example.com:4317', protocol: 'grpc' },
            },
            { fromPreconfiguration: true }
          );

          expect(mockedLogger.warn).toHaveBeenCalledWith(expect.stringContaining(expectedWarning));
          // The prior default must not have been unset — _updateDefaultOutput fires soClient.update
          expect(soClient.update).not.toHaveBeenCalledWith(
            expect.anything(),
            outputIdToUuid(previousDefaultId),
            expect.objectContaining({ [unsetKey]: false }),
            expect.anything()
          );
        }
      );
    });

    it('should throw FleetError when given an invalid id', async () => {
      const soClient = getMockedSoClient();

      await expect(
        outputService.create(
          soClient,
          esClientMock,
          { is_default: false, is_default_monitoring: false, name: 'Test', type: 'elasticsearch' },
          { id: '../bad-id' }
        )
      ).rejects.toThrow('id is not valid');
    });
  });

  describe('serverless validation', () => {
    const DEFAULT_HOST = 'http://elasticsearch:9200';
    const PRIVATE_HOST = 'https://abc.es.private.us-east-1.aws.elastic.cloud';
    let savedEsoImpl: ((...args: any[]) => any) | undefined;

    beforeEach(() => {
      mockedAppContextService.getCloud.mockReturnValue({ isServerlessEnabled: true } as any);
      mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
        canEncrypt: true,
      } as any);
      savedEsoImpl = esoClientMock.getDecryptedAsInternalUser.getMockImplementation();
      esoClientMock.getDecryptedAsInternalUser.mockImplementation(async (type, id) => {
        if (id === outputIdToUuid(SERVERLESS_DEFAULT_OUTPUT_ID)) {
          return mockOutputSO(SERVERLESS_DEFAULT_OUTPUT_ID, {
            type: 'elasticsearch',
            hosts: [DEFAULT_HOST],
          });
        }
        if (id === outputIdToUuid(SERVERLESS_PRIVATE_OUTPUT_ID)) {
          return mockOutputSO(SERVERLESS_PRIVATE_OUTPUT_ID, {
            type: 'elasticsearch',
            hosts: [PRIVATE_HOST],
          });
        }
        if (id === outputIdToUuid('existing-default-output')) {
          return mockOutputSO('existing-default-output', {
            type: 'elasticsearch',
            hosts: [DEFAULT_HOST],
          });
        }
        return savedEsoImpl!(type, id);
      });
    });

    afterEach(() => {
      mockedAppContextService.getCloud.mockReset();
      if (savedEsoImpl) {
        esoClientMock.getDecryptedAsInternalUser.mockImplementation(savedEsoImpl);
      }
    });

    function makeSoClientWithServerlessOutputs({
      privateExists = true,
    }: { privateExists?: boolean } = {}) {
      const soClient = getMockedSoClient();
      const handleId = async (id: string) => {
        if (id === outputIdToUuid(SERVERLESS_DEFAULT_OUTPUT_ID)) {
          return mockOutputSO(SERVERLESS_DEFAULT_OUTPUT_ID, {
            type: 'elasticsearch',
            hosts: [DEFAULT_HOST],
          });
        }
        if (id === outputIdToUuid(SERVERLESS_PRIVATE_OUTPUT_ID)) {
          if (!privateExists) {
            throw SavedObjectsErrorHelpers.createGenericNotFoundError(
              'output',
              SERVERLESS_PRIVATE_OUTPUT_ID
            );
          }
          return mockOutputSO(SERVERLESS_PRIVATE_OUTPUT_ID, {
            type: 'elasticsearch',
            hosts: [PRIVATE_HOST],
          });
        }
        return mockOutputSO('existing-default-output', {
          type: 'elasticsearch',
          hosts: [DEFAULT_HOST],
        });
      };
      soClient.get.mockImplementation(async (_type: string, id: string) => handleId(id));
      esoClientMock.getDecryptedAsInternalUser.mockImplementation(async (_type, id) =>
        handleId(id)
      );
      return soClient;
    }

    it('rejects create when elasticsearch hosts differ from default in serverless', async () => {
      const soClient = makeSoClientWithServerlessOutputs();
      await expect(
        outputService.create(soClient, esClientMock, {
          is_default: false,
          is_default_monitoring: false,
          name: 'Test',
          type: 'elasticsearch',
          hosts: ['http://localhost:8080'],
        })
      ).rejects.toThrow(
        `Elasticsearch output host must have default URL in serverless: ${DEFAULT_HOST}`
      );
    });

    it('allows create when elasticsearch hosts match default in serverless', async () => {
      const soClient = makeSoClientWithServerlessOutputs();
      await expect(
        outputService.create(soClient, esClientMock, {
          is_default: false,
          is_default_monitoring: false,
          name: 'Test',
          type: 'elasticsearch',
          hosts: [DEFAULT_HOST],
        })
      ).resolves.toBeDefined();
    });

    it('rejects update when elasticsearch hosts differ from default in serverless', async () => {
      const soClient = makeSoClientWithServerlessOutputs();
      await expect(
        outputService.update(soClient, esClientMock, 'existing-default-output', {
          hosts: ['http://localhost:8080'],
        })
      ).rejects.toThrow(
        `Elasticsearch output host must have default URL in serverless: ${DEFAULT_HOST}`
      );
    });

    describe('private endpoint (PrivateLink) validation', () => {
      it('rejects create when elasticsearch hosts match private endpoint in serverless (non-preconfigured output)', async () => {
        const soClient = makeSoClientWithServerlessOutputs();
        await expect(
          outputService.create(soClient, esClientMock, {
            is_default: false,
            is_default_monitoring: false,
            name: 'Test',
            type: 'elasticsearch',
            hosts: [PRIVATE_HOST],
          })
        ).rejects.toThrow(
          `Elasticsearch output host must have default URL in serverless: ${DEFAULT_HOST}`
        );
      });

      it('rejects create when hosts use the private URL and private endpoint SO is absent', async () => {
        const soClient = makeSoClientWithServerlessOutputs({ privateExists: false });
        await expect(
          outputService.create(soClient, esClientMock, {
            is_default: false,
            is_default_monitoring: false,
            name: 'Test',
            type: 'elasticsearch',
            hosts: [PRIVATE_HOST],
          })
        ).rejects.toThrow(
          `Elasticsearch output host must have default URL in serverless: ${DEFAULT_HOST}`
        );
      });

      it('rejects update when hosts match private endpoint but output is not the preconfigured private output', async () => {
        const soClient = makeSoClientWithServerlessOutputs();
        await expect(
          outputService.update(soClient, esClientMock, 'existing-default-output', {
            hosts: [PRIVATE_HOST],
          })
        ).rejects.toThrow(
          `Elasticsearch output host must have default URL in serverless: ${DEFAULT_HOST}`
        );
      });

      it('allows update when hosts match private endpoint and output is the preconfigured private output', async () => {
        const soClient = makeSoClientWithServerlessOutputs();
        await outputService.update(soClient, esClientMock, SERVERLESS_PRIVATE_OUTPUT_ID, {
          hosts: [PRIVATE_HOST],
        });
        expect(mockedLogger.debug).toHaveBeenCalledWith(
          `Updated output ${SERVERLESS_PRIVATE_OUTPUT_ID}`
        );
      });

      describe('allow_edit enforcement on the preconfigured private output', () => {
        // Helper: a variant of makeSoClientWithServerlessOutputs where the private output
        // is is_preconfigured: true with the parity allow_edit list.
        function makeSoClientWithPreconfiguredPrivateOutput() {
          const soClient = getMockedSoClient();
          const handleId = async (id: string) => {
            if (id === outputIdToUuid(SERVERLESS_DEFAULT_OUTPUT_ID)) {
              return mockOutputSO(SERVERLESS_DEFAULT_OUTPUT_ID, {
                type: 'elasticsearch',
                hosts: [DEFAULT_HOST],
                is_preconfigured: true,
              });
            }
            if (id === outputIdToUuid(SERVERLESS_PRIVATE_OUTPUT_ID)) {
              return mockOutputSO(SERVERLESS_PRIVATE_OUTPUT_ID, {
                type: 'elasticsearch',
                hosts: [PRIVATE_HOST],
                is_preconfigured: true,
                allow_edit: [
                  'is_default',
                  'is_default_monitoring',
                  'shipper',
                  'config_yaml',
                  'preset',
                  'write_to_logs_streams',
                ],
              });
            }
            return mockOutputSO('existing-default-output', {
              type: 'elasticsearch',
              hosts: [DEFAULT_HOST],
            });
          };
          soClient.get.mockImplementation(async (_type: string, id: string) => handleId(id));
          esoClientMock.getDecryptedAsInternalUser.mockImplementation(async (_type, id) =>
            handleId(id)
          );
          return soClient;
        }

        it('allows updating preset on the preconfigured private output', async () => {
          const soClient = makeSoClientWithPreconfiguredPrivateOutput();
          // update() returns void — we just verify it does not throw
          await expect(
            outputService.update(soClient, esClientMock, SERVERLESS_PRIVATE_OUTPUT_ID, {
              preset: 'throughput',
            })
          ).resolves.not.toThrow();
        });

        it('rejects updating hosts on the preconfigured private output', async () => {
          const soClient = makeSoClientWithPreconfiguredPrivateOutput();
          await expect(
            outputService.update(soClient, esClientMock, SERVERLESS_PRIVATE_OUTPUT_ID, {
              // Different host — must be rejected even though it matches the private URL pattern
              hosts: ['https://attacker.example.com'],
            })
          ).rejects.toThrow(/cannot be updated outside of kibana config file/);
        });

        it('rejects updating allow_edit itself on the preconfigured private output', async () => {
          const soClient = makeSoClientWithPreconfiguredPrivateOutput();
          await expect(
            outputService.update(soClient, esClientMock, SERVERLESS_PRIVATE_OUTPUT_ID, {
              // Attempting self-escalation: include allow_edit in the payload so
              // _validateFieldsAreEditable would check it against allowEditFields.
              // 'allow_edit' is not in the list, and the old/new values differ.
              allow_edit: ['hosts', 'ssl', 'preset'] as any,
            })
          ).rejects.toThrow(/cannot be updated outside of kibana config file/);
        });
      });
    });
  });
  describe('input validation', () => {
    it('rejects create when both ssl.key and secrets.ssl.key are provided for elasticsearch output', async () => {
      mockedAppContextService.getCloud.mockReturnValue({ isServerlessEnabled: false } as any);
      const soClient = getMockedSoClient();
      await expect(
        outputService.create(soClient, esClientMock, {
          is_default: false,
          is_default_monitoring: false,
          name: 'Test',
          type: 'elasticsearch',
          ssl: { key: 'plaintext-key' } as any,
          secrets: { ssl: { key: 'secret-key' } },
        })
      ).rejects.toThrow('Cannot specify both ssl.key and secrets.ssl.key');
    });

    it('rejects create when both ssl.key and secrets.ssl.key are provided for remote_elasticsearch output', async () => {
      mockedAppContextService.getCloud.mockReturnValue({ isServerlessEnabled: false } as any);
      const soClient = getMockedSoClient();
      await expect(
        outputService.create(soClient, esClientMock, {
          is_default: false,
          is_default_monitoring: false,
          name: 'Test',
          type: 'remote_elasticsearch',
          ssl: { key: 'plaintext-key' } as any,
          secrets: { ssl: { key: 'secret-key' } },
        })
      ).rejects.toThrow('Cannot specify both ssl.key and secrets.ssl.key');
    });

    it('rejects create when both service_token and secrets.service_token are provided for remote_elasticsearch output', async () => {
      mockedAppContextService.getCloud.mockReturnValue({ isServerlessEnabled: false } as any);
      const soClient = getMockedSoClient();
      await expect(
        outputService.create(soClient, esClientMock, {
          is_default: false,
          is_default_monitoring: false,
          name: 'Test',
          type: 'remote_elasticsearch',
          service_token: 'token1',
          secrets: { service_token: 'token2' },
        })
      ).rejects.toThrow('Cannot specify both service_token and secrets.service_token');
    });

    it('rejects create when ssl.certificate_authorities contains a path with whitespace', async () => {
      mockedAppContextService.getCloud.mockReturnValue({ isServerlessEnabled: false } as any);
      const soClient = getMockedSoClient();
      await expect(
        outputService.create(soClient, esClientMock, {
          is_default: false,
          is_default_monitoring: false,
          name: 'Test',
          type: 'elasticsearch',
          ssl: { certificate_authorities: ['/path with spaces/ca.pem'] } as any,
        })
      ).rejects.toThrow('SSL certificate path cannot contain whitespace');
    });

    it('rejects create when ssl.certificate is a path with whitespace', async () => {
      mockedAppContextService.getCloud.mockReturnValue({ isServerlessEnabled: false } as any);
      const soClient = getMockedSoClient();
      await expect(
        outputService.create(soClient, esClientMock, {
          is_default: false,
          is_default_monitoring: false,
          name: 'Test',
          type: 'logstash',
          hosts: ['0.0.0.0:5044'],
          ssl: { certificate: '/path with spaces/cert.pem' } as any,
        })
      ).rejects.toThrow('SSL certificate path cannot contain whitespace');
    });

    it('rejects create when ssl.key is a path with whitespace', async () => {
      mockedAppContextService.getCloud.mockReturnValue({ isServerlessEnabled: false } as any);
      const soClient = getMockedSoClient();
      await expect(
        outputService.create(soClient, esClientMock, {
          is_default: false,
          is_default_monitoring: false,
          name: 'Test',
          type: 'logstash',
          hosts: ['0.0.0.0:5044'],
          ssl: { key: '/path with spaces/key.pem' } as any,
        })
      ).rejects.toThrow('SSL certificate path cannot contain whitespace');
    });

    it('rejects create when secrets.ssl.key is a string path with whitespace', async () => {
      mockedAppContextService.getCloud.mockReturnValue({ isServerlessEnabled: false } as any);
      const soClient = getMockedSoClient();
      await expect(
        outputService.create(soClient, esClientMock, {
          is_default: false,
          is_default_monitoring: false,
          name: 'Test',
          type: 'logstash',
          hosts: ['0.0.0.0:5044'],
          secrets: { ssl: { key: '/path with spaces/key.pem' } } as any,
        })
      ).rejects.toThrow('SSL certificate path cannot contain whitespace');
    });

    it('does not apply ssl path validation when secrets.ssl.key is a { id } secret reference', async () => {
      mockedAppContextService.getCloud.mockReturnValue({ isServerlessEnabled: false } as any);
      const soClient = getMockedSoClient();
      // { id } SOSecret references must be skipped by the path validator — they are not file paths.
      await outputService.update(soClient, esClientMock, 'existing-logstash-output', {
        secrets: { ssl: { key: { id: 'wnES3pUBqsj3cVixODPG' } } } as any,
      });
      expect(soClient.update).toHaveBeenCalled();
    });

    it('rejects update when ssl.certificate_authorities contains a path with whitespace', async () => {
      mockedAppContextService.getCloud.mockReturnValue({ isServerlessEnabled: false } as any);
      const soClient = getMockedSoClient();
      await expect(
        outputService.update(soClient, esClientMock, 'existing-logstash-output', {
          ssl: { certificate_authorities: ['/path with spaces/ca.pem'] } as any,
        })
      ).rejects.toThrow('SSL certificate path cannot contain whitespace');
    });

    it('rejects update when ssl.certificate is a path with whitespace', async () => {
      mockedAppContextService.getCloud.mockReturnValue({ isServerlessEnabled: false } as any);
      const soClient = getMockedSoClient();
      await expect(
        outputService.update(soClient, esClientMock, 'existing-logstash-output', {
          ssl: { certificate: '/path with spaces/cert.pem' } as any,
        })
      ).rejects.toThrow('SSL certificate path cannot contain whitespace');
    });

    it('rejects update when ssl.key is a path with whitespace', async () => {
      mockedAppContextService.getCloud.mockReturnValue({ isServerlessEnabled: false } as any);
      const soClient = getMockedSoClient();
      await expect(
        outputService.update(soClient, esClientMock, 'existing-logstash-output', {
          ssl: { key: '/path with spaces/key.pem' } as any,
        })
      ).rejects.toThrow('SSL certificate path cannot contain whitespace');
    });

    it('rejects update when secrets.ssl.key is a string path with whitespace', async () => {
      mockedAppContextService.getCloud.mockReturnValue({ isServerlessEnabled: false } as any);
      const soClient = getMockedSoClient();
      await expect(
        outputService.update(soClient, esClientMock, 'existing-logstash-output', {
          secrets: { ssl: { key: '/path with spaces/key.pem' } } as any,
        })
      ).rejects.toThrow('SSL certificate path cannot contain whitespace');
    });

    it('rejects create when both password and secrets.password are provided for kafka output', async () => {
      mockedAppContextService.getCloud.mockReturnValue({ isServerlessEnabled: false } as any);
      const soClient = getMockedSoClient();
      await expect(
        outputService.create(soClient, esClientMock, {
          is_default: false,
          is_default_monitoring: false,
          name: 'Test',
          type: 'kafka',
          hosts: ['localhost:9092'],
          password: 'plaintext-password',
          secrets: { password: 'secret-password' },
        })
      ).rejects.toThrow('Cannot specify both password and secrets.password');
    });

    it('rejects update when both ssl.key and secrets.ssl.key are provided', async () => {
      mockedAppContextService.getCloud.mockReturnValue({ isServerlessEnabled: false } as any);
      const soClient = getMockedSoClient();
      await expect(
        outputService.update(soClient, esClientMock, 'existing-logstash-output', {
          ssl: { key: 'plaintext-key' } as any,
          secrets: { ssl: { key: 'secret-key' } },
        })
      ).rejects.toThrow('Cannot specify both ssl.key and secrets.ssl.key');
    });

    it('rejects update when both password and secrets.password are provided for kafka output', async () => {
      mockedAppContextService.getCloud.mockReturnValue({ isServerlessEnabled: false } as any);
      const soClient = getMockedSoClient();
      await expect(
        outputService.update(soClient, esClientMock, 'existing-kafka-output', {
          password: 'plaintext-password',
          secrets: { password: 'secret-password' },
        })
      ).rejects.toThrow('Cannot specify both password and secrets.password');
    });

    it('rejects update when both service_token and secrets.service_token are provided for remote_elasticsearch output', async () => {
      mockedAppContextService.getCloud.mockReturnValue({ isServerlessEnabled: false } as any);
      const soClient = getMockedSoClient();
      await expect(
        outputService.update(soClient, esClientMock, 'existing-remote-es-output', {
          service_token: 'token1',
          secrets: { service_token: 'token2' },
        })
      ).rejects.toThrow('Cannot specify both service_token and secrets.service_token');
    });

    it('bypasses ssl path validation for preconfigured create and logs a warning', async () => {
      mockedAppContextService.getCloud.mockReturnValue({ isServerlessEnabled: false } as any);
      mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
        canEncrypt: true,
      } as any);
      const soClient = getMockedSoClient();

      await outputService.create(
        soClient,
        esClientMock,
        {
          is_default: false,
          is_default_monitoring: false,
          name: 'Preconfigured logstash',
          type: 'logstash',
          hosts: ['0.0.0.0:5044'],
          ssl: { certificate: '/path with spaces/cert.pem' } as any,
        },
        { fromPreconfiguration: true }
      );

      expect(mockedLogger.warn).toHaveBeenCalledWith(
        expect.stringContaining('Preconfigured output failed validation')
      );
      expect(soClient.create).toHaveBeenCalled();
    });

    it('bypasses ssl path validation for preconfigured update and logs a warning', async () => {
      mockedAppContextService.getCloud.mockReturnValue({ isServerlessEnabled: false } as any);
      const soClient = getMockedSoClient();

      await outputService.update(
        soClient,
        esClientMock,
        'existing-preconfigured-logstash-output',
        { ssl: { certificate: '/path with spaces/cert.pem' } } as any,
        { fromPreconfiguration: true }
      );

      expect(mockedLogger.warn).toHaveBeenCalledWith(
        expect.stringContaining('Preconfigured output failed validation')
      );
      expect(soClient.update).toHaveBeenCalled();
    });
  });

  describe('update', () => {
    it('should update existing default output when updating an output to become the default output', async () => {
      const soClient = getMockedSoClient({
        defaultOutputId: 'existing-default-output',
      });
      mockedPackagePolicyService.list.mockResolvedValue({ items: [] } as any);

      await outputService.update(soClient, esClientMock, 'output-test', {
        is_default: true,
      });

      expect(soClient.update).toHaveBeenCalledTimes(2);
      expect(soClient.update).toHaveBeenCalledWith(
        expect.anything(),
        outputIdToUuid('output-test'),
        {
          is_default: true,
        }
      );
      expect(soClient.update).toHaveBeenCalledWith(
        expect.anything(),
        outputIdToUuid('existing-default-output'),
        { is_default: false }
      );
    });

    it('should not update existing default output when the output is already the default one', async () => {
      const soClient = getMockedSoClient({
        defaultOutputId: 'existing-default-output',
      });
      mockedPackagePolicyService.list.mockResolvedValue({ items: [] } as any);

      await outputService.update(soClient, esClientMock, 'existing-default-output', {
        is_default: true,
        name: 'Test',
      });

      expect(soClient.update).toHaveBeenCalledTimes(1);
      expect(soClient.update).toHaveBeenCalledWith(
        expect.anything(),
        outputIdToUuid('existing-default-output'),
        { is_default: true, name: 'Test' }
      );
    });

    it('should not set default output to false when the output is already the default one', async () => {
      const soClient = getMockedSoClient({
        defaultOutputId: 'existing-default-and-default-monitoring-output',
      });

      await expect(
        outputService.update(
          soClient,
          esClientMock,
          'existing-default-and-default-monitoring-output',
          {
            is_default: false,
            name: 'Test',
          }
        )
      ).rejects.toThrow(
        `Default output existing-default-and-default-monitoring-output cannot be set to is_default=false or is_default_monitoring=false manually. Make another output the default first.`
      );
    });

    it('should not set default monitoring output to false when the output is already the default one', async () => {
      const soClient = getMockedSoClient({
        defaultOutputId: 'existing-default-and-default-monitoring-output',
      });

      await expect(
        outputService.update(
          soClient,
          esClientMock,
          'existing-default-and-default-monitoring-output',
          {
            is_default_monitoring: false,
            name: 'Test',
          }
        )
      ).rejects.toThrow(
        `Default output existing-default-and-default-monitoring-output cannot be set to is_default=false or is_default_monitoring=false manually. Make another output the default first.`
      );
    });

    it('should update existing default monitoring output when updating an output to become the default monitoring output', async () => {
      const soClient = getMockedSoClient({
        defaultOutputMonitoringId: 'existing-default-monitoring-output',
      });

      await outputService.update(soClient, esClientMock, 'output-test', {
        is_default_monitoring: true,
      });

      expect(soClient.update).toHaveBeenCalledTimes(2);
      expect(soClient.update).toHaveBeenCalledWith(
        expect.anything(),
        outputIdToUuid('output-test'),
        {
          is_default_monitoring: true,
        }
      );
      expect(soClient.update).toHaveBeenCalledWith(
        expect.anything(),
        outputIdToUuid('existing-default-monitoring-output'),
        { is_default_monitoring: false }
      );
    });

    // With preconfigured outputs
    it('Do not allow to update a preconfigured output outside from preconfiguration', async () => {
      const soClient = getMockedSoClient();
      await expect(
        outputService.update(soClient, esClientMock, 'existing-preconfigured-default-output', {
          config_yaml: 'test: 123',
        })
      ).rejects.toThrow(
        'Preconfigured output existing-preconfigured-default-output config_yaml cannot be updated outside of kibana config file.'
      );
    });

    it('should allow to update write_to_logs_streams field in preconfigured output outside from preconfiguration if allow_edits is set', async () => {
      const soClient = getMockedSoClient();
      await outputService.update(
        soClient,
        esClientMock,
        'existing-preconfigured-default-output-allow-edit-write-to-logs-streams',
        {
          write_to_logs_streams: true,
          ssl: { certificate: '', certificate_authorities: [] },
        }
      );
      expect(soClient.update).toHaveBeenCalled();
    });

    it('Allow to update a preconfigured output from preconfiguration', async () => {
      const soClient = getMockedSoClient();
      await outputService.update(
        soClient,
        esClientMock,
        'existing-preconfigured-default-output',
        {
          config_yaml: '',
        },
        {
          fromPreconfiguration: true,
        }
      );

      expect(soClient.update).toHaveBeenCalled();
    });

    it('Allow to update preconfigured output allowed to edit field from preconfiguration', async () => {
      const soClient = getMockedSoClient();
      mockedPackagePolicyService.list.mockResolvedValue({ items: [] } as any);
      await outputService.update(
        soClient,
        esClientMock,
        'existing-preconfigured-default-output-allow-edit-name',
        {
          name: 'test 123',
        },
        {
          fromPreconfiguration: false,
        }
      );

      expect(soClient.update).toHaveBeenCalled();
    });

    it('Should throw when an existing preconfigured default output and updating an output to become the default one outside of preconfiguration', async () => {
      const soClient = getMockedSoClient({
        defaultOutputId: 'existing-preconfigured-default-output',
      });
      mockedPackagePolicyService.list.mockResolvedValue({ items: [] } as any);
      mockedAgentPolicyService.list.mockResolvedValue({ items: [] } as any);

      await expect(
        outputService.update(soClient, esClientMock, 'output-test', {
          is_default: true,
          is_default_monitoring: false,
          name: 'Test',
          type: 'elasticsearch',
        })
      ).rejects.toThrow(
        `Preconfigured output existing-preconfigured-default-output is_default cannot be updated outside of kibana config file.`
      );
    });

    it('Should update existing default preconfigured monitoring output when updating an output to become the default one from preconfiguration', async () => {
      const soClient = getMockedSoClient({
        defaultOutputId: 'existing-default-output',
      });
      mockedPackagePolicyService.list.mockResolvedValue({ items: [] } as any);

      await outputService.update(
        soClient,
        esClientMock,
        'output-test',
        {
          is_default: true,
          is_default_monitoring: false,
          name: 'Test',
          type: 'elasticsearch',
        },
        { fromPreconfiguration: true }
      );

      expect(soClient.update).toHaveBeenCalledTimes(2);
      expect(soClient.update).toHaveBeenCalledWith(
        expect.anything(),
        outputIdToUuid('existing-default-output'),
        { is_default: false }
      );
    });

    // With ES output
    it('Should delete Logstash specific fields if the output type change to ES', async () => {
      const soClient = getMockedSoClient({});
      mockedAgentPolicyService.list.mockResolvedValue({
        items: [{}],
      } as unknown as ReturnType<typeof mockedAgentPolicyService.list>);
      mockedAgentPolicyService.hasAPMIntegration.mockReturnValue(false);
      mockedPackagePolicyService.list.mockResolvedValue({ items: [] } as any);

      await outputService.update(soClient, esClientMock, 'existing-logstash-output', {
        type: 'elasticsearch',
        hosts: ['http://test:4343'],
      });

      expect(soClient.update).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
        type: 'elasticsearch',
        hosts: ['http://test:4343'],
        preset: 'balanced',
      });
    });

    it('Should delete Kafka specific fields if the output type change to ES', async () => {
      const soClient = getMockedSoClient({});
      mockedAgentPolicyService.list.mockResolvedValue({
        items: [{}],
      } as unknown as ReturnType<typeof mockedAgentPolicyService.list>);
      mockedAgentPolicyService.hasAPMIntegration.mockReturnValue(false);
      mockedPackagePolicyService.list.mockResolvedValue({ items: [] } as any);

      await outputService.update(soClient, esClientMock, 'existing-kafka-output', {
        type: 'elasticsearch',
        hosts: ['http://test:4343'],
      });

      expect(soClient.update).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
        type: 'elasticsearch',
        hosts: ['http://test:4343'],
        auth_type: null,
        connection_type: null,
        broker_timeout: null,
        required_acks: null,
        client_id: null,
        compression: null,
        compression_level: null,
        hash: null,
        key: null,
        partition: null,
        password: null,
        random: null,
        round_robin: null,
        sasl: null,
        oauth2: null,
        kerberos: null,
        ssl: null,
        timeout: null,
        topic: null,
        headers: null,
        username: null,
        version: null,
        preset: 'balanced',
      });
    });

    it('should recompute preset when config_yaml is included in a same-type elasticsearch update', async () => {
      const soClient = getMockedSoClient({});

      await outputService.update(soClient, esClientMock, 'existing-es-output', {
        config_yaml: 'logging.level: warning',
      });

      // config_yaml !== undefined triggers recompute even without a type change (item 1 fix).
      // No explicit `type` in the update data proves mergedType is resolved from the stored output (item 4).
      expect(soClient.update).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        expect.objectContaining({ config_yaml: 'logging.level: warning', preset: 'balanced' })
      );
    });

    it('should not add a preset when config_yaml is absent from a partial elasticsearch update', async () => {
      const soClient = getMockedSoClient({});

      await outputService.update(soClient, esClientMock, 'existing-es-output', {
        name: 'Renamed ES',
      });

      // Preset must not be computed when config_yaml is absent — doing so would clobber a
      // stored 'custom' preset with 'balanced' on any innocuous rename.
      expect(soClient.update).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
        type: 'elasticsearch',
        name: 'Renamed ES',
      });
    });

    it('should clear proxy_id when updating a kafka output that has proxy_id set', async () => {
      const soClient = getMockedSoClient({});
      mockedAgentPolicyService.list.mockResolvedValue({
        items: [{}],
      } as unknown as ReturnType<typeof mockedAgentPolicyService.list>);
      mockedAgentPolicyService.hasAPMIntegration.mockReturnValue(false);
      mockedPackagePolicyService.list.mockResolvedValue({ items: [] } as any);

      await outputService.update(soClient, esClientMock, 'existing-kafka-output', {
        proxy_id: 'proxy-1',
        name: 'updated kafka',
      });

      expect(soClient.update).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        expect.objectContaining({ proxy_id: null })
      );
    });

    describe('kafka output with Kerberos authentication', () => {
      const kerberosUpdate = (fields: Record<string, unknown> = {}) =>
        ({
          auth_type: 'kerberos',
          kerberos: {
            auth_type: 'password',
            config_path: '/etc/krb5.conf',
            username: 'kafka',
            realm: 'EXAMPLE.COM',
          },
          secrets: { kerberos: { password: { id: 'secret-id' } } },
          ...fields,
        }) as any;

      beforeEach(() => {
        mockedCheckKafkaKerberosAllowed.mockClear();
        mockedExtractAndUpdateOutputSecrets.mockReset();
        mockedAgentPolicyService.list.mockResolvedValue({
          items: [{}],
        } as unknown as ReturnType<typeof mockedAgentPolicyService.list>);
        mockedAgentPolicyService.hasAPMIntegration.mockReturnValue(false);
        mockedPackagePolicyService.list.mockResolvedValue({ items: [] } as any);
        mockedIsOutputSecretStorageEnabled.mockResolvedValue(true);
        mockedExtractAndUpdateOutputSecrets.mockImplementation(
          async ({ outputUpdate }) =>
            ({ outputUpdate, secretReferences: [], secretsToDelete: [] }) as any
        );
      });

      it('should switch the output to Kerberos, clearing the credentials, the sasl mechanism and OAuth2', async () => {
        const soClient = getMockedSoClient({});

        await outputService.update(
          soClient,
          esClientMock,
          'existing-kafka-output',
          kerberosUpdate()
        );

        expect(mockedCheckKafkaKerberosAllowed).toHaveBeenCalledWith(
          esClientMock,
          soClient,
          expect.objectContaining({ kerberos: expect.any(Object) })
        );
        expect(soClient.update).toHaveBeenCalledWith(
          expect.anything(),
          expect.anything(),
          expect.objectContaining({
            auth_type: 'kerberos',
            kerberos: {
              auth_type: 'password',
              config_path: '/etc/krb5.conf',
              username: 'kafka',
              realm: 'EXAMPLE.COM',
            },
            username: null,
            password: null,
            sasl: null,
            oauth2: null,
          })
        );
      });

      it('should not update the output when Kerberos is not allowed', async () => {
        const soClient = getMockedSoClient({});
        mockedCheckKafkaKerberosAllowed.mockResolvedValueOnce({
          result: false,
          error: 'Kerberos authentication of Kafka outputs is not enabled',
        });

        await expect(
          outputService.update(soClient, esClientMock, 'existing-kafka-output', kerberosUpdate())
        ).rejects.toThrow('Kerberos authentication of Kafka outputs is not enabled');
        expect(soClient.update).not.toHaveBeenCalled();
      });

      describe('updates that would leave the output without what Kerberos needs', () => {
        const passwordKerberos = {
          auth_type: 'password',
          config_path: '/etc/krb5.conf',
          username: 'kafka',
          realm: 'EXAMPLE.COM',
        };

        it('should not take an update that names Kerberos but leaves out the password for an unchanged output', async () => {
          const soClient = getMockedSoClient({});

          // the password secret would be deleted, leaving an output the agent cannot use
          await expect(
            outputService.update(
              soClient,
              esClientMock,
              'existing-kafka-kerberos-password-output',
              {
                auth_type: 'kerberos',
                kerberos: passwordKerberos,
              } as any
            )
          ).rejects.toThrow('secrets.kerberos.password is required');
          expect(soClient.update).not.toHaveBeenCalled();
        });

        it('should keep an update that sends the saved password reference back', async () => {
          const soClient = getMockedSoClient({});

          await outputService.update(
            soClient,
            esClientMock,
            'existing-kafka-kerberos-password-output',
            {
              auth_type: 'kerberos',
              kerberos: passwordKerberos,
              secrets: { kerberos: { password: { id: 'saved-password-id' } } },
            } as any
          );

          expect(soClient.update).toHaveBeenCalled();
        });

        it('should validate a partial update with the saved authentication type', async () => {
          const soClient = getMockedSoClient({});

          // no auth_type in the update: the saved output uses Kerberos, so the settings are checked
          await expect(
            outputService.update(soClient, esClientMock, 'existing-kafka-kerberos-keytab-output', {
              kerberos: passwordKerberos,
            } as any)
          ).rejects.toThrow('secrets.kerberos.password is required');
          expect(soClient.update).not.toHaveBeenCalled();
        });
      });

      describe('output set up before Kerberos had settings, e.g. in the advanced YAML', () => {
        it('should be saved when an update keeps its Kerberos authentication as it is', async () => {
          const soClient = getMockedSoClient({});

          // what the form sends when only the hosts change: the auth type is always part of it
          await outputService.update(
            soClient,
            esClientMock,
            'existing-kafka-kerberos-legacy-output',
            {
              name: 'updated kafka',
              hosts: ['kafka2.example.com:9092'],
              auth_type: 'kerberos',
            } as any
          );

          expect(mockedCheckKafkaKerberosAllowed).not.toHaveBeenCalled();
          expect(soClient.update).toHaveBeenCalled();
        });

        it('should still require the settings when the update changes to Kerberos', async () => {
          const soClient = getMockedSoClient({});

          await expect(
            outputService.update(soClient, esClientMock, 'existing-kafka-output', {
              name: 'updated kafka',
              auth_type: 'kerberos',
            } as any)
          ).rejects.toThrow('kerberos is required when auth_type is kerberos');
        });
      });

      it('should clear the kerberos settings and secrets when the output stops using Kerberos', async () => {
        const soClient = getMockedSoClient({});

        await outputService.update(soClient, esClientMock, 'existing-kafka-output', {
          ...kerberosUpdate(),
          auth_type: 'ssl',
        });

        expect(soClient.update).toHaveBeenCalledWith(
          expect.anything(),
          expect.anything(),
          expect.objectContaining({ auth_type: 'ssl', kerberos: null })
        );
        expect(mockedExtractAndUpdateOutputSecrets.mock.calls[0][0].outputUpdate.secrets).toEqual(
          {}
        );
      });
    });

    describe('kafka output with OAuth2 authentication', () => {
      const oauth2Update = (fields: Record<string, unknown> = {}) =>
        ({
          auth_type: 'oauth2',
          oauth2: {
            client_id: 'my-client',
            token_url: 'https://idp.example.com/oauth2/token',
          },
          secrets: { oauth2: { client_secret: { id: 'secret-id' } } },
          ...fields,
        }) as any;

      beforeEach(() => {
        mockedCheckKafkaOAuth2Allowed.mockClear();
        mockedExtractAndUpdateOutputSecrets.mockReset();
        mockedAgentPolicyService.list.mockResolvedValue({
          items: [{}],
        } as unknown as ReturnType<typeof mockedAgentPolicyService.list>);
        mockedAgentPolicyService.hasAPMIntegration.mockReturnValue(false);
        mockedPackagePolicyService.list.mockResolvedValue({ items: [] } as any);
        mockedIsOutputSecretStorageEnabled.mockResolvedValue(true);
        mockedExtractAndUpdateOutputSecrets.mockImplementation(
          async ({ outputUpdate }) =>
            ({ outputUpdate, secretReferences: [], secretsToDelete: [] }) as any
        );
      });

      it('should switch the output to OAuth2, clearing the credentials and the sasl mechanism', async () => {
        const soClient = getMockedSoClient({});

        await outputService.update(soClient, esClientMock, 'existing-kafka-output', oauth2Update());

        expect(mockedCheckKafkaOAuth2Allowed).toHaveBeenCalledWith(esClientMock, soClient);
        expect(soClient.update).toHaveBeenCalledWith(
          expect.anything(),
          expect.anything(),
          expect.objectContaining({
            auth_type: 'oauth2',
            oauth2: { client_id: 'my-client', token_url: 'https://idp.example.com/oauth2/token' },
            username: null,
            password: null,
            sasl: null,
          })
        );
      });

      it('should not update the output when OAuth2 is not allowed', async () => {
        const soClient = getMockedSoClient({});
        mockedCheckKafkaOAuth2Allowed.mockResolvedValueOnce({
          result: false,
          error:
            'OAuth2 authentication of Kafka outputs requires all Fleet Servers to be on version 9.6.0 or later.',
        });

        await expect(
          outputService.update(soClient, esClientMock, 'existing-kafka-output', oauth2Update())
        ).rejects.toThrow('requires all Fleet Servers to be on version 9.6.0 or later');
        expect(soClient.update).not.toHaveBeenCalled();
      });

      it('should not check an update that does not use OAuth2', async () => {
        const soClient = getMockedSoClient({});

        await outputService.update(soClient, esClientMock, 'existing-kafka-output', {
          name: 'updated kafka',
        });

        expect(mockedCheckKafkaOAuth2Allowed).not.toHaveBeenCalled();
      });

      it('should clear the oauth2 settings when the output stops using OAuth2', async () => {
        const soClient = getMockedSoClient({});

        await outputService.update(soClient, esClientMock, 'existing-kafka-output', {
          auth_type: 'ssl',
          oauth2: { client_id: 'my-client', token_url: 'https://idp.example.com/oauth2/token' },
          secrets: { oauth2: { client_secret: { id: 'secret-id' } } },
        } as any);

        expect(soClient.update).toHaveBeenCalledWith(
          expect.anything(),
          expect.anything(),
          expect.objectContaining({ auth_type: 'ssl', oauth2: null })
        );
        // the secrets of the previous authentication method are not kept
        expect(mockedExtractAndUpdateOutputSecrets.mock.calls[0][0].outputUpdate.secrets).toEqual(
          {}
        );
      });

      describe('secrets of the OAuth2 authentication method that are no longer used', () => {
        const savedOAuth2Output = 'existing-kafka-oauth2-output';
        const oauth2 = {
          client_id: 'my-client',
          token_url: 'https://idp.example.com/oauth2/token',
        };

        it('should remove the reference of the secret when the output stops using OAuth2', async () => {
          const soClient = getMockedSoClient({});

          await outputService.update(soClient, esClientMock, savedOAuth2Output, {
            auth_type: 'ssl',
          } as any);

          // the saved object update merges objects: an explicit null removes the reference
          expect(soClient.update).toHaveBeenCalledWith(
            expect.anything(),
            expect.anything(),
            expect.objectContaining({
              secrets: { oauth2: { client_secret: null } },
            })
          );
        });

        it('should remove the reference of the secret of the grant the output stops using', async () => {
          const soClient = getMockedSoClient({});

          await outputService.update(soClient, esClientMock, savedOAuth2Output, {
            auth_type: 'oauth2',
            oauth2: { ...oauth2, grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer' },
            secrets: { oauth2: { client_certificate_key: 'PRIVATE KEY' } },
          } as any);

          const [, , attributes] = soClient.update.mock.calls[0] as any;
          expect(attributes.secrets.oauth2.client_secret).toBeNull();
          expect(attributes.secrets.oauth2.client_certificate_key).toBeDefined();
          expect(attributes.secrets.oauth2.client_certificate_key).not.toBeNull();
        });

        it('should keep the reference of a secret that is sent back', async () => {
          const soClient = getMockedSoClient({});

          await outputService.update(soClient, esClientMock, savedOAuth2Output, {
            name: 'renamed',
            auth_type: 'oauth2',
            oauth2,
            secrets: { oauth2: { client_secret: { id: 'saved-secret-id' } } },
          } as any);

          const [, , attributes] = soClient.update.mock.calls[0] as any;
          expect(attributes.secrets.oauth2.client_secret).toEqual({ id: 'saved-secret-id' });
        });

        it('should remove the reference of the secret when the output stops being a Kafka output', async () => {
          const soClient = getMockedSoClient({});

          await outputService.update(soClient, esClientMock, savedOAuth2Output, {
            type: 'logstash',
            hosts: ['test:4343'],
          } as any);

          expect(soClient.update).toHaveBeenCalledWith(
            expect.anything(),
            expect.anything(),
            expect.objectContaining({ secrets: { oauth2: { client_secret: null } } })
          );
        });

        it('should keep the OAuth2 settings and the secret when the update does not name an auth type', async () => {
          const soClient = getMockedSoClient({});

          await outputService.update(soClient, esClientMock, savedOAuth2Output, {
            type: 'kafka',
            name: 'renamed',
          } as any);

          const [, , attributes] = soClient.update.mock.calls[0] as any;
          expect(attributes.name).toEqual('renamed');
          expect(attributes.oauth2).toEqual(oauth2);
          expect(attributes.secrets.oauth2.client_secret).toEqual({ id: 'saved-secret-id' });
          expect(attributes.auth_type).toBeUndefined();
          // the secret is not deleted
          expect(mockedExtractAndUpdateOutputSecrets.mock.calls[0][0].outputUpdate.secrets).toEqual(
            { oauth2: { client_secret: { id: 'saved-secret-id' } } }
          );
        });

        it('should remove the OAuth2 settings that are no longer sent, as the update merges objects', async () => {
          const soClient = getMockedSoClient({});

          // the verification is not skipped anymore, there are no scopes anymore
          await outputService.update(soClient, esClientMock, 'existing-kafka-oauth2-tls-output', {
            auth_type: 'oauth2',
            oauth2: { ...oauth2, tls: { ca_file: '/ca.pem' } },
            secrets: { oauth2: { client_secret: { id: 'saved-secret-id' } } },
          } as any);

          const [, , attributes] = soClient.update.mock.calls[0] as any;
          expect(attributes.oauth2).toEqual({
            ...oauth2,
            scopes: null,
            tls: { ca_file: '/ca.pem', insecure_skip_verify: null },
          });
        });

        it('should not add nulls to the OAuth2 settings when nothing is removed', async () => {
          const soClient = getMockedSoClient({});

          await outputService.update(soClient, esClientMock, savedOAuth2Output, {
            auth_type: 'oauth2',
            oauth2: { ...oauth2, scopes: ['read'] },
            secrets: { oauth2: { client_secret: { id: 'saved-secret-id' } } },
          } as any);

          const [, , attributes] = soClient.update.mock.calls[0] as any;
          expect(attributes.oauth2).toEqual({ ...oauth2, scopes: ['read'] });
        });

        describe('when OAuth2 is not allowed, e.g. the feature flag is off', () => {
          beforeEach(() => {
            mockedCheckKafkaOAuth2Allowed.mockResolvedValue({
              result: false,
              error: 'OAuth2 authentication of Kafka outputs is not enabled',
            });
          });

          it('should allow an ordinary edit of an output that uses OAuth2', async () => {
            const soClient = getMockedSoClient({});

            // what the form sends: the saved settings and the saved secret reference
            await outputService.update(soClient, esClientMock, savedOAuth2Output, {
              name: 'renamed',
              type: 'kafka',
              auth_type: 'oauth2',
              oauth2,
              secrets: { oauth2: { client_secret: { id: 'saved-secret-id' } } },
            } as any);

            expect(mockedCheckKafkaOAuth2Allowed).not.toHaveBeenCalled();
            expect(soClient.update).toHaveBeenCalled();
          });

          it('should allow an update that does not touch the authentication', async () => {
            const soClient = getMockedSoClient({});

            await outputService.update(soClient, esClientMock, savedOAuth2Output, {
              type: 'kafka',
              name: 'renamed',
            } as any);

            expect(mockedCheckKafkaOAuth2Allowed).not.toHaveBeenCalled();
            expect(soClient.update).toHaveBeenCalled();
          });

          it('should not allow to change the OAuth2 settings', async () => {
            const soClient = getMockedSoClient({});

            await expect(
              outputService.update(soClient, esClientMock, savedOAuth2Output, {
                auth_type: 'oauth2',
                oauth2: { ...oauth2, client_id: 'another-client' },
                secrets: { oauth2: { client_secret: { id: 'saved-secret-id' } } },
              } as any)
            ).rejects.toThrow('OAuth2 authentication of Kafka outputs is not enabled');
            expect(soClient.update).not.toHaveBeenCalled();
          });

          it('should not allow to replace the secret', async () => {
            const soClient = getMockedSoClient({});

            await expect(
              outputService.update(soClient, esClientMock, savedOAuth2Output, {
                auth_type: 'oauth2',
                oauth2,
                secrets: { oauth2: { client_secret: 'a new secret' } },
              } as any)
            ).rejects.toThrow('OAuth2 authentication of Kafka outputs is not enabled');
          });

          it('should not allow to switch another output to OAuth2', async () => {
            const soClient = getMockedSoClient({});

            await expect(
              outputService.update(soClient, esClientMock, 'existing-kafka-output', {
                auth_type: 'oauth2',
                oauth2,
                secrets: { oauth2: { client_secret: 'a secret' } },
              } as any)
            ).rejects.toThrow('OAuth2 authentication of Kafka outputs is not enabled');
          });

          it('should still allow an output to stop using OAuth2', async () => {
            const soClient = getMockedSoClient({});

            await outputService.update(soClient, esClientMock, savedOAuth2Output, {
              type: 'kafka',
              name: 'kafka',
              auth_type: 'ssl',
            } as any);

            expect(soClient.update).toHaveBeenCalled();
          });
        });

        it('should not add secrets to the update of an output that has none', async () => {
          const soClient = getMockedSoClient({});

          await outputService.update(soClient, esClientMock, 'existing-kafka-output', {
            name: 'updated kafka',
          });

          const [, , attributes] = soClient.update.mock.calls[0] as any;
          expect(attributes.secrets).toBeUndefined();
        });
      });

      it('should remove the oauth2 settings when the output stops being a Kafka output', async () => {
        const soClient = getMockedSoClient({});

        await outputService.update(soClient, esClientMock, 'existing-kafka-output', {
          type: 'logstash',
          hosts: ['test:4343'],
        } as any);

        expect(soClient.update).toHaveBeenCalledWith(
          expect.anything(),
          expect.anything(),
          expect.objectContaining({ oauth2: null })
        );
      });
    });

    // With logstash output
    it('Should work if you try to make that output the default output and no policies using default output has APM integration', async () => {
      const soClient = getMockedSoClient({});
      mockedAgentPolicyService.list.mockResolvedValue({
        items: [{}],
      } as unknown as ReturnType<typeof mockedAgentPolicyService.list>);
      mockedAgentPolicyService.hasAPMIntegration.mockReturnValue(false);
      mockedPackagePolicyService.list.mockResolvedValue({ items: [] } as any);

      await outputService.update(soClient, esClientMock, 'existing-logstash-output', {
        is_default: true,
      });

      expect(soClient.update).toHaveBeenCalled();
    });

    it('Should call update with null fields if', async () => {
      const soClient = getMockedSoClient({});
      mockedAgentPolicyService.list.mockResolvedValue({
        items: [{}],
      } as unknown as ReturnType<typeof mockedAgentPolicyService.list>);
      mockedAgentPolicyService.hasAPMIntegration.mockReturnValue(false);
      mockedPackagePolicyService.list.mockResolvedValue({ items: [] } as any);

      await outputService.update(soClient, esClientMock, 'existing-logstash-output', {
        is_default: true,
        ca_sha256: null,
        ca_trusted_fingerprint: null,
        config_yaml: null,
        ssl: null,
      });

      expect(soClient.update).toHaveBeenCalled();
      expect(soClient.update).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
        is_default: true,
        ca_sha256: null,
        ca_trusted_fingerprint: null,
        config_yaml: null,
        ssl: null,
        type: 'logstash',
      });
    });

    it('Should throw if you try to make that output the default output and some policies using default output has APM integration', async () => {
      const soClient = getMockedSoClient({});
      mockedAgentPolicyService.list.mockResolvedValue({
        items: [{}],
      } as unknown as ReturnType<typeof mockedAgentPolicyService.list>);
      mockedAgentPolicyService.hasAPMIntegration.mockReturnValue(true);
      mockedPackagePolicyService.list.mockResolvedValue({ items: [] } as any);

      await expect(
        outputService.update(soClient, esClientMock, 'existing-logstash-output', {
          is_default: true,
        })
      ).rejects.toThrow(`Logstash output cannot be used with APM integration.`);
    });

    it('Should delete ES specific fields if the output type changes to logstash', async () => {
      const soClient = getMockedSoClient({});
      mockedAgentPolicyService.list.mockResolvedValue({
        items: [{}],
      } as unknown as ReturnType<typeof mockedAgentPolicyService.list>);
      mockedPackagePolicyService.list.mockResolvedValue({ items: [] } as any);
      mockedAgentPolicyService.hasAPMIntegration.mockReturnValue(false);
      mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(false);
      mockedAgentPolicyService.hasSyntheticsIntegration.mockReturnValue(false);

      await outputService.update(soClient, esClientMock, 'existing-es-output', {
        type: 'logstash',
        hosts: ['test:4343'],
        write_to_logs_streams: false,
      });

      expect(soClient.update).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
        type: 'logstash',
        hosts: ['test:4343'],
        ca_sha256: null,
        ca_trusted_fingerprint: null,
        otel_disable_beatsauth: null,
        otel_exporter_config_yaml: null,
        write_to_logs_streams: null,
      });
    });

    it('Should delete Kafka specific fields if the output type changes to logstash', async () => {
      const soClient = getMockedSoClient({});
      mockedAgentPolicyService.list.mockResolvedValue({
        items: [{}],
      } as unknown as ReturnType<typeof mockedAgentPolicyService.list>);
      mockedAgentPolicyService.hasAPMIntegration.mockReturnValue(false);
      mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(false);
      mockedPackagePolicyService.list.mockResolvedValue({ items: [] } as any);

      await outputService.update(soClient, esClientMock, 'existing-kafka-output', {
        type: 'logstash',
        hosts: ['test:4343'],
      });

      expect(soClient.update).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
        type: 'logstash',
        hosts: ['test:4343'],
        ca_sha256: null,
        ca_trusted_fingerprint: null,
        auth_type: null,
        connection_type: null,
        broker_timeout: null,
        required_acks: null,
        client_id: null,
        compression: null,
        compression_level: null,
        hash: null,
        ssl: null,
        key: null,
        partition: null,
        password: null,
        random: null,
        round_robin: null,
        sasl: null,
        oauth2: null,
        kerberos: null,
        timeout: null,
        topic: null,
        headers: null,
        username: null,
        version: null,
      });
    });

    it('Should update fleet server policies with data_output_id=default_output_id if a default ES output is changed to logstash', async () => {
      const soClient = getMockedSoClient({
        defaultOutputId: 'output-test',
      });
      mockedAgentPolicyService.list.mockResolvedValue(
        mockedAgentPolicyWithFleetServerResolvedValue
      );
      mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(true);
      mockedPackagePolicyService.list.mockResolvedValue(
        mockedPackagePolicyWithFleetServerResolvedValue
      );

      await outputService.update(soClient, esClientMock, 'output-test', {
        type: 'logstash',
        hosts: ['test:4343'],
        is_default: true,
      });

      expect(soClient.update).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
        type: 'logstash',
        hosts: ['test:4343'],
        is_default: true,
        ca_sha256: null,
        ca_trusted_fingerprint: null,
      });
      expect(mockedAgentPolicyService.update).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        'fleet_server_policy',
        { data_output_id: 'output-test' },
        { force: false }
      );
    });

    it('Should update fleet server policies with data_output_id=default_output_id and force=true if a default ES output is changed to logstash, from preconfiguration', async () => {
      const soClient = getMockedSoClient({
        defaultOutputId: 'output-test',
      });
      mockedAgentPolicyService.list.mockResolvedValue(
        mockedAgentPolicyWithFleetServerResolvedValue
      );
      mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(true);
      mockedPackagePolicyService.list.mockResolvedValue(
        mockedPackagePolicyWithFleetServerResolvedValue
      );

      await outputService.update(
        soClient,
        esClientMock,
        'output-test',
        {
          type: 'logstash',
          hosts: ['test:4343'],
          is_default: true,
        },
        {
          fromPreconfiguration: true,
        }
      );

      expect(soClient.update).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
        type: 'logstash',
        hosts: ['test:4343'],
        is_default: true,
        ca_sha256: null,
        ca_trusted_fingerprint: null,
      });
      expect(mockedAgentPolicyService.update).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        'fleet_server_policy',
        { data_output_id: 'output-test' },
        { force: true }
      );
    });

    it('should update synthetics policies with data_output_id=default_output_id if a default ES output is changed to logstash', async () => {
      const soClient = getMockedSoClient({
        defaultOutputId: 'output-test',
      });
      mockedAgentPolicyService.list.mockResolvedValue(mockedAgentPolicyWithSyntheticsResolvedValue);
      mockedAgentPolicyService.hasSyntheticsIntegration.mockReturnValue(true);
      mockedPackagePolicyService.list.mockResolvedValue(
        mockedPackagePolicyWithSyntheticsResolvedValue
      );

      await outputService.update(soClient, esClientMock, 'output-test', {
        type: 'logstash',
        hosts: ['test:4343'],
        is_default: true,
      });

      expect(soClient.update).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
        type: 'logstash',
        hosts: ['test:4343'],
        is_default: true,
        ca_sha256: null,
        ca_trusted_fingerprint: null,
      });
      expect(mockedAgentPolicyService.update).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        'synthetics_policy',
        { data_output_id: 'output-test' },
        { force: false }
      );
    });

    it('should update synthetics policies with data_output_id=default_output_id and force=true if a default ES output is changed to logstash, from preconfiguration', async () => {
      const soClient = getMockedSoClient({
        defaultOutputId: 'output-test',
      });
      mockedAgentPolicyService.list.mockResolvedValue(mockedAgentPolicyWithSyntheticsResolvedValue);
      mockedAgentPolicyService.hasSyntheticsIntegration.mockReturnValue(true);
      mockedPackagePolicyService.list.mockResolvedValue(
        mockedPackagePolicyWithSyntheticsResolvedValue
      );

      await outputService.update(
        soClient,
        esClientMock,
        'output-test',
        {
          type: 'logstash',
          hosts: ['test:4343'],
          is_default: true,
        },
        {
          fromPreconfiguration: true,
        }
      );

      expect(soClient.update).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
        type: 'logstash',
        hosts: ['test:4343'],
        is_default: true,
        ca_sha256: null,
        ca_trusted_fingerprint: null,
      });
      expect(mockedAgentPolicyService.update).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        'synthetics_policy',
        { data_output_id: 'output-test' },
        { force: true }
      );
    });

    it('should update agentless policies with data_output_id=default_output_id if a default ES output is changed to logstash', async () => {
      const soClient = getMockedSoClient({
        defaultOutputId: 'output-test',
      });
      mockedAgentPolicyService.list.mockResolvedValue(mockedAgentlessPolicyResolvedValue);
      mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(false);
      mockedAgentPolicyService.hasSyntheticsIntegration.mockReturnValue(false);
      mockedFindAgentlessPolicies.mockResolvedValueOnce(
        (await mockedAgentlessPolicyResolvedValue).items
      );

      await outputService.update(soClient, esClientMock, 'output-test', {
        type: 'logstash',
        hosts: ['test:4343'],
        is_default: true,
      });

      expect(soClient.update).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
        type: 'logstash',
        hosts: ['test:4343'],
        is_default: true,
        ca_sha256: null,
        ca_trusted_fingerprint: null,
      });
      expect(mockedAgentPolicyService.update).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        'agentless_policy',
        { data_output_id: 'output-test' },
        { force: false }
      );
    });

    it('should update agentless policies with data_output_id=default_output_id and force=true if a default ES output is changed to logstash, from preconfiguration', async () => {
      const soClient = getMockedSoClient({
        defaultOutputId: 'output-test',
      });
      mockedAgentPolicyService.list.mockResolvedValue(mockedAgentlessPolicyResolvedValue);
      mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(false);
      mockedAgentPolicyService.hasSyntheticsIntegration.mockReturnValue(false);
      mockedFindAgentlessPolicies.mockResolvedValueOnce(
        (await mockedAgentlessPolicyResolvedValue).items
      );

      await outputService.update(
        soClient,
        esClientMock,
        'output-test',
        {
          type: 'logstash',
          hosts: ['test:4343'],
          is_default: true,
        },
        {
          fromPreconfiguration: true,
        }
      );

      expect(soClient.update).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
        type: 'logstash',
        hosts: ['test:4343'],
        is_default: true,
        ca_sha256: null,
        ca_trusted_fingerprint: null,
      });
      expect(mockedAgentPolicyService.update).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        'agentless_policy',
        { data_output_id: 'output-test' },
        { force: true }
      );
    });

    it('Should return an error if trying to change the output to logstash for fleet server policy', async () => {
      const soClient = getMockedSoClient({});
      mockedAgentPolicyService.list.mockResolvedValue(
        mockedAgentPolicyWithFleetServerResolvedValue
      );
      mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(true);
      mockedPackagePolicyService.list.mockResolvedValue(
        mockedPackagePolicyWithFleetServerResolvedValue
      );

      await expect(
        outputService.update(soClient, esClientMock, 'existing-es-output', {
          type: 'logstash',
          hosts: ['test:4343'],
        })
      ).rejects.toThrow(
        'Logstash output cannot be used with Fleet Server integration in fleet server policy. Please create a new Elasticsearch output.'
      );
    });

    it('Should return an error if trying to change the output to logstash for synthetics policy', async () => {
      const soClient = getMockedSoClient({});
      mockedAgentPolicyService.list.mockResolvedValue(mockedAgentPolicyWithSyntheticsResolvedValue);
      mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(false);
      mockedAgentPolicyService.hasSyntheticsIntegration.mockReturnValue(true);
      mockedPackagePolicyService.list.mockResolvedValue(
        mockedPackagePolicyWithSyntheticsResolvedValue
      );

      await expect(
        outputService.update(soClient, esClientMock, 'existing-es-output', {
          type: 'logstash',
          hosts: ['test:4343'],
        })
      ).rejects.toThrow(
        'Logstash output cannot be used with Synthetics integration in synthetics policy. Please create a new Elasticsearch output.'
      );
    });

    it('Should return an error if trying to change the output to logstash for agentless policy', async () => {
      const soClient = getMockedSoClient({});
      mockedAgentPolicyService.list.mockResolvedValue(mockedAgentlessPolicyResolvedValue);
      mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(false);
      mockedAgentPolicyService.hasSyntheticsIntegration.mockReturnValue(false);
      mockedFindAgentlessPolicies.mockResolvedValueOnce(
        (await mockedAgentlessPolicyResolvedValue).items
      );
      await expect(
        outputService.update(soClient, esClientMock, 'existing-es-output', {
          type: 'logstash',
          hosts: ['test:4343'],
        })
      ).rejects.toThrow(
        'Logstash output cannot be used with agentless integration in agentless policy. Please create a new Elasticsearch output.'
      );
    });

    it('should call audit logger', async () => {
      const soClient = getMockedSoClient({ defaultOutputId: 'existing-es-output' });

      await outputService.update(soClient, esClientMock, 'existing-es-output', {
        hosts: ['new-host:443'],
      });

      expect(mockedAuditLoggingService.writeCustomSoAuditLog).toHaveBeenCalledWith({
        action: 'update',
        name: 'Test',
        id: outputIdToUuid('existing-es-output'),
        savedObjectType: OUTPUT_SAVED_OBJECT_TYPE,
      });
    });

    // With Kafka output
    it('Should delete ES specific fields if the output type changes to kafka', async () => {
      const soClient = getMockedSoClient({});
      mockedAgentPolicyService.list.mockResolvedValue({
        items: [{}],
      } as unknown as ReturnType<typeof mockedAgentPolicyService.list>);
      mockedAgentPolicyService.hasAPMIntegration.mockReturnValue(false);
      mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(false);
      mockedAgentPolicyService.hasSyntheticsIntegration.mockReturnValue(false);
      mockedAgentPolicyService.list.mockResolvedValue({
        items: [],
      } as any);

      await outputService.update(soClient, esClientMock, 'existing-es-output', {
        type: 'kafka',
        hosts: ['test:4343'],
      });

      expect(soClient.update).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
        type: 'kafka',
        hosts: ['test:4343'],
        ca_sha256: null,
        ca_trusted_fingerprint: null,
        password: null,
        username: null,
        ssl: null,
        sasl: null,
        oauth2: null,
        kerberos: null,
        broker_timeout: 10,
        required_acks: 1,
        client_id: 'Elastic',
        compression: 'gzip',
        compression_level: 4,
        otel_disable_beatsauth: null,
        otel_exporter_config_yaml: null,
        partition: 'hash',
        timeout: 30,
        version: '1.0.0',
        write_to_logs_streams: null,
        proxy_id: null,
      });
    });

    it('Should delete Logstash specific fields if the output type changes to kafka', async () => {
      const soClient = getMockedSoClient({});
      mockedAgentPolicyService.list.mockResolvedValue({
        items: [{}],
      } as unknown as ReturnType<typeof mockedAgentPolicyService.list>);
      mockedAgentPolicyService.hasAPMIntegration.mockReturnValue(false);
      mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(false);
      mockedAgentPolicyService.list.mockResolvedValue({
        items: [],
      } as any);

      await outputService.update(soClient, esClientMock, 'existing-logstash-output', {
        type: 'kafka',
        hosts: ['test:4343'],
      });

      expect(soClient.update).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
        hosts: ['test:4343'],
        broker_timeout: 10,
        required_acks: 1,
        ca_sha256: null,
        ca_trusted_fingerprint: null,
        password: null,
        username: null,
        ssl: null,
        sasl: null,
        oauth2: null,
        kerberos: null,
        client_id: 'Elastic',
        compression: 'gzip',
        compression_level: 4,
        partition: 'hash',
        timeout: 30,
        type: 'kafka',
        version: '1.0.0',
        proxy_id: null,
      });
    });

    it('Should update fleet server policies with data_output_id=default_output_id if a default ES output is changed to kafka', async () => {
      const soClient = getMockedSoClient({
        defaultOutputId: 'output-test',
      });
      mockedAgentPolicyService.list.mockResolvedValue(
        mockedAgentPolicyWithFleetServerResolvedValue
      );
      mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(true);
      mockedPackagePolicyService.list.mockResolvedValue(
        mockedPackagePolicyWithFleetServerResolvedValue
      );

      await outputService.update(soClient, esClientMock, 'output-test', {
        type: 'kafka',
        hosts: ['test:4343'],
        is_default: true,
      });

      expect(soClient.update).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
        type: 'kafka',
        hosts: ['test:4343'],
        is_default: true,
        ca_sha256: null,
        ca_trusted_fingerprint: null,
        password: null,
        username: null,
        ssl: null,
        sasl: null,
        oauth2: null,
        kerberos: null,
        client_id: 'Elastic',
        compression: 'gzip',
        compression_level: 4,
        partition: 'hash',
        timeout: 30,
        version: '1.0.0',
        broker_timeout: 10,
        required_acks: 1,
        proxy_id: null,
      });
      expect(mockedAgentPolicyService.update).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        'fleet_server_policy',
        { data_output_id: 'output-test' },
        { force: false }
      );
    });

    it('Should update fleet server policies with data_output_id=default_output_id and force=true if a default ES output is changed to kafka, from preconfiguration', async () => {
      const soClient = getMockedSoClient({
        defaultOutputId: 'output-test',
      });
      mockedAgentPolicyService.list.mockResolvedValue(
        mockedAgentPolicyWithFleetServerResolvedValue
      );
      mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(true);
      mockedPackagePolicyService.list.mockResolvedValue(
        mockedPackagePolicyWithFleetServerResolvedValue
      );

      await outputService.update(
        soClient,
        esClientMock,
        'output-test',
        {
          type: 'kafka',
          hosts: ['test:4343'],
          is_default: true,
        },
        {
          fromPreconfiguration: true,
        }
      );

      expect(soClient.update).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
        type: 'kafka',
        hosts: ['test:4343'],
        is_default: true,
        ca_sha256: null,
        ca_trusted_fingerprint: null,
        password: null,
        username: null,
        ssl: null,
        sasl: null,
        oauth2: null,
        kerberos: null,
        client_id: 'Elastic',
        compression: 'gzip',
        compression_level: 4,
        partition: 'hash',
        timeout: 30,
        version: '1.0.0',
        broker_timeout: 10,
        required_acks: 1,
        proxy_id: null,
      });
      expect(mockedAgentPolicyService.update).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        'fleet_server_policy',
        { data_output_id: 'output-test' },
        { force: true }
      );
    });

    it('should update synthetics policies with data_output_id=default_output_id if a default ES output is changed to kafka', async () => {
      const soClient = getMockedSoClient({
        defaultOutputId: 'output-test',
      });
      mockedAgentPolicyService.list.mockResolvedValue(mockedAgentPolicyWithSyntheticsResolvedValue);
      mockedAgentPolicyService.hasSyntheticsIntegration.mockReturnValue(true);
      mockedPackagePolicyService.list.mockResolvedValue(
        mockedPackagePolicyWithSyntheticsResolvedValue
      );

      await outputService.update(soClient, esClientMock, 'output-test', {
        type: 'kafka',
        hosts: ['test:4343'],
        is_default: true,
      });

      expect(soClient.update).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
        type: 'kafka',
        hosts: ['test:4343'],
        is_default: true,
        ca_sha256: null,
        ca_trusted_fingerprint: null,
        password: null,
        username: null,
        ssl: null,
        sasl: null,
        oauth2: null,
        kerberos: null,
        client_id: 'Elastic',
        compression: 'gzip',
        compression_level: 4,
        partition: 'hash',
        timeout: 30,
        version: '1.0.0',
        broker_timeout: 10,
        required_acks: 1,
        proxy_id: null,
      });
      expect(mockedAgentPolicyService.update).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        'synthetics_policy',
        { data_output_id: 'output-test' },
        { force: false }
      );
    });

    it('should update synthetics policies with data_output_id=default_output_id and force=true if a default ES output is changed to kafka, from preconfiguration', async () => {
      const soClient = getMockedSoClient({
        defaultOutputId: 'output-test',
      });
      mockedAgentPolicyService.list.mockResolvedValue(mockedAgentPolicyWithSyntheticsResolvedValue);
      mockedAgentPolicyService.hasSyntheticsIntegration.mockReturnValue(true);
      mockedPackagePolicyService.list.mockResolvedValue(
        mockedPackagePolicyWithSyntheticsResolvedValue
      );

      await outputService.update(
        soClient,
        esClientMock,
        'output-test',
        {
          type: 'kafka',
          hosts: ['test:4343'],
          is_default: true,
        },
        {
          fromPreconfiguration: true,
        }
      );

      expect(soClient.update).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
        type: 'kafka',
        hosts: ['test:4343'],
        is_default: true,
        ca_sha256: null,
        ca_trusted_fingerprint: null,
        password: null,
        username: null,
        ssl: null,
        sasl: null,
        oauth2: null,
        kerberos: null,
        client_id: 'Elastic',
        compression: 'gzip',
        compression_level: 4,
        partition: 'hash',
        timeout: 30,
        version: '1.0.0',
        broker_timeout: 10,
        required_acks: 1,
        proxy_id: null,
      });
      expect(mockedAgentPolicyService.update).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        'synthetics_policy',
        { data_output_id: 'output-test' },
        { force: true }
      );
    });

    it('should update agentless policies with data_output_id=default_output_id if a default ES output is changed to kafka', async () => {
      const soClient = getMockedSoClient({
        defaultOutputId: 'output-test',
      });
      mockedAgentPolicyService.list.mockResolvedValue(mockedAgentlessPolicyResolvedValue);
      mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(false);
      mockedAgentPolicyService.hasSyntheticsIntegration.mockReturnValue(false);
      mockedFindAgentlessPolicies.mockResolvedValueOnce(
        (await mockedAgentlessPolicyResolvedValue).items
      );

      await outputService.update(soClient, esClientMock, 'output-test', {
        type: 'kafka',
        hosts: ['test:4343'],
        is_default: true,
      });

      expect(soClient.update).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
        type: 'kafka',
        hosts: ['test:4343'],
        is_default: true,
        ca_sha256: null,
        ca_trusted_fingerprint: null,
        password: null,
        username: null,
        ssl: null,
        sasl: null,
        oauth2: null,
        kerberos: null,
        client_id: 'Elastic',
        compression: 'gzip',
        compression_level: 4,
        partition: 'hash',
        timeout: 30,
        version: '1.0.0',
        broker_timeout: 10,
        required_acks: 1,
        proxy_id: null,
      });
      expect(mockedAgentPolicyService.update).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        'agentless_policy',
        { data_output_id: 'output-test' },
        { force: false }
      );
    });

    it('should update agentless policies with data_output_id=default_output_id and force=true if a default ES output is changed to kafka, from preconfiguration', async () => {
      const soClient = getMockedSoClient({
        defaultOutputId: 'output-test',
      });
      mockedAgentPolicyService.list.mockResolvedValue(mockedAgentlessPolicyResolvedValue);
      mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(false);
      mockedAgentPolicyService.hasSyntheticsIntegration.mockReturnValue(false);
      mockedFindAgentlessPolicies.mockResolvedValueOnce(
        (await mockedAgentlessPolicyResolvedValue).items
      );

      await outputService.update(
        soClient,
        esClientMock,
        'output-test',
        {
          type: 'kafka',
          hosts: ['test:4343'],
          is_default: true,
        },
        {
          fromPreconfiguration: true,
        }
      );

      expect(soClient.update).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
        type: 'kafka',
        hosts: ['test:4343'],
        is_default: true,
        ca_sha256: null,
        ca_trusted_fingerprint: null,
        password: null,
        username: null,
        ssl: null,
        sasl: null,
        oauth2: null,
        kerberos: null,
        client_id: 'Elastic',
        compression: 'gzip',
        compression_level: 4,
        partition: 'hash',
        timeout: 30,
        version: '1.0.0',
        broker_timeout: 10,
        required_acks: 1,
        proxy_id: null,
      });
      expect(mockedAgentPolicyService.update).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        'agentless_policy',
        { data_output_id: 'output-test' },
        { force: true }
      );
    });

    it('Should return an error if trying to change the output to kafka for agentless policy', async () => {
      const soClient = getMockedSoClient({});
      mockedAgentPolicyService.list.mockResolvedValue(mockedAgentlessPolicyResolvedValue);
      mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(false);
      mockedAgentPolicyService.hasSyntheticsIntegration.mockReturnValue(false);
      mockedFindAgentlessPolicies.mockResolvedValueOnce(
        (await mockedAgentlessPolicyResolvedValue).items
      );
      await expect(
        outputService.update(soClient, esClientMock, 'existing-es-output', {
          type: 'kafka',
          hosts: ['test:4343'],
        })
      ).rejects.toThrow(
        'Kafka output cannot be used with agentless integration in agentless policy. Please create a new Elasticsearch output.'
      );
    });

    // remote ES
    it('should not throw when a remote es output is attempted to be updated as default data output', async () => {
      const soClient = getMockedSoClient({
        defaultOutputId: 'output-test',
      });

      await expect(
        outputService.update(soClient, esClientMock, 'output-test', {
          is_default: true,
          is_default_monitoring: false,
          name: 'Test',
          type: 'remote_elasticsearch',
        })
      ).resolves.not.toThrow();
    });

    it('Should delete service_token if updated remote es output does not have a value', async () => {
      const soClient = getMockedSoClient({});
      mockedAgentPolicyService.list.mockResolvedValue({
        items: [{}],
      } as unknown as ReturnType<typeof mockedAgentPolicyService.list>);
      mockedAgentPolicyService.hasAPMIntegration.mockReturnValue(false);
      mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(false);

      await outputService.update(soClient, esClientMock, 'existing-remote-es-output', {
        type: 'remote_elasticsearch',
      });

      expect(soClient.update).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
        type: 'remote_elasticsearch',
        kibana_api_key: null,
        service_token: null,
      });
    });

    it('should update agentless policies with data_output_id=default_output_id if a default ES output is changed to remote ES', async () => {
      const soClient = getMockedSoClient({
        defaultOutputId: 'output-test',
      });
      mockedAgentPolicyService.list.mockResolvedValue(mockedAgentlessPolicyResolvedValue);
      mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(false);
      mockedAgentPolicyService.hasSyntheticsIntegration.mockReturnValue(false);
      mockedFindAgentlessPolicies.mockResolvedValueOnce(
        (await mockedAgentlessPolicyResolvedValue).items
      );

      await outputService.update(soClient, esClientMock, 'output-test', {
        type: 'remote_elasticsearch',
        is_default: true,
      });

      expect(mockedAgentPolicyService.update).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        'agentless_policy',
        { data_output_id: 'output-test' },
        { force: false }
      );
    });

    it('should update agentless policies with data_output_id=default_output_id and force=true if a default ES output is changed to remote ES, from preconfiguration', async () => {
      const soClient = getMockedSoClient({
        defaultOutputId: 'output-test',
      });
      mockedAgentPolicyService.list.mockResolvedValue(mockedAgentlessPolicyResolvedValue);
      mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(false);
      mockedAgentPolicyService.hasSyntheticsIntegration.mockReturnValue(false);
      mockedFindAgentlessPolicies.mockResolvedValueOnce(
        (await mockedAgentlessPolicyResolvedValue).items
      );

      await outputService.update(
        soClient,
        esClientMock,
        'output-test',
        {
          type: 'remote_elasticsearch',
          is_default: true,
        },
        {
          fromPreconfiguration: true,
        }
      );

      expect(mockedAgentPolicyService.update).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        'agentless_policy',
        { data_output_id: 'output-test' },
        { force: true }
      );
    });

    it('Should return an error if trying to change the output to remote es for agentless policy', async () => {
      const soClient = getMockedSoClient({});
      mockedAgentPolicyService.list.mockResolvedValue(mockedAgentlessPolicyResolvedValue);
      mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(false);
      mockedAgentPolicyService.hasSyntheticsIntegration.mockReturnValue(false);
      mockedFindAgentlessPolicies.mockResolvedValueOnce(
        (await mockedAgentlessPolicyResolvedValue).items
      );
      await expect(
        outputService.update(soClient, esClientMock, 'existing-es-output', {
          type: 'remote_elasticsearch',
        })
      ).rejects.toThrow(
        'Remote_elasticsearch output cannot be used with agentless integration in agentless policy. Please create a new Elasticsearch output.'
      );
    });

    it('Should delete SSL fields if SSL field is null', async () => {
      const soClient = getMockedSoClient({});
      mockedAgentPolicyService.list.mockResolvedValue({
        items: [{}],
      } as unknown as ReturnType<typeof mockedAgentPolicyService.list>);
      mockedAgentPolicyService.hasAPMIntegration.mockReturnValue(false);
      mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(false);
      mockedAgentPolicyService.list.mockResolvedValue({
        items: [],
      } as any);

      await outputService.update(soClient, esClientMock, 'existing-logstash-output-with-ssl', {
        type: 'logstash',
        hosts: ['0.0.0.0'],
        ssl: null,
      });

      expect(soClient.update).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
        type: 'logstash',
        hosts: ['0.0.0.0'],
        ssl: null,
      });
    });

    describe('otlp output', () => {
      beforeEach(() => {
        mockedAgentPolicyService.list.mockResolvedValue({ items: [] } as any);
        mockedPackagePolicyService.list.mockResolvedValue({ items: [] } as any);
        mockedExtractAndUpdateOutputSecrets.mockResolvedValue({
          secretsToDelete: [],
          outputUpdate: {},
        } as any);
        mockedIsOutputSecretStorageEnabled.mockResolvedValue(true);
      });

      it('Should throw if OTLP output type is not enabled on update', async () => {
        const soClient = getMockedSoClient({});
        mockedCheckOtlpOutputAllowed.mockResolvedValueOnce({
          result: false,
          error: 'OTLP output type is not enabled',
        });

        await expect(
          outputService.update(soClient, esClientMock, 'existing-otlp-output', {
            name: 'Updated OTLP',
          })
        ).rejects.toThrow('OTLP output type is not enabled');
      });

      it('Should throw if the Fleet Server version requirement is not met when switching type to OTLP', async () => {
        const soClient = getMockedSoClient({});
        mockedCheckOtlpOutputAllowed.mockResolvedValueOnce({
          result: false,
          error: 'OTLP output requires all Fleet Servers to be on version 9.6.0 or later.',
        });

        await expect(
          outputService.update(soClient, esClientMock, 'existing-es-output', {
            type: 'otlp',
            otlp_exporter: {
              endpoint: 'https://otel.example.com:4317',
              protocol: 'grpc',
            },
          })
        ).rejects.toThrow('9.6.0 or later');
      });

      it('Should throw when changing an output to OTLP type that is used by a policy with non-OTel inputs', async () => {
        const soClient = getMockedSoClient({});
        mockedAgentPolicyService.list.mockResolvedValue({
          items: [{ id: 'mixed-policy', name: 'Mixed Policy' }],
        } as unknown as ReturnType<typeof mockedAgentPolicyService.list>);
        mockedAgentPolicyService.getByIds.mockResolvedValue([]);
        mockedPackagePolicyService.fetchAllItems.mockResolvedValue(
          (async function* () {
            yield [
              {
                policy_ids: ['mixed-policy'],
                inputs: [{ type: 'logfile', enabled: true }],
              } as any,
            ];
          })()
        );

        await expect(
          outputService.update(soClient, esClientMock, 'existing-es-output', {
            type: 'otlp',
            otlp_exporter: { endpoint: 'https://otel.example.com:4317', protocol: 'grpc' },
          })
        ).rejects.toThrow(
          'OTLP output cannot be used with agent policy "Mixed Policy" because it contains non-OTel inputs.'
        );
      });

      it('Should clear beats fields when changing an ES output to OTLP', async () => {
        const soClient = getMockedSoClient({});
        mockedAgentPolicyService.list.mockResolvedValue({
          items: [{ id: 'policy-id' }],
        } as unknown as ReturnType<typeof mockedAgentPolicyService.list>);
        mockedAgentPolicyService.getByIds.mockResolvedValue([]);
        mockedAgentPolicyService.hasAPMIntegration.mockReturnValue(false);
        mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(false);
        mockedAgentPolicyService.hasSyntheticsIntegration.mockReturnValue(false);

        await outputService.update(soClient, esClientMock, 'existing-es-output', {
          type: 'otlp',
          otlp_exporter: {
            endpoint: 'https://otel.example.com:4317',
            protocol: 'grpc',
          },
        });

        expect(soClient.update).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
          type: 'otlp',
          otlp_exporter: { endpoint: 'https://otel.example.com:4317', protocol: 'grpc' },
          hosts: null,
          ca_sha256: null,
          ca_trusted_fingerprint: null,
          config_yaml: null,
          ssl: null,
          shipper: null,
          preset: null,
          proxy_id: null,
          write_to_logs_streams: null,
          otel_exporter_config_yaml: null,
          otel_disable_beatsauth: null,
        });
      });

      it('Should clear otlp_exporter when changing an OTLP output to ES', async () => {
        const soClient = getMockedSoClient({});
        mockedAgentPolicyService.list.mockResolvedValue({
          items: [{}],
        } as unknown as ReturnType<typeof mockedAgentPolicyService.list>);
        mockedAgentPolicyService.hasAPMIntegration.mockReturnValue(false);
        mockedAgentPolicyService.hasFleetServerIntegration.mockReturnValue(false);
        mockedAgentPolicyService.hasSyntheticsIntegration.mockReturnValue(false);

        await outputService.update(soClient, esClientMock, 'existing-otlp-output', {
          type: 'elasticsearch',
          hosts: ['http://test:9200'],
        });

        expect(soClient.update).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
          type: 'elasticsearch',
          hosts: ['http://test:9200'],
          otlp_exporter: null,
          auth: null,
          preset: 'balanced',
        });
      });

      it('Should preserve otlp_exporter on a same-type OTLP update', async () => {
        const soClient = getMockedSoClient({});

        await outputService.update(soClient, esClientMock, 'existing-otlp-output', {
          otlp_exporter: {
            endpoint: 'https://new.example.com:4317',
            protocol: 'grpc',
          },
        });

        expect(soClient.update).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
          type: 'otlp',
          otlp_exporter: { endpoint: 'https://new.example.com:4317', protocol: 'grpc' },
        });

        mockedAppContextService.getExperimentalFeatures.mockReturnValue({} as any);
      });

      it('Should null gRPC-exclusive fields when switching an OTLP output from gRPC to HTTP', async () => {
        const soClient = getMockedSoClient({});

        await outputService.update(soClient, esClientMock, 'existing-otlp-output', {
          otlp_exporter: {
            endpoint: 'https://otel.example.com:4318',
            protocol: 'http/protobuf',
          },
        });

        expect(soClient.update).toHaveBeenCalledWith(
          expect.anything(),
          expect.anything(),
          expect.objectContaining({
            otlp_exporter: expect.objectContaining({
              protocol: 'http/protobuf',
              balancer_name: null,
              keepalive: null,
              wait_for_ready: null,
              user_agent: null,
              authority: null,
            }),
          })
        );
      });

      it('Should null HTTP-exclusive fields when switching an OTLP output from HTTP to gRPC', async () => {
        const soClient = getMockedSoClient({});
        // Override the stored output to be an HTTP exporter for this one call
        esoClientMock.getDecryptedAsInternalUser.mockResolvedValueOnce(
          mockOutputSO('existing-otlp-output', {
            type: 'otlp',
            is_default: false,
            otlp_exporter: {
              endpoint: 'https://otel.example.com:4318',
              protocol: 'http/protobuf',
              traces_endpoint: 'https://otel.example.com:4318/v1/traces',
              encoding: 'proto',
            },
          })
        );
        await outputService.update(soClient, esClientMock, 'existing-otlp-output', {
          otlp_exporter: {
            endpoint: 'https://otel.example.com:4317',
            protocol: 'grpc',
          },
        });

        expect(soClient.update).toHaveBeenCalledWith(
          expect.anything(),
          expect.anything(),
          expect.objectContaining({
            otlp_exporter: expect.objectContaining({
              protocol: 'grpc',
              encoding: null,
              traces_endpoint: null,
              metrics_endpoint: null,
              logs_endpoint: null,
              profiles_endpoint: null,
              proxy_url: null,
              max_idle_conns: null,
              max_idle_conns_per_host: null,
              max_conns_per_host: null,
              idle_conn_timeout: null,
              disable_keep_alives: null,
              http2_read_idle_timeout: null,
              http2_ping_timeout: null,
              force_attempt_http2: null,
              compression_params: null,
              cookies: null,
            }),
          })
        );
      });

      it('Should null gRPC-only compression when switching from gRPC with snappy/zstd to HTTP', async () => {
        const soClient = getMockedSoClient({});
        // Override the stored output to have a gRPC-only compression value
        esoClientMock.getDecryptedAsInternalUser.mockResolvedValueOnce(
          mockOutputSO('existing-otlp-output', {
            type: 'otlp',
            is_default: false,
            otlp_exporter: {
              endpoint: 'https://otel.example.com:4317',
              protocol: 'grpc',
              compression: 'zstd',
            },
          })
        );

        await outputService.update(soClient, esClientMock, 'existing-otlp-output', {
          otlp_exporter: {
            endpoint: 'https://otel.example.com:4318',
            protocol: 'http/protobuf',
          },
        });

        expect(soClient.update).toHaveBeenCalledWith(
          expect.anything(),
          expect.anything(),
          expect.objectContaining({
            otlp_exporter: expect.objectContaining({
              protocol: 'http/protobuf',
              compression: null,
            }),
          })
        );
      });

      describe('headers', () => {
        const mockStoredHeaders = (headers: Record<string, string | null> | null) =>
          esoClientMock.getDecryptedAsInternalUser.mockResolvedValueOnce(
            mockOutputSO('existing-otlp-output', {
              type: 'otlp',
              is_default: false,
              otlp_exporter: {
                endpoint: 'https://otel.example.com:4317',
                protocol: 'grpc',
                headers,
              },
            })
          );

        it('Should remove the stored headers that the update leaves out', async () => {
          const soClient = getMockedSoClient({});
          mockStoredHeaders({ 'x-a': '1', 'x-b': '2' });

          await outputService.update(soClient, esClientMock, 'existing-otlp-output', {
            otlp_exporter: {
              endpoint: 'https://otel.example.com:4317',
              protocol: 'grpc',
              headers: { 'x-a': '1', 'x-c': '3' },
            },
          });

          expect(soClient.update).toHaveBeenCalledWith(
            expect.anything(),
            expect.anything(),
            expect.objectContaining({
              otlp_exporter: expect.objectContaining({
                headers: { 'x-a': '1', 'x-b': null, 'x-c': '3' },
              }),
            })
          );
        });

        it('Should not touch the stored headers when the update leaves headers out', async () => {
          const soClient = getMockedSoClient({});
          mockStoredHeaders({ 'x-a': '1' });

          await outputService.update(soClient, esClientMock, 'existing-otlp-output', {
            otlp_exporter: { endpoint: 'https://otel.example.com:4317', protocol: 'grpc' },
          });

          expect(soClient.update).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
            type: 'otlp',
            otlp_exporter: { endpoint: 'https://otel.example.com:4317', protocol: 'grpc' },
          });
        });

        it('Should keep headers: null, which removes all the stored headers', async () => {
          const soClient = getMockedSoClient({});
          mockStoredHeaders({ 'x-a': '1' });

          await outputService.update(soClient, esClientMock, 'existing-otlp-output', {
            otlp_exporter: {
              endpoint: 'https://otel.example.com:4317',
              protocol: 'grpc',
              headers: null,
            },
          });

          expect(soClient.update).toHaveBeenCalledWith(
            expect.anything(),
            expect.anything(),
            expect.objectContaining({
              otlp_exporter: expect.objectContaining({ headers: null }),
            })
          );
        });

        it('Should not remove again the headers that a previous update removed', async () => {
          const soClient = getMockedSoClient({});
          mockStoredHeaders({ 'x-a': '1', 'x-b': null });

          await outputService.update(soClient, esClientMock, 'existing-otlp-output', {
            otlp_exporter: {
              endpoint: 'https://otel.example.com:4317',
              protocol: 'grpc',
              headers: { 'x-a': '1' },
            },
          });

          expect(soClient.update).toHaveBeenCalledWith(
            expect.anything(),
            expect.anything(),
            expect.objectContaining({
              otlp_exporter: expect.objectContaining({ headers: { 'x-a': '1' } }),
            })
          );
        });
      });

      it('Should propagate a null container to soClient.update untouched on OTLP partial update', async () => {
        const soClient = getMockedSoClient({});

        await outputService.update(soClient, esClientMock, 'existing-otlp-output', {
          otlp_exporter: {
            endpoint: 'https://otel.example.com:4317',
            protocol: 'grpc',
            tls: null,
          },
        });

        expect(soClient.update).toHaveBeenCalledWith(
          expect.anything(),
          expect.anything(),
          expect.objectContaining({
            otlp_exporter: expect.objectContaining({ tls: null }),
          })
        );
      });

      it('accepts changing type to OTLP when the using policy has no package policies', async () => {
        const soClient = getMockedSoClient({});
        mockedAgentPolicyService.list.mockResolvedValue({
          items: [{ id: 'empty-policy', name: 'Empty Policy' }],
        } as unknown as ReturnType<typeof mockedAgentPolicyService.list>);
        mockedAgentPolicyService.getByIds.mockResolvedValue([]);
        mockedPackagePolicyService.fetchAllItems.mockImplementation(() =>
          Promise.resolve((async function* () {})())
        );

        await outputService.update(soClient, esClientMock, 'existing-es-output', {
          type: 'otlp',
          otlp_exporter: { endpoint: 'https://otel.example.com:4317', protocol: 'grpc' },
        });

        expect(soClient.update).toHaveBeenCalled();
      });

      it('accepts changing type to OTLP when all using policies have only OTel inputs', async () => {
        const soClient = getMockedSoClient({});
        mockedAgentPolicyService.list.mockResolvedValue({
          items: [{ id: 'otel-policy', name: 'OTel Policy' }],
        } as unknown as ReturnType<typeof mockedAgentPolicyService.list>);
        mockedAgentPolicyService.getByIds.mockResolvedValue([]);
        mockedPackagePolicyService.fetchAllItems.mockImplementation(() =>
          Promise.resolve(
            (async function* () {
              yield [
                {
                  policy_ids: ['otel-policy'],
                  inputs: [{ type: 'otelcol', enabled: true }],
                } as any,
              ];
            })()
          )
        );

        await outputService.update(soClient, esClientMock, 'existing-es-output', {
          type: 'otlp',
          otlp_exporter: { endpoint: 'https://otel.example.com:4317', protocol: 'grpc' },
        });

        expect(soClient.update).toHaveBeenCalled();
      });

      describe('authentication', () => {
        it('keeps the stored credential when the update does not touch it', async () => {
          const soClient = getMockedSoClient({});

          await outputService.update(soClient, esClientMock, 'existing-otlp-output-with-auth', {
            name: 'Renamed',
          });

          expect(
            mockedExtractAndUpdateOutputSecrets.mock.lastCall![0].outputUpdate.secrets
          ).toEqual({
            auth: { credential: { id: 'credential-secret-id' } },
          });
        });

        it('removes the settings of the previous authentication type', async () => {
          const soClient = getMockedSoClient({});

          await outputService.update(soClient, esClientMock, 'existing-otlp-output-with-auth', {
            auth: { type: 'custom_header', name: 'x-api-key' },
          });

          expect(soClient.update).toHaveBeenCalledWith(
            expect.anything(),
            expect.anything(),
            expect.objectContaining({
              auth: { type: 'custom_header', name: 'x-api-key', scheme: null },
            })
          );
        });

        it('removes the credential with the authentication', async () => {
          const soClient = getMockedSoClient({});

          await outputService.update(soClient, esClientMock, 'existing-otlp-output-with-auth', {
            auth: null,
          });

          expect(
            mockedExtractAndUpdateOutputSecrets.mock.lastCall![0].outputUpdate.secrets
          ).toBeUndefined();
          expect(soClient.update).toHaveBeenCalledWith(
            expect.anything(),
            expect.anything(),
            expect.objectContaining({ auth: null })
          );
        });

        it('removes the authentication when the output is no longer an OTLP output', async () => {
          const soClient = getMockedSoClient({});

          await outputService.update(soClient, esClientMock, 'existing-otlp-output-with-auth', {
            type: 'elasticsearch',
            hosts: ['http://es.example.com:9200'],
          });

          expect(soClient.update).toHaveBeenCalledWith(
            expect.anything(),
            expect.anything(),
            expect.objectContaining({ auth: null, otlp_exporter: null })
          );
        });

        it('rejects a credential that is removed while the authentication is kept', async () => {
          await expect(
            outputService.update(
              getMockedSoClient({}),
              esClientMock,
              'existing-otlp-output-with-auth',
              { secrets: { auth: { credential: null } } } as any
            )
          ).rejects.toThrow('secrets.auth.credential is required when auth is set');
        });

        it('accepts the reference to the stored credential', async () => {
          await outputService.update(
            getMockedSoClient({}),
            esClientMock,
            'existing-otlp-output-with-auth',
            { secrets: { auth: { credential: { id: 'credential-secret-id' } } } } as any
          );

          expect(
            mockedExtractAndUpdateOutputSecrets.mock.lastCall![0].outputUpdate.secrets
          ).toEqual({
            auth: { credential: { id: 'credential-secret-id' } },
          });
        });

        it('rejects the reference to a secret that is not the stored credential', async () => {
          await expect(
            outputService.update(
              getMockedSoClient({}),
              esClientMock,
              'existing-otlp-output-with-auth',
              { secrets: { auth: { credential: { id: 'another-secret-id' } } } } as any
            )
          ).rejects.toThrow(
            'secrets.auth.credential must be a new value, or the reference to the credential of this output'
          );
        });

        it('rejects a stored header that the authentication sets when the protocol changes', async () => {
          await expect(
            outputService.update(
              getMockedSoClient({}),
              esClientMock,
              'existing-otlp-output-with-headers',
              {
                otlp_exporter: {
                  endpoint: 'https://otel.example.com:4318',
                  protocol: 'http/protobuf',
                },
                auth: { type: 'auth_header', scheme: 'bearer_token' },
                secrets: { auth: { credential: 'my-token' } },
              }
            )
          ).rejects.toThrow('otlp_exporter.headers cannot contain the "Authorization" header');
        });

        it('rejects an authentication on an output that is not an OTLP output', async () => {
          await expect(
            outputService.update(getMockedSoClient({}), esClientMock, 'existing-es-output', {
              auth: { type: 'auth_header', scheme: 'api_key' },
              secrets: { auth: { credential: 'my-key' } },
            } as any)
          ).rejects.toThrow('auth can only be set on an OTLP output');
        });

        it('rejects a custom header that gRPC cannot send as metadata', async () => {
          await expect(
            outputService.update(
              getMockedSoClient({}),
              esClientMock,
              'existing-otlp-output-with-auth',
              {
                auth: { type: 'custom_header', name: 'x-api+key' },
              }
            )
          ).rejects.toThrow('cannot be sent as gRPC metadata');
        });

        it('rejects an authentication when a signal is sent to the managed OTLP endpoint of a preconfigured output', async () => {
          mockedAppContextService.getCloud.mockReturnValue({
            managedOtlp: { url: 'managed-otlp.ingest.elastic.cloud' },
          } as any);
          try {
            await expect(
              outputService.update(
                getMockedSoClient({}),
                esClientMock,
                'existing-otlp-output-with-auth',
                {
                  otlp_exporter: {
                    endpoint: 'https://otel.example.com:4318',
                    protocol: 'http/protobuf',
                    logs_endpoint: 'https://managed-otlp.ingest.elastic.cloud/v1/logs',
                  },
                },
                { fromPreconfiguration: true }
              )
            ).rejects.toThrow('auth cannot be set for an output that sends data to the managed');
          } finally {
            mockedAppContextService.getCloud.mockReturnValue({} as any);
          }
        });

        it('rejects an authentication added without a credential', async () => {
          await expect(
            outputService.update(getMockedSoClient({}), esClientMock, 'existing-otlp-output', {
              auth: { type: 'auth_header', scheme: 'api_key' },
            })
          ).rejects.toThrow('secrets.auth.credential is required when auth is set');
        });

        describe('Azure', () => {
          const servicePrincipal = {
            type: 'azure' as const,
            azure_auth_method: 'service_principal' as const,
            tenant_id: 'tenant',
            client_id: 'client',
          };
          const httpExporter = {
            endpoint: 'https://otel.example.com:4318',
            protocol: 'http/protobuf' as const,
          };

          it('keeps the stored client secret when the update does not touch it', async () => {
            await outputService.update(
              getMockedSoClient({}),
              esClientMock,
              'existing-otlp-output-with-azure-auth',
              { auth: { ...servicePrincipal, client_id: 'other-client' } }
            );

            expect(
              mockedExtractAndUpdateOutputSecrets.mock.lastCall![0].outputUpdate.secrets
            ).toEqual({ auth: { azure_client_secret: { id: 'client-secret-id' } } });
          });

          it('removes the client secret and the service principal settings when switching to a managed identity', async () => {
            const soClient = getMockedSoClient({});

            await outputService.update(
              soClient,
              esClientMock,
              'existing-otlp-output-with-azure-auth',
              { auth: { type: 'azure', azure_auth_method: 'managed_identity' } }
            );

            expect(
              mockedExtractAndUpdateOutputSecrets.mock.lastCall![0].outputUpdate.secrets
            ).toBeUndefined();
            expect(soClient.update).toHaveBeenCalledWith(
              expect.anything(),
              expect.anything(),
              expect.objectContaining({
                auth: {
                  type: 'azure',
                  azure_auth_method: 'managed_identity',
                  tenant_id: null,
                  client_id: null,
                },
              })
            );
          });

          it('removes the stored credential when switching from a header to Azure', async () => {
            await outputService.update(
              getMockedSoClient({}),
              esClientMock,
              'existing-otlp-output-with-auth',
              {
                otlp_exporter: httpExporter,
                auth: servicePrincipal,
                secrets: { auth: { azure_client_secret: 'my-secret' } },
              }
            );

            expect(
              mockedExtractAndUpdateOutputSecrets.mock.lastCall![0].outputUpdate.secrets
            ).toEqual({ auth: { azure_client_secret: 'my-secret' } });
          });

          it('rejects switching to Azure while the protocol is gRPC', async () => {
            await expect(
              outputService.update(
                getMockedSoClient({}),
                esClientMock,
                'existing-otlp-output-with-auth',
                { auth: { type: 'azure', azure_auth_method: 'managed_identity' } }
              )
            ).rejects.toThrow('auth.type "azure" requires otlp_exporter.protocol "http/protobuf"');
          });

          it('rejects switching the protocol to gRPC while Azure is stored', async () => {
            await expect(
              outputService.update(
                getMockedSoClient({}),
                esClientMock,
                'existing-otlp-output-with-azure-auth',
                { otlp_exporter: { endpoint: 'otel.example.com:4317', protocol: 'grpc' } }
              )
            ).rejects.toThrow('auth.type "azure" requires otlp_exporter.protocol "http/protobuf"');
          });

          it('rejects an endpoint that is not https while Azure is stored', async () => {
            await expect(
              outputService.update(
                getMockedSoClient({}),
                esClientMock,
                'existing-otlp-output-with-azure-auth',
                {
                  otlp_exporter: {
                    endpoint: 'http://otel.example.com:4318',
                    protocol: 'http/protobuf',
                  },
                }
              )
            ).rejects.toThrow('auth.type "azure" requires https endpoints');
          });

          it('rejects Azure when the stored TLS settings skip the certificate verification', async () => {
            await expect(
              outputService.update(
                getMockedSoClient({}),
                esClientMock,
                'existing-otlp-output-with-insecure-tls',
                {
                  // the update only changes another TLS setting: the stored one is kept
                  otlp_exporter: {
                    ...httpExporter,
                    tls: { ca_pem: 'ca' },
                  },
                  auth: { type: 'azure', azure_auth_method: 'managed_identity' },
                }
              )
            ).rejects.toThrow('cannot be set together with otlp_exporter.tls.insecure_skip_verify');
          });

          it('accepts Azure once the update stops skipping the certificate verification', async () => {
            await outputService.update(
              getMockedSoClient({}),
              esClientMock,
              'existing-otlp-output-with-insecure-tls',
              {
                otlp_exporter: { ...httpExporter, tls: { insecure_skip_verify: false } },
                auth: { type: 'azure', azure_auth_method: 'managed_identity' },
              }
            );
          });

          it('rejects switching to a header without a new credential', async () => {
            await expect(
              outputService.update(
                getMockedSoClient({}),
                esClientMock,
                'existing-otlp-output-with-azure-auth',
                { auth: { type: 'auth_header', scheme: 'api_key' } }
              )
            ).rejects.toThrow('secrets.auth.credential is required when auth is set');
          });

          it('rejects the reference to the stored client secret as the credential', async () => {
            await expect(
              outputService.update(
                getMockedSoClient({}),
                esClientMock,
                'existing-otlp-output-with-azure-auth',
                {
                  auth: { type: 'auth_header', scheme: 'api_key' },
                  secrets: { auth: { credential: { id: 'client-secret-id' } } },
                } as any
              )
            ).rejects.toThrow('secrets.auth.credential must be a new value');
          });
        });

        it('rejects a stored authentication when the endpoint changes to the managed OTLP endpoint of a preconfigured output', async () => {
          mockedAppContextService.getCloud.mockReturnValue({
            managedOtlp: { url: 'managed-otlp.ingest.elastic.cloud' },
          } as any);
          try {
            await expect(
              outputService.update(
                getMockedSoClient({}),
                esClientMock,
                'existing-otlp-output-with-auth',
                {
                  otlp_exporter: {
                    endpoint: 'managed-otlp.ingest.elastic.cloud:443',
                    protocol: 'grpc',
                  },
                },
                { fromPreconfiguration: true }
              )
            ).rejects.toThrow('auth cannot be set for an output that sends data to the managed');
          } finally {
            mockedAppContextService.getCloud.mockReturnValue({} as any);
          }
        });
      });

      describe('TLS secrets', () => {
        it.each([
          ['key_pem', { key_pem: 'my-key-pem' }],
          ['tpm.owner_auth', { tpm: { owner_auth: 'my-owner-auth' } }],
          ['tpm.auth', { tpm: { auth: 'my-auth' } }],
        ])('rejects %s when secret storage is disabled', async (_name, tls) => {
          mockedIsOutputSecretStorageEnabled.mockResolvedValue(false);

          await expect(
            outputService.update(getMockedSoClient({}), esClientMock, 'existing-otlp-output', {
              secrets: { otlp_exporter: { tls } },
            })
          ).rejects.toThrow(
            'secrets.otlp_exporter.tls of an OTLP output requires secret storage to be enabled'
          );
        });

        it.each([
          ['a null key_pem', { secrets: { otlp_exporter: { tls: { key_pem: null } } } }],
          [
            'null TPM secrets',
            { secrets: { otlp_exporter: { tls: { tpm: { owner_auth: null, auth: null } } } } },
          ],
          [
            'tls: null',
            { otlp_exporter: { endpoint: 'https://otel.example.com:4317', tls: null } },
          ],
        ])('accepts %s when secret storage is disabled', async (_name, update) => {
          mockedIsOutputSecretStorageEnabled.mockResolvedValue(false);
          const soClient = getMockedSoClient({});

          await outputService.update(
            soClient,
            esClientMock,
            'existing-otlp-output',
            update as UpdateOutput
          );

          expect(soClient.update).toHaveBeenCalled();
        });

        it('rejects a private key in the certificate authority, which is stored in plain text', async () => {
          await expect(
            outputService.update(getMockedSoClient({}), esClientMock, 'existing-otlp-output', {
              otlp_exporter: {
                endpoint: 'https://otel.example.com:4317',
                protocol: 'grpc',
                tls: {
                  ca_pem: '-----BEGIN RSA PRIVATE KEY-----\nMIIE\n-----END RSA PRIVATE KEY-----',
                },
              },
            })
          ).rejects.toThrow('otlp_exporter.tls.ca_pem cannot contain a private key');
        });

        it('rejects a private key in a certificate setting of a preconfigured output edited through the API', async () => {
          await expect(
            outputService.update(
              getMockedSoClient({}),
              esClientMock,
              'existing-preconfigured-otlp-output',
              {
                otlp_exporter: {
                  endpoint: 'https://otel.example.com:4317',
                  protocol: 'grpc',
                  tls: {
                    cert_pem: '-----BEGIN EC PRIVATE KEY-----\nMIIE\n-----END EC PRIVATE KEY-----',
                  },
                },
              }
            )
          ).rejects.toThrow('otlp_exporter.tls.cert_pem cannot contain a private key');
        });

        it('accepts a TLS secret when secret storage is enabled', async () => {
          const soClient = getMockedSoClient({});

          await outputService.update(soClient, esClientMock, 'existing-otlp-output', {
            secrets: { otlp_exporter: { tls: { key_pem: 'my-key-pem' } } },
          });

          expect(soClient.update).toHaveBeenCalled();
        });
      });

      it('Should always write tls secrets as fleet-secret refs regardless of storage state', async () => {
        const soClient = getMockedSoClient({});
        mockedExtractAndUpdateOutputSecrets.mockResolvedValueOnce({
          secretsToDelete: [],
          outputUpdate: {
            type: 'otlp',
            otlp_exporter: { endpoint: 'https://new.example.com:4317', protocol: 'grpc' },
            secrets: {
              otlp_exporter: {
                tls: {
                  key_pem: { id: 'updated-key-pem-secret-id' },
                  tpm: {
                    owner_auth: { id: 'updated-owner-auth-secret-id' },
                    auth: { id: 'updated-auth-secret-id' },
                  },
                },
              },
            },
          },
        } as any);

        await outputService.update(soClient, esClientMock, 'existing-otlp-output', {
          otlp_exporter: {
            endpoint: 'https://new.example.com:4317',
            protocol: 'grpc',
          },
          secrets: {
            otlp_exporter: {
              tls: {
                key_pem: 'updated-key-pem',
                tpm: { owner_auth: 'updated-owner-auth', auth: 'updated-auth' },
              },
            },
          },
        });

        expect(soClient.update).toHaveBeenCalledWith(
          expect.anything(),
          expect.anything(),
          expect.objectContaining({
            type: 'otlp',
            secrets: {
              otlp_exporter: {
                tls: {
                  key_pem: { id: 'updated-key-pem-secret-id' },
                  tpm: {
                    owner_auth: { id: 'updated-owner-auth-secret-id' },
                    auth: { id: 'updated-auth-secret-id' },
                  },
                },
              },
            },
          })
        );
        expect(soClient.update).not.toHaveBeenCalledWith(
          expect.anything(),
          expect.anything(),
          expect.objectContaining({ otlp_exporter_secrets: expect.anything() })
        );
      });

      it.each([
        {
          flag: 'is_default',
          update: { is_default: true },
          expectedError: 'An OTLP output cannot be the default data output.',
        },
        {
          flag: 'is_default_monitoring',
          update: { is_default_monitoring: true },
          expectedError: 'An OTLP output cannot be the default monitoring output.',
        },
      ])(
        'should throw when explicitly setting $flag: true on an existing OTLP output',
        async ({ update, expectedError }) => {
          const soClient = getMockedSoClient({});
          await expect(
            outputService.update(soClient, esClientMock, 'existing-otlp-output', update)
          ).rejects.toThrow(expectedError);
        }
      );

      it('should throw when changing type to OTLP on an output that is is_default_monitoring: true', async () => {
        const soClient = getMockedSoClient({});
        esoClientMock.getDecryptedAsInternalUser.mockImplementationOnce(async () =>
          mockOutputSO('existing-es-monitoring-output', {
            type: 'elasticsearch',
            is_default: false,
            is_default_monitoring: true,
          })
        );
        await expect(
          outputService.update(soClient, esClientMock, 'existing-es-monitoring-output', {
            type: 'otlp',
            otlp_exporter: { endpoint: 'https://otel.example.com:4317', protocol: 'grpc' },
          })
        ).rejects.toThrow('An OTLP output cannot be the default monitoring output.');
      });

      it.each([
        {
          flag: 'is_default',
          update: { is_default: true },
          defaultOutputOption: { defaultOutputId: 'existing-default-output' },
          expectedWarning: 'An OTLP output cannot be the default data output.',
          previousDefaultId: 'existing-default-output',
          unsetKey: 'is_default' as const,
        },
        {
          flag: 'is_default_monitoring',
          update: { is_default_monitoring: true },
          defaultOutputOption: {
            defaultOutputMonitoringId: 'existing-default-monitoring-output',
          },
          expectedWarning: 'An OTLP output cannot be the default monitoring output.',
          previousDefaultId: 'existing-default-monitoring-output',
          unsetKey: 'is_default_monitoring' as const,
        },
      ])(
        'sanitizes $flag for preconfigured OTLP update and preserves the existing default',
        async ({ update, defaultOutputOption, expectedWarning, previousDefaultId, unsetKey }) => {
          const soClient = getMockedSoClient(defaultOutputOption);

          await outputService.update(soClient, esClientMock, 'existing-otlp-output', update, {
            fromPreconfiguration: true,
          });

          expect(mockedLogger.warn).toHaveBeenCalledWith(expect.stringContaining(expectedWarning));
          expect(soClient.update).not.toHaveBeenCalledWith(
            expect.anything(),
            outputIdToUuid(previousDefaultId),
            expect.objectContaining({ [unsetKey]: false }),
            expect.anything()
          );
        }
      );

      describe('managed OTLP endpoint is unsupported', () => {
        const MANAGED_HOST = 'managed-otlp.ingest.elastic.cloud';
        const unsupportedError = 'The managed OTLP endpoint is currently unsupported';

        beforeEach(() => {
          mockedAppContextService.getCloud.mockReturnValue({
            managedOtlp: { url: `https://${MANAGED_HOST}` },
          } as any);
        });

        afterEach(() => {
          mockedAppContextService.getCloud.mockReturnValue({} as any);
        });

        it('rejects an update that sets the managed endpoint', async () => {
          await expect(
            outputService.update(getMockedSoClient({}), esClientMock, 'existing-otlp-output', {
              otlp_exporter: { endpoint: `${MANAGED_HOST}:443`, protocol: 'grpc' },
            })
          ).rejects.toThrow(unsupportedError);
        });

        it('rejects an update that sends a signal to the managed endpoint', async () => {
          await expect(
            outputService.update(getMockedSoClient({}), esClientMock, 'existing-otlp-output', {
              otlp_exporter: {
                endpoint: 'https://gateway.example.com:4318',
                protocol: 'http/protobuf',
                metrics_endpoint: `https://${MANAGED_HOST}/v1/metrics`,
              },
            })
          ).rejects.toThrow(unsupportedError);
        });

        it('rejects a change of the type to OTLP with the managed endpoint', async () => {
          await expect(
            outputService.update(getMockedSoClient({}), esClientMock, 'existing-es-output', {
              type: 'otlp',
              otlp_exporter: { endpoint: `${MANAGED_HOST}:443`, protocol: 'grpc' },
            } as any)
          ).rejects.toThrow(unsupportedError);
        });

        it('allows an update that moves the output to an external endpoint', async () => {
          const soClient = getMockedSoClient({});

          await outputService.update(soClient, esClientMock, 'existing-otlp-output', {
            otlp_exporter: { endpoint: 'gateway.example.com:4317', protocol: 'grpc' },
          });

          expect(soClient.update).toHaveBeenCalled();
        });

        it('rejects the managed endpoint in an update of a stored output that is flagged as preconfigured', async () => {
          // the flag can be set by a request, so only the preconfiguration of Fleet is exempt
          await expect(
            outputService.update(
              getMockedSoClient({}),
              esClientMock,
              'existing-preconfigured-otlp-output',
              { otlp_exporter: { endpoint: `${MANAGED_HOST}:443`, protocol: 'grpc' } }
            )
          ).rejects.toThrow(unsupportedError);
        });

        it('allows the managed endpoint in an update of a preconfigured output', async () => {
          const soClient = getMockedSoClient({});

          await outputService.update(
            soClient,
            esClientMock,
            'existing-otlp-output',
            { otlp_exporter: { endpoint: `${MANAGED_HOST}:443`, protocol: 'grpc' } },
            { fromPreconfiguration: true }
          );

          expect(soClient.update).toHaveBeenCalled();
        });
      });

      describe('managed OTLP endpoint defaults', () => {
        const MANAGED_HOST = 'managed-otlp.ingest.elastic.cloud';

        beforeEach(() => {
          mockedAppContextService.getCloud.mockReturnValue({
            managedOtlp: { url: MANAGED_HOST },
          } as any);
        });

        afterEach(() => {
          mockedAppContextService.getCloud.mockReturnValue({} as any);
        });

        it('applies managed defaults when updating an OTLP output endpoint to a managed endpoint', async () => {
          const soClient = getMockedSoClient({});

          await outputService.update(
            soClient,
            esClientMock,
            'existing-otlp-output',
            {
              otlp_exporter: {
                endpoint: MANAGED_HOST,
                protocol: 'grpc',
              },
            },
            { fromPreconfiguration: true }
          );

          expect(soClient.update).toHaveBeenCalledWith(
            expect.anything(),
            expect.anything(),
            expect.objectContaining({
              otlp_exporter: expect.objectContaining({
                sending_queue: expect.objectContaining({
                  enabled: true,
                  sizer: 'bytes',
                  block_on_overflow: true,
                  batch: expect.objectContaining({
                    flush_timeout: '1s',
                    sizer: 'bytes',
                  }),
                }),
              }),
            })
          );
        });
      });
    });

    describe('credentials kept as secrets', () => {
      beforeEach(() => {
        mockedExtractAndUpdateOutputSecrets.mockReset();
        mockedIsOutputSecretStorageEnabled.mockResolvedValue(true);
        mockedExtractAndUpdateOutputSecrets.mockImplementation(
          async ({ outputUpdate }) =>
            ({ outputUpdate, secretReferences: [], secretsToDelete: [] }) as any
        );
      });

      const sentSecrets = () => mockedExtractAndUpdateOutputSecrets.mock.calls[0][0].outputUpdate;

      describe('an update that does not touch the credential keeps it', () => {
        it('keeps the ssl key of a Logstash output when renaming it', async () => {
          const soClient = getMockedSoClient({});

          await outputService.update(soClient, esClientMock, 'existing-logstash-output-with-ssl', {
            name: 'renamed',
          });

          expect(sentSecrets().secrets).toEqual({ ssl: { key: { id: 'wnES3pUBqsj3cVixODPG' } } });
          expect(soClient.update).toHaveBeenCalledWith(
            expect.anything(),
            outputIdToUuid('existing-logstash-output-with-ssl'),
            expect.objectContaining({
              secrets: { ssl: { key: { id: 'wnES3pUBqsj3cVixODPG' } } },
            })
          );
        });

        it('keeps the ssl key when the update sends ssl without a key', async () => {
          const soClient = getMockedSoClient({});

          await outputService.update(soClient, esClientMock, 'existing-logstash-output-with-ssl', {
            ssl: { certificate: 'NEW_CERT' },
          });

          expect(sentSecrets().secrets).toEqual({ ssl: { key: { id: 'wnES3pUBqsj3cVixODPG' } } });
        });

        it('keeps the password of a Kafka output using user_pass', async () => {
          const soClient = getMockedSoClient({});

          await outputService.update(
            soClient,
            esClientMock,
            'existing-kafka-output-with-password-secret',
            { name: 'renamed' }
          );

          expect(sentSecrets().secrets).toEqual({
            password: { id: 'kafka-password-secret-id' },
          });
        });

        it('keeps the service token of a remote Elasticsearch output', async () => {
          const soClient = getMockedSoClient({});

          await outputService.update(
            soClient,
            esClientMock,
            'existing-remote-es-output-with-secret',
            {
              name: 'renamed',
            }
          );

          expect(sentSecrets().secrets).toEqual({
            service_token: { id: 'service-token-secret-id' },
          });
        });

        it('keeps the TLS key of an OTLP output', async () => {
          const soClient = getMockedSoClient({});

          await outputService.update(soClient, esClientMock, 'existing-otlp-output-with-secret', {
            name: 'renamed',
          });

          expect(sentSecrets().secrets).toEqual({
            otlp_exporter: { tls: { key_pem: { id: 'key-pem-secret-id' } } },
          });
        });

        it('does not add secrets to an output that has none', async () => {
          const soClient = getMockedSoClient({});

          await outputService.update(soClient, esClientMock, 'existing-logstash-output', {
            name: 'renamed',
          });

          expect(sentSecrets().secrets).toBeUndefined();
          expect(soClient.update).toHaveBeenCalledWith(
            expect.anything(),
            outputIdToUuid('existing-logstash-output'),
            expect.not.objectContaining({ secrets: expect.anything() })
          );
        });

        it('does not keep the credential when secret storage is not enabled', async () => {
          mockedIsOutputSecretStorageEnabled.mockResolvedValue(false);
          const soClient = getMockedSoClient({});

          await outputService.update(soClient, esClientMock, 'existing-logstash-output-with-ssl', {
            name: 'renamed',
          });

          expect(mockedExtractAndUpdateOutputSecrets).not.toHaveBeenCalled();
        });
      });

      describe('an update that sends a plain text value stores it as a secret', () => {
        it('moves a plain text ssl key under secrets and does not store it in plain text', async () => {
          const soClient = getMockedSoClient({});

          await outputService.update(soClient, esClientMock, 'existing-logstash-output-with-ssl', {
            ssl: {
              certificate: 'NEW_CERT',
              certificate_authorities: ['NEW_CA'],
              key: 'PLAIN_KEY',
            },
          });

          expect(sentSecrets().secrets).toEqual({ ssl: { key: 'PLAIN_KEY' } });
          expect(soClient.update).toHaveBeenCalledWith(
            expect.anything(),
            outputIdToUuid('existing-logstash-output-with-ssl'),
            expect.objectContaining({
              ssl: JSON.stringify({
                certificate: 'NEW_CERT',
                certificate_authorities: ['NEW_CA'],
              }),
            })
          );
        });

        it('moves a plain text Kafka password under secrets', async () => {
          const soClient = getMockedSoClient({});

          await outputService.update(
            soClient,
            esClientMock,
            'existing-kafka-output-with-password-secret',
            { password: 'PLAIN PASSWORD' }
          );

          expect(sentSecrets().secrets).toEqual({ password: 'PLAIN PASSWORD' });
        });

        it('moves a plain text service token under secrets', async () => {
          const soClient = getMockedSoClient({});

          await outputService.update(
            soClient,
            esClientMock,
            'existing-remote-es-output-with-secret',
            {
              service_token: 'PLAIN TOKEN',
            }
          );

          expect(sentSecrets().secrets).toEqual({ service_token: 'PLAIN TOKEN' });
        });

        it('leaves a plain text value alone when the output keeps no secret', async () => {
          const soClient = getMockedSoClient({});

          await outputService.update(soClient, esClientMock, 'existing-logstash-output', {
            ssl: { key: 'PLAIN_KEY' },
          });

          expect(sentSecrets().secrets).toBeUndefined();
          expect(soClient.update).toHaveBeenCalledWith(
            expect.anything(),
            outputIdToUuid('existing-logstash-output'),
            expect.objectContaining({ ssl: JSON.stringify({ key: 'PLAIN_KEY' }) })
          );
        });

        it('still rejects an update that sends both a plain text value and a secret', async () => {
          const soClient = getMockedSoClient({});

          await expect(
            outputService.update(soClient, esClientMock, 'existing-logstash-output-with-ssl', {
              ssl: { key: 'PLAIN_KEY' },
              secrets: { ssl: { key: 'SECRET_KEY' } },
            })
          ).rejects.toThrow('Cannot specify both ssl.key and secrets.ssl.key');
        });
      });

      describe('a preconfigured update declares every secret', () => {
        it('removes a secret the Kibana config file no longer declares', async () => {
          const soClient = getMockedSoClient({});

          await outputService.update(
            soClient,
            esClientMock,
            'existing-logstash-output-with-ssl',
            {
              name: 'n',
              type: 'logstash',
              hosts: ['test.fr:443'],
              ssl: { certificate: 'CERT' },
              is_preconfigured: true,
            } as any,
            { fromPreconfiguration: true, declaresAllSecrets: true }
          );

          // the saved secrets are not kept: the config file is authoritative
          expect(sentSecrets().secrets).toBeUndefined();
        });

        it('stores a plain text value as plain text, as the config file declares it', async () => {
          const soClient = getMockedSoClient({});

          await outputService.update(
            soClient,
            esClientMock,
            'existing-logstash-output-with-ssl',
            {
              name: 'n',
              type: 'logstash',
              hosts: ['test.fr:443'],
              ssl: { key: 'PLAIN_KEY' },
              is_preconfigured: true,
            } as any,
            { fromPreconfiguration: true, declaresAllSecrets: true }
          );

          expect(sentSecrets().secrets).toBeUndefined();
          expect(soClient.update).toHaveBeenCalledWith(
            expect.anything(),
            outputIdToUuid('existing-logstash-output-with-ssl'),
            expect.objectContaining({ ssl: JSON.stringify({ key: 'PLAIN_KEY' }) })
          );
        });

        it('keeps the saved secrets for an internal partial update', async () => {
          const soClient = getMockedSoClient({});

          await outputService.update(
            soClient,
            esClientMock,
            'existing-logstash-output-with-ssl',
            { is_preconfigured: false },
            { fromPreconfiguration: true }
          );

          expect(sentSecrets().secrets).toEqual({ ssl: { key: { id: 'wnES3pUBqsj3cVixODPG' } } });
        });
      });

      describe('an update that clears the credential removes it', () => {
        it('lets an explicit null ssl remove the stored key', async () => {
          const soClient = getMockedSoClient({});

          await outputService.update(soClient, esClientMock, 'existing-logstash-output-with-ssl', {
            ssl: null,
          });

          expect(sentSecrets().secrets).toBeUndefined();
          expect(soClient.update).toHaveBeenCalledWith(
            expect.anything(),
            outputIdToUuid('existing-logstash-output-with-ssl'),
            expect.objectContaining({ ssl: null })
          );
        });

        it('lets a new secret replace the stored one', async () => {
          const soClient = getMockedSoClient({});

          await outputService.update(soClient, esClientMock, 'existing-logstash-output-with-ssl', {
            secrets: { ssl: { key: 'NEW_KEY' } },
          });

          expect(sentSecrets().secrets).toEqual({ ssl: { key: 'NEW_KEY' } });
        });

        it('lets an explicit null secret remove the stored key and keep the other ssl settings', async () => {
          const soClient = getMockedSoClient({});

          await outputService.update(soClient, esClientMock, 'existing-logstash-output-with-ssl', {
            ssl: { certificate: 'NEW_CERT' },
            secrets: { ssl: { key: null } },
          } as any);

          expect(sentSecrets().secrets).toEqual({ ssl: { key: null } });
          expect(soClient.update).toHaveBeenCalledWith(
            expect.anything(),
            outputIdToUuid('existing-logstash-output-with-ssl'),
            expect.objectContaining({ ssl: JSON.stringify({ certificate: 'NEW_CERT' }) })
          );
        });

        it('lets an explicit null remove the TLS key of an OTLP output', async () => {
          const soClient = getMockedSoClient({});

          await outputService.update(soClient, esClientMock, 'existing-otlp-output-with-secret', {
            secrets: { otlp_exporter: { tls: { key_pem: null } } },
          } as any);

          expect(sentSecrets().secrets).toEqual({ otlp_exporter: { tls: { key_pem: null } } });
        });

        it('removes the Kafka password when the authentication type changes', async () => {
          const soClient = getMockedSoClient({});

          await outputService.update(
            soClient,
            esClientMock,
            'existing-kafka-output-with-password-secret',
            { auth_type: 'ssl' } as any
          );

          expect(sentSecrets().secrets).toBeUndefined();
        });

        it('keeps the Kafka password when the update names user_pass again', async () => {
          const soClient = getMockedSoClient({});

          await outputService.update(
            soClient,
            esClientMock,
            'existing-kafka-output-with-password-secret',
            { auth_type: 'user_pass', username: 'kafka' } as any
          );

          expect(sentSecrets().secrets).toEqual({
            password: { id: 'kafka-password-secret-id' },
          });
        });
      });
    });
  });

  describe('delete', () => {
    // Preconfigured output
    it('Do not allow to delete a preconfigured output outisde from preconfiguration', async () => {
      await expect(outputService.delete('existing-preconfigured-default-output')).rejects.toThrow(
        'Preconfigured output existing-preconfigured-default-output cannot be deleted outside of kibana config file.'
      );
    });

    it('Allow to delete a preconfigured output from preconfiguration', async () => {
      const soClient = getMockedSoClient();
      await outputService.delete('existing-preconfigured-default-output', {
        fromPreconfiguration: true,
      });

      expect(soClient.delete).toHaveBeenCalled();
    });

    it('Call removeOutputFromAll before deleting the output', async () => {
      const soClient = getMockedSoClient();
      await outputService.delete('output-test');
      expect(mockedAgentPolicyService.removeOutputFromAll).toHaveBeenCalledWith(
        undefined,
        'output-test',
        {
          force: false,
        }
      );
      expect(mockedPackagePolicyService.removeOutputFromAll).toHaveBeenCalledWith(
        undefined,
        'output-test',
        {
          force: false,
        }
      );
      expect(soClient.delete).toHaveBeenCalled();
    });

    it('Call removeOutputFromAll with with force before deleting the output, if deleted from preconfiguration', async () => {
      const soClient = getMockedSoClient();
      await outputService.delete('existing-preconfigured-default-output', {
        fromPreconfiguration: true,
      });
      expect(mockedAgentPolicyService.removeOutputFromAll).toHaveBeenCalledWith(
        undefined,
        'existing-preconfigured-default-output',
        {
          force: true,
        }
      );
      expect(mockedPackagePolicyService.removeOutputFromAll).toHaveBeenCalledWith(
        undefined,
        'existing-preconfigured-default-output',
        {
          force: true,
        }
      );
      expect(soClient.delete).toHaveBeenCalled();
    });

    it('should call audit logger', async () => {
      const soClient = getMockedSoClient();
      await outputService.delete('existing-es-output');

      expect(mockedAuditLoggingService.writeCustomSoAuditLog).toHaveBeenCalledWith({
        action: 'delete',
        name: 'Test',
        id: outputIdToUuid('existing-es-output'),
        savedObjectType: OUTPUT_SAVED_OBJECT_TYPE,
      });
      expect(soClient.delete).toHaveBeenCalled();
    });

    describe('cross-space authorization', () => {
      const mockRequest = {} as any;
      const mockAtSpaces = jest.fn();

      function mockSecurity(hasAllRequested = true) {
        mockAtSpaces.mockResolvedValue({ hasAllRequested });
        mockedAppContextService.getSecurity.mockReturnValue({
          authz: {
            mode: { useRbacForRequest: jest.fn().mockReturnValue(true) },
            actions: { api: { get: (name: string) => `api:${name}` } },
            checkPrivilegesWithRequest: jest.fn().mockReturnValue({ atSpaces: mockAtSpaces }),
          },
        } as any);
      }

      beforeEach(() => {
        jest.mocked(isSpaceAwarenessEnabled).mockResolvedValue(true);
        jest
          .mocked(getAllSpaceIds)
          .mockResolvedValue({ spaceIds: new Set(['default']), truncated: false });
        mockAtSpaces.mockReset();
        mockedAgentPolicyService.getSpacesForPoliciesUsingOutput.mockResolvedValue({
          spaceIds: new Set(['default']),
          truncated: false,
        });
        mockedPackagePolicyService.getSpacesForPoliciesUsingOutput.mockResolvedValue({
          spaceIds: new Set<string>(),
          truncated: false,
        });
      });

      it('skips authz check when request is not provided (preconfiguration path)', async () => {
        mockSecurity(false); // would reject if called
        getMockedSoClient();

        await outputService.delete('output-test');

        expect(mockAtSpaces).not.toHaveBeenCalled();
      });

      it('skips space collection and authz check when RBAC is inactive', async () => {
        mockedAppContextService.getSecurity.mockReturnValue({
          authz: {
            mode: { useRbacForRequest: jest.fn().mockReturnValue(false) },
            actions: { api: { get: (name: string) => `api:${name}` } },
            checkPrivilegesWithRequest: jest.fn().mockReturnValue({ atSpaces: mockAtSpaces }),
          },
        } as any);
        getMockedSoClient();

        await outputService.delete('output-test', { request: mockRequest });

        expect(mockedAgentPolicyService.getSpacesForPoliciesUsingOutput).not.toHaveBeenCalled();
        expect(mockAtSpaces).not.toHaveBeenCalled();
        expect(mockedAgentPolicyService.removeOutputFromAll).toHaveBeenCalled();
      });

      it('allows delete when caller holds required privileges in all affected spaces', async () => {
        mockSecurity(true);
        getMockedSoClient();

        await expect(
          outputService.delete('output-test', { request: mockRequest })
        ).resolves.not.toThrow();
        expect(mockAtSpaces).toHaveBeenCalled();
        expect(mockedAgentPolicyService.removeOutputFromAll).toHaveBeenCalled();
      });

      it('blocks delete and does not call removeOutputFromAll when caller lacks privileges', async () => {
        mockSecurity(false);
        getMockedSoClient();

        await expect(outputService.delete('output-test', { request: mockRequest })).rejects.toThrow(
          'Insufficient privileges to delete output output-test'
        );
        expect(mockedAgentPolicyService.removeOutputFromAll).not.toHaveBeenCalled();
        expect(mockedPackagePolicyService.removeOutputFromAll).not.toHaveBeenCalled();
      });

      it('throws when agent-policy list is truncated and does not mutate', async () => {
        mockSecurity(true);
        mockedAgentPolicyService.getSpacesForPoliciesUsingOutput.mockResolvedValue({
          spaceIds: new Set(['default']),
          truncated: true,
        });
        getMockedSoClient();

        await expect(outputService.delete('output-test', { request: mockRequest })).rejects.toThrow(
          /too many agent policies/
        );
        expect(mockedAgentPolicyService.removeOutputFromAll).not.toHaveBeenCalled();
      });

      it('checks integrations-all only on package-policy spaces, not on agent-only spaces', async () => {
        mockSecurity(true);
        mockedAgentPolicyService.getSpacesForPoliciesUsingOutput.mockResolvedValue({
          spaceIds: new Set(['space-a']),
          truncated: false,
        });
        mockedPackagePolicyService.getSpacesForPoliciesUsingOutput.mockResolvedValue({
          spaceIds: new Set(['space-b']),
          truncated: false,
        });
        getMockedSoClient();

        await outputService.delete('output-test', { request: mockRequest });

        // First call: agent-policy spaces only — no integrations-all required
        expect(mockAtSpaces).toHaveBeenNthCalledWith(
          1,
          ['space-a'],
          expect.objectContaining({
            kibana: expect.arrayContaining([expect.stringContaining('fleet-agent-policies-all')]),
          })
        );
        expect(mockAtSpaces).not.toHaveBeenNthCalledWith(
          1,
          expect.any(Array),
          expect.objectContaining({
            kibana: expect.arrayContaining([expect.stringContaining('integrations-all')]),
          })
        );
        // Second call: package-policy spaces — both privileges required
        expect(mockAtSpaces).toHaveBeenNthCalledWith(
          2,
          ['space-b'],
          expect.objectContaining({
            kibana: expect.arrayContaining([
              expect.stringContaining('integrations-all'),
              expect.stringContaining('fleet-agent-policies-all'),
            ]),
          })
        );
      });

      it('calls atSpaces only once (agent check) when no package policies are affected', async () => {
        mockSecurity(true);
        getMockedSoClient(); // packagePolicies spaceIds is empty by default in this block

        await outputService.delete('output-test', { request: mockRequest });

        // Only the agent-policy check fires; the package-policy check is a no-op (empty set)
        expect(mockAtSpaces).toHaveBeenCalledTimes(1);
        expect(mockAtSpaces).toHaveBeenCalledWith(
          expect.any(Array),
          expect.objectContaining({
            kibana: expect.arrayContaining([expect.stringContaining('fleet-agent-policies-all')]),
          })
        );
        expect(mockAtSpaces).not.toHaveBeenCalledWith(
          expect.any(Array),
          expect.objectContaining({
            kibana: expect.arrayContaining([expect.stringContaining('integrations-all')]),
          })
        );
      });

      it('authorizes both ids and clears them in a single pass when deleting by saved-object id', async () => {
        mockSecurity(true);
        getMockedSoClient();
        const savedObjectId = outputIdToUuid('output-test');
        const refIds = [savedObjectId, 'output-test'];

        await outputService.delete(savedObjectId, { request: mockRequest });

        for (const refId of refIds) {
          expect(mockedAgentPolicyService.getSpacesForPoliciesUsingOutput).toHaveBeenCalledWith(
            refId
          );
          expect(mockedPackagePolicyService.getSpacesForPoliciesUsingOutput).toHaveBeenCalledWith(
            refId
          );
        }
        for (const service of [mockedPackagePolicyService, mockedAgentPolicyService]) {
          expect(service.removeOutputFromAll).toHaveBeenCalledTimes(2);
          expect(service.removeOutputFromAll).toHaveBeenNthCalledWith(1, undefined, refIds, {
            force: false,
            validateOnly: true,
          });
          expect(service.removeOutputFromAll).toHaveBeenNthCalledWith(2, undefined, refIds, {
            force: false,
          });
        }
      });

      it('does not rewrite package policies when agent policy validation fails', async () => {
        mockSecurity(true);
        getMockedSoClient();
        mockedAgentPolicyService.removeOutputFromAll.mockImplementation(async (_es, _ids, opts) => {
          if (opts?.validateOnly) {
            throw new Error('agent policy cannot use the default output');
          }
        });

        await expect(outputService.delete('output-test', { request: mockRequest })).rejects.toThrow(
          /cannot use the default output/
        );

        expect(mockedPackagePolicyService.removeOutputFromAll).toHaveBeenCalledTimes(1);
        expect(mockedPackagePolicyService.removeOutputFromAll).toHaveBeenCalledWith(
          undefined,
          'output-test',
          { force: false, validateOnly: true }
        );
      });

      it('rejects an update by saved-object id when the public id is used in an unauthorized space', async () => {
        mockSecurity(true);
        const soClient = getMockedSoClient();
        const savedObjectId = outputIdToUuid('output-test');
        mockedAgentPolicyService.getSpacesForPoliciesUsingOutput.mockImplementation(
          async (refId: string) => ({
            spaceIds: new Set([refId === 'output-test' ? 'hidden-space' : 'default']),
            truncated: false,
          })
        );
        mockAtSpaces.mockImplementation(async (spaceIds: string[]) => ({
          hasAllRequested: !spaceIds.includes('hidden-space'),
        }));

        await expect(
          outputService.update(
            soClient,
            esClientMock,
            savedObjectId,
            { name: 'Renamed' },
            { fromPreconfiguration: false, request: mockRequest }
          )
        ).rejects.toThrow(/Insufficient privileges to update output/);

        expect(mockAtSpaces).toHaveBeenCalledWith(['default'], expect.anything());
        expect(mockAtSpaces).toHaveBeenCalledWith(['hidden-space'], expect.anything());
        expect(soClient.update).not.toHaveBeenCalled();
      });
    });
  });

  describe('default output authorization', () => {
    const mockRequest = {} as any;
    const mockAtSpaces = jest.fn();
    const newDefault = {
      is_default: true,
      is_default_monitoring: false,
      name: 'Test',
      type: 'elasticsearch' as const,
    };

    beforeEach(() => {
      mockedAppContextService.getEncryptedSavedObjectsSetup.mockReturnValue({
        canEncrypt: true,
      } as any);
      mockedPackagePolicyService.list.mockResolvedValue({ items: [] } as any);
      mockedAgentPolicyService.list.mockResolvedValue({ items: [] } as any);
      // A role with Fleet privileges in the default space only.
      mockAtSpaces.mockReset();
      mockAtSpaces.mockImplementation(async (spaceIds: string[]) => ({
        hasAllRequested: spaceIds.every((id) => id === 'default'),
      }));
      mockedAppContextService.getSecurity.mockReturnValue({
        authz: {
          mode: { useRbacForRequest: jest.fn().mockReturnValue(true) },
          actions: { api: { get: (name: string) => `api:${name}` } },
          checkPrivilegesWithRequest: jest.fn().mockReturnValue({
            atSpaces: mockAtSpaces,
            globally: jest.fn().mockResolvedValue({ hasAllRequested: false }),
          }),
        },
      } as any);
      jest
        .mocked(getAllSpaceIds)
        .mockResolvedValue({ spaceIds: new Set(['default', 'space-a']), truncated: false });
      mockedAgentPolicyService.getSpacesForPoliciesUsingOutput.mockResolvedValue({
        spaceIds: new Set<string>(),
        truncated: false,
      });
      mockedPackagePolicyService.getSpacesForPoliciesUsingOutput.mockResolvedValue({
        spaceIds: new Set<string>(),
        truncated: false,
      });
    });

    afterEach(() => {
      mockedAppContextService.getSecurity.mockReturnValue(undefined as any);
    });

    it('rejects creating a default output for a role scoped to one space when space awareness is on', async () => {
      jest.mocked(isSpaceAwarenessEnabled).mockResolvedValue(true);
      const soClient = getMockedSoClient();

      await expect(
        outputService.create(soClient, esClientMock, newDefault, {
          id: 'output-test',
          request: mockRequest,
        })
      ).rejects.toThrow(FleetUnauthorizedError);
      expect(soClient.create).not.toHaveBeenCalled();
    });

    it('lets a role scoped to the default space create and edit a default output when space awareness is off', async () => {
      jest.mocked(isSpaceAwarenessEnabled).mockResolvedValue(false);
      const soClient = getMockedSoClient({ defaultOutputId: 'existing-default-output' });

      await outputService.create(soClient, esClientMock, newDefault, {
        id: 'output-test',
        request: mockRequest,
      });
      await outputService.update(
        soClient,
        esClientMock,
        'existing-default-output',
        { is_default: true, name: 'Renamed' },
        { fromPreconfiguration: false, request: mockRequest }
      );

      expect(soClient.create).toHaveBeenCalled();
      expect(soClient.update).toHaveBeenCalledWith(
        expect.anything(),
        outputIdToUuid('existing-default-output'),
        { is_default: true, name: 'Renamed' }
      );
      expect(mockAtSpaces).not.toHaveBeenCalled();
    });
  });

  describe('get', () => {
    it('work with a predefined id', async () => {
      const output = await outputService.get('output-test');

      expect(esoClientMock.getDecryptedAsInternalUser).toHaveBeenCalledWith(
        'ingest-outputs',
        outputIdToUuid('output-test')
      );

      expect(output.id).toEqual('output-test');
    });

    it('should call audit logger', async () => {
      await outputService.get('existing-es-output');

      expect(mockedAuditLoggingService.writeCustomSoAuditLog).toHaveBeenCalledWith({
        action: 'get',
        name: 'Test',
        id: outputIdToUuid('existing-es-output'),
        savedObjectType: OUTPUT_SAVED_OBJECT_TYPE,
      });
    });
  });

  describe('bulkGet', () => {
    beforeEach(() => {
      jest.clearAllMocks();
    });

    it('should decrypt and return multiple outputs', async () => {
      const esoClient = getMockedEncryptedSoClient();

      esoClient.getDecryptedAsInternalUser
        .mockResolvedValueOnce({
          id: outputIdToUuid('output-1'),
          type: OUTPUT_SAVED_OBJECT_TYPE,
          attributes: { name: 'Output 1', output_id: 'output-1' },
          references: [],
        } as any)
        .mockResolvedValueOnce({
          id: outputIdToUuid('output-2'),
          type: OUTPUT_SAVED_OBJECT_TYPE,
          attributes: { name: 'Output 2', output_id: 'output-2' },
          references: [],
        } as any);

      const outputs = await outputService.bulkGet(['output-1', 'output-2']);

      expect(esoClient.getDecryptedAsInternalUser).toHaveBeenCalledTimes(2);
      expect(esoClient.getDecryptedAsInternalUser).toHaveBeenCalledWith(
        OUTPUT_SAVED_OBJECT_TYPE,
        outputIdToUuid('output-1')
      );
      expect(esoClient.getDecryptedAsInternalUser).toHaveBeenCalledWith(
        OUTPUT_SAVED_OBJECT_TYPE,
        outputIdToUuid('output-2')
      );
      expect(outputs).toHaveLength(2);
      expect(outputs[0].id).toEqual('output-1');
      expect(outputs[1].id).toEqual('output-2');
    });

    it('should filter out not found errors when ignoreNotFound is true', async () => {
      const esoClient = getMockedEncryptedSoClient();

      const notFoundError = SavedObjectsErrorHelpers.createGenericNotFoundError(
        OUTPUT_SAVED_OBJECT_TYPE,
        outputIdToUuid('output-2')
      );

      esoClient.getDecryptedAsInternalUser
        .mockResolvedValueOnce({
          id: outputIdToUuid('output-1'),
          type: OUTPUT_SAVED_OBJECT_TYPE,
          attributes: { name: 'Output 1', output_id: 'output-1' },
          references: [],
        } as any)
        .mockRejectedValueOnce(notFoundError);

      const outputs = await outputService.bulkGet(['output-1', 'output-2'], {
        ignoreNotFound: true,
      });

      expect(outputs).toHaveLength(1);
      expect(outputs[0].id).toEqual('output-1');
    });

    it('should throw error for not found when ignoreNotFound is false', async () => {
      const esoClient = getMockedEncryptedSoClient();

      const notFoundError = SavedObjectsErrorHelpers.createGenericNotFoundError(
        OUTPUT_SAVED_OBJECT_TYPE,
        outputIdToUuid('output-1')
      );

      esoClient.getDecryptedAsInternalUser.mockRejectedValue(notFoundError);

      await expect(
        outputService.bulkGet(['output-1'], { ignoreNotFound: false } as any)
      ).rejects.toThrow();
    });

    it('should handle decryption errors when ignoreNotFound is true', async () => {
      const esoClient = getMockedEncryptedSoClient();

      const notFoundError = SavedObjectsErrorHelpers.createGenericNotFoundError(
        OUTPUT_SAVED_OBJECT_TYPE,
        outputIdToUuid('output-1')
      );
      esoClient.getDecryptedAsInternalUser.mockRejectedValue(notFoundError);

      const outputs = await outputService.bulkGet(['output-1'], {
        ignoreNotFound: true,
      });

      expect(outputs).toHaveLength(0);
    });

    it('should throw decryption errors when ignoreNotFound is false', async () => {
      const esoClient = getMockedEncryptedSoClient();

      const decryptionError = new Error('Decryption failed');
      esoClient.getDecryptedAsInternalUser.mockRejectedValue(decryptionError);

      await expect(
        outputService.bulkGet(['output-1'], { ignoreNotFound: false } as any)
      ).rejects.toThrow('Decryption failed');
    });

    it('should return empty array when ids is empty', async () => {
      const esoClient = getMockedEncryptedSoClient();

      const outputs = await outputService.bulkGet([]);

      expect(esoClient.getDecryptedAsInternalUser).not.toHaveBeenCalled();
      expect(outputs).toEqual([]);
    });
  });

  describe('ensureDefaultOutput', () => {
    beforeEach(() => {
      mockedAppContextService.getEncryptedSavedObjects.mockReturnValue(esoClientMock);
    });

    it('returns the existing default output via targeted queries without decrypting all outputs', async () => {
      const soClient = getMockedSoClient({ defaultOutputId: 'existing-default-output' });

      const output = await outputService.ensureDefaultOutput(soClient, esClientMock);

      expect(output.id).toEqual('existing-default-output');
      expect(esoClientMock.createPointInTimeFinderDecryptedAsInternalUser).not.toHaveBeenCalled();
      expect(soClient.create).not.toHaveBeenCalled();
    });
  });

  describe('getDefaultDataOutputId', () => {
    it('work with a predefined id', async () => {
      const soClient = getMockedSoClient({
        defaultOutputId: 'output-test',
      });
      const defaultId = await outputService.getDefaultDataOutputId();

      expect(soClient.find).toHaveBeenCalled();

      expect(defaultId).toEqual('output-test');
    });
  });

  describe('getDefaultMonitoringOutputOd', () => {
    it('work with a predefined id', async () => {
      const soClient = getMockedSoClient({
        defaultOutputMonitoringId: 'output-test',
      });
      const defaultId = await outputService.getDefaultMonitoringOutputId();

      expect(soClient.find).toHaveBeenCalled();

      expect(defaultId).toEqual('output-test');
    });
  });

  describe('getDefaultESHosts', () => {
    afterEach(() => {
      mockedAppContextService.getConfig.mockReset();
      mockedAppContextService.getConfig.mockReset();
    });
    it('Should use cloud plugin as the source of truth for ES hosts', () => {
      // @ts-expect-error
      mockedAppContextService.getCloud.mockReturnValue({
        isCloudEnabled: true,
        cloudId: CLOUD_ID,
        elasticsearchUrl: 'https://cec6f261a74bf24ce33bb8811b84294f.us-east-1.aws.found.io:443',
      });

      mockedAppContextService.getConfig.mockReturnValue(CONFIG_WITH_ES_HOSTS);

      const hosts = outputService.getDefaultESHosts();

      expect(hosts).toEqual([
        'https://cec6f261a74bf24ce33bb8811b84294f.us-east-1.aws.found.io:443',
      ]);
    });

    it('Should use the value from the config if not in cloud', () => {
      // @ts-expect-error
      mockedAppContextService.getCloud.mockReturnValue({
        isCloudEnabled: false,
      });

      mockedAppContextService.getConfig.mockReturnValue(CONFIG_WITH_ES_HOSTS);

      const hosts = outputService.getDefaultESHosts();

      expect(hosts).toEqual(['http://host1.com']);
    });

    it('Should use the default value if there is no config', () => {
      // @ts-expect-error
      mockedAppContextService.getCloud.mockReturnValue({
        isCloudEnabled: false,
      });

      mockedAppContextService.getConfig.mockReturnValue(CONFIG_WITHOUT_ES_HOSTS);

      const hosts = outputService.getDefaultESHosts();

      expect(hosts).toEqual(['http://localhost:9200']);
    });
  });

  describe('getLatestOutputHealth', () => {
    let soClient: any;
    beforeEach(() => {
      soClient = getMockedSoClient();
    });

    it('should return unknown state if no hits', async () => {
      esClientMock.search.mockResolvedValue({
        hits: {
          hits: [],
        },
      } as any);

      const response = await outputService.getLatestOutputHealth(esClientMock, 'id');

      expect(response).toEqual({
        state: 'UNKNOWN',
        message: '',
        timestamp: '',
      });
    });

    it('should return state from hits', async () => {
      esClientMock.search.mockResolvedValue({
        hits: {
          hits: [
            {
              _source: {
                state: 'DEGRADED',
                message: 'connection error',
                '@timestamp': '2023-11-30T14:25:31Z',
              },
            },
          ],
        },
      } as any);

      const response = await outputService.getLatestOutputHealth(esClientMock, 'id');

      expect(response).toEqual({
        state: 'DEGRADED',
        message: 'connection error',
        timestamp: '2023-11-30T14:25:31Z',
      });
    });

    it('should apply range filter if updated_at available', async () => {
      const updatedAt = '2023-11-30T14:25:31Z';
      soClient.get.mockResolvedValue(
        mockOutputSO(
          'id',
          {
            type: 'remote_elasticsearch',
          },
          updatedAt
        )
      );

      await outputService.getLatestOutputHealth(esClientMock, 'id');

      expect((esClientMock.search.mock.lastCall?.[0] as any)?.query.bool.must).toEqual([
        {
          range: {
            '@timestamp': {
              gte: updatedAt,
            },
          },
        },
      ]);
    });

    it('should not apply range filter if updated_at is not available', async () => {
      soClient.get.mockResolvedValue(
        mockOutputSO('id', {
          type: 'remote_elasticsearch',
        })
      );

      await outputService.getLatestOutputHealth(esClientMock, 'id');

      expect((esClientMock.search.mock.lastCall?.[0] as any)?.query.bool.must).toEqual([]);
    });

    it('should not apply range filter if output query returns error', async () => {
      soClient.get.mockResolvedValue({ error: { message: 'error' } });

      await outputService.getLatestOutputHealth(esClientMock, 'id');

      expect((esClientMock.search.mock.lastCall?.[0] as any)?.query.bool.must).toEqual([]);
    });
  });

  describe('backfillAllOutputPresets', () => {
    beforeEach(() => {
      // Ensure the encrypted saved objects client mock is set up
      mockedAppContextService.getEncryptedSavedObjects.mockReturnValue(esoClientMock);
      mockedAgentPolicyService.bumpAllAgentPoliciesForOutput.mockClear();
    });

    it('backfills the preset for ES outputs that are missing one without decrypting all outputs', async () => {
      mockedPackagePolicyService.list.mockResolvedValue({ items: [] } as any);
      const soClient = getMockedSoClient({});
      soClient.find.mockResolvedValue({
        page: 1,
        per_page: SO_SEARCH_LIMIT,
        total: 1,
        saved_objects: [
          {
            ...mockOutputSO('output-without-preset', {
              is_preconfigured: false,
              type: 'elasticsearch',
            }),
            score: 0,
          },
        ],
      });

      await expect(
        outputService.backfillAllOutputPresets(soClient, esClientMock)
      ).resolves.not.toThrow();

      expect(soClient.find).toHaveBeenCalledWith(
        expect.objectContaining({
          type: OUTPUT_SAVED_OBJECT_TYPE,
          filter: expect.stringContaining('not ingest-outputs.attributes.preset:*'),
        })
      );
      expect(esoClientMock.createPointInTimeFinderDecryptedAsInternalUser).not.toHaveBeenCalled();
      expect(soClient.update).toHaveBeenCalledWith(
        OUTPUT_SAVED_OBJECT_TYPE,
        outputIdToUuid('output-without-preset'),
        expect.objectContaining({ preset: 'balanced' })
      );
      expect(mockedAgentPolicyService.bumpAllAgentPoliciesForOutput).toHaveBeenCalled();
    });

    it('exits early without updating anything when no outputs are missing a preset', async () => {
      mockedPackagePolicyService.list.mockResolvedValue({ items: [] } as any);
      const soClient = getMockedSoClient({});
      soClient.find.mockResolvedValue({
        page: 1,
        per_page: SO_SEARCH_LIMIT,
        total: 0,
        saved_objects: [],
      });

      await expect(
        outputService.backfillAllOutputPresets(soClient, esClientMock)
      ).resolves.not.toThrow();

      expect(soClient.update).not.toHaveBeenCalled();
      expect(mockedAgentPolicyService.bumpAllAgentPoliciesForOutput).not.toHaveBeenCalled();
    });
  });

  describe('listPreconfigured', () => {
    it('should return only preconfigured outputs with secret fields stripped', async () => {
      const soClient = getMockedSoClient();
      soClient.find.mockResolvedValue({
        page: 1,
        per_page: 10000,
        total: 3,
        saved_objects: [
          {
            score: 0,
            ...mockOutputSO('preconfigured-es', {
              type: 'elasticsearch',
              is_preconfigured: true,
              ssl: 'encrypted-ciphertext',
            }),
          },
          {
            score: 0,
            ...mockOutputSO('non-preconfigured-es', {
              type: 'elasticsearch',
              is_preconfigured: false,
            }),
          },
          {
            score: 0,
            ...mockOutputSO('preconfigured-kafka', {
              type: 'kafka',
              is_preconfigured: true,
              password: 'encrypted-ciphertext',
              kibana_api_key: 'encrypted-ciphertext',
            }),
          },
        ],
      });

      const result = await outputService.listPreconfigured();

      expect(result.items).toHaveLength(2);
      expect(result.items.map((o) => o.id)).toEqual(
        expect.arrayContaining(['preconfigured-es', 'preconfigured-kafka'])
      );
      expect(result.items.find((o) => o.id === 'non-preconfigured-es')).toBeUndefined();

      for (const item of result.items) {
        expect(item).not.toHaveProperty('ssl');
        expect(item).not.toHaveProperty('password');
        expect(item).not.toHaveProperty('kibana_api_key');
      }
    });
  });

  describe('outputSavedObjectToOutput', () => {
    it('should leave out the OTLP queue settings that an update removed, but keep the opt-outs', () => {
      const so = mockOutputSO('output-test', {
        type: 'otlp',
        otlp_exporter: {
          protocol: 'grpc',
          endpoint: 'collector.example.com:4317',
          sending_queue: {
            enabled: null,
            sizer: null,
            wait_for_result: null,
            block_on_overflow: null,
            queue_size: null,
            batch: { sizer: null, min_size: null },
          },
        },
      } as any);

      expect((outputSavedObjectToOutput(so) as any).otlp_exporter.sending_queue).toEqual({
        queue_size: null,
        batch: { min_size: null },
      });

      const optedOut = mockOutputSO('output-test', {
        type: 'otlp',
        otlp_exporter: {
          protocol: 'grpc',
          endpoint: 'collector.example.com:4317',
          sending_queue: null,
        },
      } as any);
      expect((outputSavedObjectToOutput(optedOut) as any).otlp_exporter.sending_queue).toBeNull();
    });

    it('should read an OTLP queue whose batch was reset as an output that can be sent back', () => {
      // what an update with `batch: {}` writes over a stored batch
      const so = mockOutputSO('output-test', {
        type: 'otlp',
        is_default: false,
        is_default_monitoring: false,
        otlp_exporter: {
          protocol: 'grpc',
          endpoint: 'collector.example.com:4317',
          sending_queue: {
            sizer: 'items',
            queue_size: 10_000,
            batch: { sizer: null, min_size: null },
          },
        },
      } as any);

      const output = outputSavedObjectToOutput(so) as any;

      expect(() => OutputResponseSchema.validate({ item: output })).not.toThrow();
      expect(() =>
        UpdateOutputSchema.validate({ type: 'otlp', otlp_exporter: output.otlp_exporter })
      ).not.toThrow();
    });

    it.each([
      ['keeps a batch that is turned off', null, null],
      ['keeps a batch without settings, which batches with the defaults', { sizer: null }, {}],
    ])('should read the OTLP queue: %s', (_label, batch, expected) => {
      const so = mockOutputSO('output-test', {
        type: 'otlp',
        otlp_exporter: {
          protocol: 'grpc',
          endpoint: 'collector.example.com:4317',
          sending_queue: { batch },
        },
      } as any);

      expect((outputSavedObjectToOutput(so) as any).otlp_exporter.sending_queue.batch).toEqual(
        expected
      );
    });

    it('should return output object with parsed SSL when SSL is a valid JSON string', () => {
      const so = mockOutputSO('output-test', {
        type: 'elasticsearch',
        ssl: '{ "certificate": "cert", "key": "key" }',
      });

      const output = outputSavedObjectToOutput(so) as NewElasticsearchOutput;

      expect(output.ssl).toEqual({ certificate: 'cert', key: 'key' });
    });

    it('should return output object with no SSL field when SSL is an invalid JSON string', () => {
      const so = mockOutputSO('output-test', {
        type: 'elasticsearch',
        ssl: 'invalid-json',
      });

      const output = outputSavedObjectToOutput(so) as NewElasticsearchOutput;

      expect(output.ssl).toEqual(undefined);
      expect(mockedLogger.warn).toHaveBeenCalledWith(
        expect.stringContaining(`Unable to parse ssl for output ${so.id}`)
      );
    });

    it('should return output object with no SSL field when SSL is not a string', () => {
      const so = mockOutputSO('output-test', {
        type: 'elasticsearch',
        ssl: { certificate: 'cert', key: 'key' },
      });

      const output = outputSavedObjectToOutput(so) as NewElasticsearchOutput;

      expect(output.ssl).toEqual(undefined);
    });

    it('should use canonical output_id even when attributes contain a poisoned id field', () => {
      const so = mockOutputSO('output-test', {
        type: 'elasticsearch',
        id: '../../../malicious-id',
      });

      const output = outputSavedObjectToOutput(so);

      expect(output.id).toBe('output-test');
    });

    it('should use so.id as fallback when output_id is absent, not attributes.id', () => {
      const so = {
        id: 'uuid-fallback',
        type: 'ingest-outputs',
        references: [],
        attributes: {
          name: 'Test',
          type: 'elasticsearch',
          id: 'poisoned-id',
        },
      };

      const output = outputSavedObjectToOutput(so as any);

      expect(output.id).toBe('uuid-fallback');
    });

    it('OTLP branch: canonical output_id wins over poisoned attributes.id', () => {
      const so = mockOutputSO('otlp-output-test', {
        type: 'otlp',
        id: 'poisoned-otlp-id',
        otlp_exporter: {
          endpoint: 'https://otel.example.com:4317',
          protocol: 'grpc',
        },
      });

      const output = outputSavedObjectToOutput(so);

      expect(output.id).toBe('otlp-output-test');
    });

    it('OTLP branch: drops the headers that an update removed', () => {
      const so = mockOutputSO('otlp-output-test', {
        type: 'otlp',
        otlp_exporter: {
          endpoint: 'https://otel.example.com:4317',
          protocol: 'grpc',
          headers: { 'x-a': '1', 'x-b': null },
        },
      });

      const output = outputSavedObjectToOutput(so);

      expect((output as any).otlp_exporter.headers).toEqual({ 'x-a': '1' });
    });

    it('OTLP branch: uses so.id fallback when output_id absent and attributes.id is poisoned', () => {
      const so = {
        id: 'otlp-uuid-fallback',
        type: 'ingest-outputs',
        references: [],
        attributes: {
          name: 'Test OTLP',
          type: 'otlp',
          id: 'poisoned-otlp-id',
          otlp_exporter: {
            endpoint: 'https://otel.example.com:4317',
            protocol: 'grpc',
          },
        },
      };

      const output = outputSavedObjectToOutput(so as any);

      expect(output.id).toBe('otlp-uuid-fallback');
    });
  });

  describe('getAgentAndPolicyCountForOutput', () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();

    async function* makeIdPages(...pages: string[][]): AsyncIterable<string[]> {
      for (const page of pages) {
        yield page;
      }
    }

    async function* makePkgPages(
      ...pages: Array<Array<{ policy_ids: string[] }>>
    ): AsyncIterable<Array<{ policy_ids: string[] }>> {
      for (const page of pages) {
        yield page;
      }
    }

    const MOCK_RUNTIME_MAPPINGS = { status: { type: 'keyword', script: { source: '...' } } };

    beforeEach(() => {
      getMockedSoClient();
      mockedGetAgentCountForAgentPolicies.mockReset();
      mockedGetAgentCountForAgentPolicies.mockResolvedValue({});
      mockedAgentPolicyService.fetchAllAgentPolicyIds.mockReset();
      mockedAgentPolicyService.fetchAllAgentPolicyIds.mockResolvedValue(makeIdPages([]));
      mockedPackagePolicyService.fetchAllItems.mockReset();
      mockedPackagePolicyService.fetchAllItems.mockResolvedValue(makePkgPages([]) as any);
      mockedBuildAgentStatusRuntimeField.mockReset();
      mockedBuildAgentStatusRuntimeField.mockResolvedValue(MOCK_RUNTIME_MAPPINGS as any);
    });

    it('returns zero counts when no policies reference the output', async () => {
      const result = await outputService.getAgentAndPolicyCountForOutput(esClient, {
        id: 'output-test',
        is_default: false,
      } as any);

      expect(result).toEqual({ agentPolicyCount: 0, agentCount: 0 });
      expect(mockedGetAgentCountForAgentPolicies).not.toHaveBeenCalled();
    });

    it('includes monitoring_output_id in kuery for non-default output', async () => {
      mockedAgentPolicyService.fetchAllAgentPolicyIds.mockResolvedValue(
        makeIdPages(['policy-monitoring-only'])
      );
      mockedGetAgentCountForAgentPolicies.mockResolvedValue({ 'policy-monitoring-only': 4 });

      const result = await outputService.getAgentAndPolicyCountForOutput(esClient, {
        id: 'output-test',
        is_default: false,
      } as any);

      const kuery = mockedAgentPolicyService.fetchAllAgentPolicyIds.mock.calls[0][1]
        ?.kuery as string;
      expect(kuery).toContain('monitoring_output_id:"output-test"');
      expect(kuery).toContain('data_output_id:"output-test"');
      expect(kuery).not.toContain('not fleet-agent-policies.data_output_id:*');
      expect(result).toEqual({ agentPolicyCount: 1, agentCount: 4 });
    });

    it('adds is_default fallback clause for default output', async () => {
      await outputService.getAgentAndPolicyCountForOutput(esClient, {
        id: 'output-test',
        is_default: true,
      } as any);

      const kuery = mockedAgentPolicyService.fetchAllAgentPolicyIds.mock.calls[0][1]
        ?.kuery as string;
      expect(kuery).toContain('not fleet-agent-policies.data_output_id:*');
    });

    it('adds is_default_monitoring fallback clause for default monitoring output', async () => {
      await outputService.getAgentAndPolicyCountForOutput(esClient, {
        id: 'output-test',
        is_default: false,
        is_default_monitoring: true,
      } as any);

      const kuery = mockedAgentPolicyService.fetchAllAgentPolicyIds.mock.calls[0][1]
        ?.kuery as string;
      expect(kuery).toContain('not fleet-agent-policies.monitoring_output_id:*');
      expect(kuery).not.toContain('not fleet-agent-policies.data_output_id:*');
    });

    it('includes package-policy-derived policy IDs', async () => {
      mockedPackagePolicyService.fetchAllItems.mockResolvedValue(
        makePkgPages([{ policy_ids: ['policy-from-pkg'] }]) as any
      );
      mockedGetAgentCountForAgentPolicies.mockResolvedValue({ 'policy-from-pkg': 2 });

      const result = await outputService.getAgentAndPolicyCountForOutput(esClient, {
        id: 'output-test',
        is_default: false,
      } as any);

      expect(mockedGetAgentCountForAgentPolicies).toHaveBeenCalledWith(
        esClient,
        expect.arrayContaining(['policy-from-pkg']),
        { runtimeMappings: MOCK_RUNTIME_MAPPINGS }
      );
      expect(result).toEqual({ agentPolicyCount: 1, agentCount: 2 });
    });

    it('deduplicates policy IDs present in both direct and package-policy results', async () => {
      mockedAgentPolicyService.fetchAllAgentPolicyIds.mockResolvedValue(
        makeIdPages(['shared-policy'])
      );
      mockedPackagePolicyService.fetchAllItems.mockResolvedValue(
        makePkgPages([{ policy_ids: ['shared-policy', 'extra-policy'] }]) as any
      );
      mockedGetAgentCountForAgentPolicies.mockResolvedValue({
        'shared-policy': 1,
        'extra-policy': 3,
      });

      const result = await outputService.getAgentAndPolicyCountForOutput(esClient, {
        id: 'output-test',
        is_default: false,
      } as any);

      const calledIds = mockedGetAgentCountForAgentPolicies.mock.calls[0][1] as string[];
      expect(calledIds.filter((id) => id === 'shared-policy')).toHaveLength(1);
      expect(result).toEqual({ agentPolicyCount: 2, agentCount: 4 });
    });

    it('sums agent counts across all policies and iterates multiple pages', async () => {
      mockedAgentPolicyService.fetchAllAgentPolicyIds.mockResolvedValue(
        makeIdPages(['p1'], ['p2'])
      );
      mockedGetAgentCountForAgentPolicies.mockResolvedValue({ p1: 10, p2: 5 });

      const result = await outputService.getAgentAndPolicyCountForOutput(esClient, {
        id: 'output-test',
        is_default: false,
      } as any);

      expect(result).toEqual({ agentPolicyCount: 2, agentCount: 15 });
    });

    it('passes prebuilt runtimeMappings to each chunk to exclude stale-checkin agents', async () => {
      mockedAgentPolicyService.fetchAllAgentPolicyIds.mockResolvedValue(makeIdPages(['p1']));
      mockedGetAgentCountForAgentPolicies.mockResolvedValue({ p1: 5 });

      await outputService.getAgentAndPolicyCountForOutput(esClient, {
        id: 'output-test',
        is_default: false,
      } as any);

      expect(mockedBuildAgentStatusRuntimeField).toHaveBeenCalledTimes(1);
      expect(mockedGetAgentCountForAgentPolicies).toHaveBeenCalledWith(
        esClient,
        expect.any(Array),
        { runtimeMappings: MOCK_RUNTIME_MAPPINGS }
      );
    });

    it('chunks IDs into batches of 1000 to avoid ES max_buckets limit', async () => {
      const ids = Array.from({ length: 1500 }, (_, i) => `policy-${i}`);
      mockedAgentPolicyService.fetchAllAgentPolicyIds.mockResolvedValue(makeIdPages(ids));
      mockedGetAgentCountForAgentPolicies.mockResolvedValue({});

      await outputService.getAgentAndPolicyCountForOutput(esClient, {
        id: 'output-test',
        is_default: false,
      } as any);

      expect(mockedGetAgentCountForAgentPolicies).toHaveBeenCalledTimes(2);
      expect(mockedGetAgentCountForAgentPolicies.mock.calls[0][1]).toHaveLength(1000);
      expect(mockedGetAgentCountForAgentPolicies.mock.calls[1][1]).toHaveLength(500);
    });
  });
});

describe('withRemovedOtlpHeaders', () => {
  it('sets the stored headers missing from the update to null', () => {
    expect(withRemovedOtlpHeaders({ 'x-a': '1' }, { 'x-a': '0', 'x-b': '2' })).toEqual({
      'x-a': '1',
      'x-b': null,
    });
  });

  it('returns the headers as they are when no stored header is removed', () => {
    const headers = { 'x-a': '1' };
    expect(withRemovedOtlpHeaders(headers, { 'x-a': '0' })).toBe(headers);
    expect(withRemovedOtlpHeaders(headers, null)).toBe(headers);
    expect(withRemovedOtlpHeaders(headers, undefined)).toBe(headers);
  });

  it('removes every stored header with an empty map', () => {
    expect(withRemovedOtlpHeaders({}, { 'x-a': '1' })).toEqual({ 'x-a': null });
  });
});
