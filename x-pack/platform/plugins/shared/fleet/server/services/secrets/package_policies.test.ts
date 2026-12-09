/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v4 as uuidv4 } from 'uuid';
import { elasticsearchServiceMock, savedObjectsClientMock } from '@kbn/core/server/mocks';
import { fromKueryExpression } from '@kbn/es-query';

import { appContextService } from '../app_context';
import { createAppContextStartContractMock } from '../../mocks';
import { packagePolicyService } from '../package_policy';
import type {
  NewPackagePolicy,
  PackageInfo,
  PackagePolicy,
  UpdatePackagePolicy,
} from '../../types';

import {
  getPolicySecretPaths,
  diffSecretPaths,
  extractAndWriteSecrets,
  extractAndUpdateSecrets,
  assertSecretIdsReusable,
  findPackagePoliciesUsingSecrets,
  deleteSecretsIfNotReferenced,
} from './package_policies';

jest.mock('../package_policy');
jest.mock('./fleet_policies', () => ({
  findFleetPoliciesUsingSecrets: jest
    .fn()
    .mockResolvedValue({ referencedIds: new Set(), checkFailed: false }),
}));

const mockedPackagePolicyService = packagePolicyService as jest.Mocked<typeof packagePolicyService>;

import { findFleetPoliciesUsingSecrets } from './fleet_policies';

const mockedFindFleetPolicies = findFleetPoliciesUsingSecrets as jest.MockedFunction<
  typeof findFleetPoliciesUsingSecrets
>;

describe('Package policy secrets', () => {
  let mockContract: ReturnType<typeof createAppContextStartContractMock>;

  beforeEach(async () => {
    // prevents `Logger not set.` and other appContext errors
    mockContract = createAppContextStartContractMock();
    appContextService.start(mockContract);
  });

  describe('getPolicySecretPaths', () => {
    describe('integration package with one policy template', () => {
      const mockIntegrationPackage = {
        name: 'mock-package',
        title: 'Mock package',
        version: '0[0].0',
        description: 'description',
        type: 'integration',
        status: 'not_installed',
        vars: [
          { name: 'pkg-secret-1', type: 'text', secret: true },
          { name: 'pkg-secret-2', type: 'text', secret: true },
          { name: 'pkg-multi-secret', type: 'text', multi: true, secret: true },
        ],
        data_streams: [
          {
            dataset: 'somedataset',
            streams: [
              {
                input: 'foo',
                title: 'Foo',
                vars: [
                  { name: 'stream-secret-1', type: 'text', secret: true },
                  { name: 'stream-secret-2', type: 'text', secret: true },
                  { name: 'stream-multi-secret', type: 'text', multi: true, secret: true },
                ],
              },
            ],
          },
        ],
        policy_templates: [
          {
            name: 'pkgPolicy1',
            title: 'Package policy 1',
            description: 'test package policy',
            inputs: [
              {
                type: 'foo',
                title: 'Foo',
                vars: [
                  { default: 'foo-input-var-value', name: 'foo-input-var-name', type: 'text' },
                  {
                    name: 'input-secret-1',
                    type: 'text',
                    secret: true,
                  },
                  {
                    name: 'input-secret-2',
                    type: 'text',
                    secret: true,
                  },
                  {
                    name: 'input-multi-secret',
                    type: 'text',
                    multi: true,
                    secret: true,
                  },
                  { name: 'foo-input3-var-name', type: 'text', multi: true },
                ],
              },
            ],
          },
        ],
      } as unknown as PackageInfo;

      it('policy with package level secret vars', () => {
        const packagePolicy = {
          vars: {
            'pkg-secret-1': {
              value: 'pkg-secret-1-val',
            },
            'pkg-secret-2': {
              value: 'pkg-secret-2-val',
            },
            'pkg-multi-secret': {
              value: ['pkg-multi-secret-val1', 'pkg-multi-secret-val2'],
            },
          },
          inputs: [],
        } as unknown as NewPackagePolicy;

        expect(getPolicySecretPaths(packagePolicy, mockIntegrationPackage)).toEqual([
          {
            path: ['vars', 'pkg-secret-1'],
            value: {
              value: 'pkg-secret-1-val',
            },
          },
          {
            path: ['vars', 'pkg-secret-2'],
            value: {
              value: 'pkg-secret-2-val',
            },
          },
          {
            path: ['vars', 'pkg-multi-secret'],
            value: {
              value: ['pkg-multi-secret-val1', 'pkg-multi-secret-val2'],
            },
          },
        ]);
      });
      it('policy with package level secret vars and only one set', () => {
        const packagePolicy = {
          vars: {
            'pkg-secret-1': {
              value: 'pkg-secret-1-val',
            },
          },
          inputs: [],
        } as unknown as NewPackagePolicy;

        expect(getPolicySecretPaths(packagePolicy, mockIntegrationPackage)).toEqual([
          {
            path: ['vars', 'pkg-secret-1'],
            value: {
              value: 'pkg-secret-1-val',
            },
          },
        ]);
      });
      it('policy with input level secret vars', () => {
        const packagePolicy = {
          inputs: [
            {
              type: 'foo',
              policy_template: 'pkgPolicy1',
              vars: {
                'input-secret-1': {
                  value: 'input-secret-1-val',
                },
                'input-secret-2': {
                  value: 'input-secret-2-val',
                },
                'input-multi-secret': {
                  value: ['input-multi-secret-val1', 'input-multi-secret-val2'],
                },
              },
              streams: [],
            },
          ],
        } as unknown as NewPackagePolicy;

        expect(getPolicySecretPaths(packagePolicy, mockIntegrationPackage)).toEqual([
          {
            path: ['inputs', '0', 'vars', 'input-secret-1'],
            value: { value: 'input-secret-1-val' },
          },
          {
            path: ['inputs', '0', 'vars', 'input-secret-2'],
            value: { value: 'input-secret-2-val' },
          },
          {
            path: ['inputs', '0', 'vars', 'input-multi-secret'],
            value: { value: ['input-multi-secret-val1', 'input-multi-secret-val2'] },
          },
        ]);
      });
      it('stream level secret vars', () => {
        const packagePolicy = {
          inputs: [
            {
              type: 'foo',
              policy_template: 'pkgPolicy1',
              streams: [
                {
                  data_stream: {
                    dataset: 'somedataset',
                    type: 'logs',
                  },
                  vars: {
                    'stream-secret-1': {
                      value: 'stream-secret-1-value',
                    },
                    'stream-secret-2': {
                      value: 'stream-secret-2-value',
                    },
                    'stream-multi-secret': {
                      value: ['stream-multi-secret-val1', 'stream-multi-secret-val2'],
                    },
                  },
                },
              ],
            },
          ],
        } as unknown as NewPackagePolicy;

        expect(getPolicySecretPaths(packagePolicy, mockIntegrationPackage)).toEqual([
          {
            path: ['inputs', '0', 'streams', '0', 'vars', 'stream-secret-1'],
            value: { value: 'stream-secret-1-value' },
          },
          {
            path: ['inputs', '0', 'streams', '0', 'vars', 'stream-secret-2'],
            value: { value: 'stream-secret-2-value' },
          },
          {
            path: ['inputs', '0', 'streams', '0', 'vars', 'stream-multi-secret'],
            value: { value: ['stream-multi-secret-val1', 'stream-multi-secret-val2'] },
          },
        ]);
      });

      it('variables with dot notated names', () => {
        const mockPackageWithDotNotatedVariables = {
          name: 'mock-dot-package',
          title: 'Mock dot package',
          version: '0.0.0',
          description: 'description',
          type: 'integration',
          status: 'not_installed',
          vars: [
            { name: 'dot-notation.pkg-secret-1', type: 'text', secret: true },
            { name: 'dot-notation.pkg-secret-2', type: 'text', secret: true },
          ],
          data_streams: [
            {
              dataset: 'somedataset',
              streams: [
                {
                  input: 'foo',
                  title: 'Foo',
                  vars: [
                    { name: 'dot-notation.stream-secret-1', type: 'text', secret: true },
                    { name: 'dot-notation.stream-secret-2', type: 'text', secret: true },
                  ],
                },
              ],
            },
          ],
          policy_templates: [
            {
              name: 'pkgPolicy1',
              title: 'Package policy 1',
              description: 'test package policy',
              inputs: [
                {
                  type: 'foo',
                  title: 'Foo',
                  vars: [
                    {
                      default: 'foo-input-var-value',
                      name: 'dot-notation.foo-input-var-name',
                      type: 'text',
                    },
                    {
                      name: 'dot-notation.input-secret-1',
                      type: 'text',
                      secret: true,
                    },
                    {
                      name: 'dot-notation.input-secret-2',
                      type: 'text',
                      secret: true,
                    },
                    { name: 'dot-notation.foo-input3-var-name', type: 'text', multi: true },
                  ],
                },
              ],
            },
          ],
        } as unknown as PackageInfo;
        const policy = {
          vars: {
            'dot-notation.pkg-secret-1': {
              value: 'Package level secret 1',
            },
            'dot-notation.pkg-secret-2': {
              value: 'Package level secret 2',
            },
          },
          inputs: [
            {
              type: 'foo',
              policy_template: 'pkgPolicy1',
              enabled: false,
              vars: {
                'dot-notation.foo-input-var-name': { value: 'foo' },
                'dot-notation.input-secret-1': { value: 'Input level secret 1' },
                'dot-notation.input-secret-2': { value: 'Input level secret 2' },
                'dot-notation.input3-var-name': { value: 'bar' },
              },
              streams: [
                {
                  data_stream: { type: 'foo', dataset: 'somedataset' },
                  vars: {
                    'dot-notation.stream-secret-1': { value: 'Stream secret 1' },
                    'dot-notation.stream-secret-2': { value: 'Stream secret 2' },
                  },
                },
              ],
            },
          ],
        };

        expect(
          getPolicySecretPaths(
            policy as unknown as NewPackagePolicy,
            mockPackageWithDotNotatedVariables as unknown as PackageInfo
          )
        ).toEqual([
          {
            path: ['vars', 'dot-notation.pkg-secret-1'],
            value: { value: 'Package level secret 1' },
          },
          {
            path: ['vars', 'dot-notation.pkg-secret-2'],
            value: { value: 'Package level secret 2' },
          },
          {
            path: ['inputs', '0', 'vars', 'dot-notation.input-secret-1'],
            value: { value: 'Input level secret 1' },
          },
          {
            path: ['inputs', '0', 'vars', 'dot-notation.input-secret-2'],
            value: { value: 'Input level secret 2' },
          },
          {
            path: ['inputs', '0', 'streams', '0', 'vars', 'dot-notation.stream-secret-1'],
            value: { value: 'Stream secret 1' },
          },
          {
            path: ['inputs', '0', 'streams', '0', 'vars', 'dot-notation.stream-secret-2'],
            value: { value: 'Stream secret 2' },
          },
        ]);
      });
    });

    describe('integration package with multiple policy templates (e.g AWS)', () => {
      const miniAWsPackage = {
        name: 'aws',
        title: 'AWS',
        version: '0.5.3',
        release: 'beta',
        description: 'AWS Integration',
        type: 'integration',
        policy_templates: [
          {
            name: 'billing',
            title: 'AWS Billing',
            description: 'Collect AWS billing metrics',
            data_streams: ['billing'],
            inputs: [
              {
                type: 'aws/metrics',
                title: 'Collect billing metrics',
                description: 'Collect billing metrics',
                input_group: 'metrics',
                vars: [
                  {
                    name: 'password',
                    type: 'text',
                    secret: true,
                  },
                ],
              },
            ],
          },
          {
            name: 'cloudtrail',
            title: 'AWS Cloudtrail',
            description: 'Collect logs from AWS Cloudtrail',
            data_streams: ['cloudtrail'],
            inputs: [
              {
                type: 's3',
                title: 'Collect logs from Cloudtrail service',
                description: 'Collecting Cloudtrail logs using S3 input',
                input_group: 'logs',
                vars: [
                  {
                    name: 'password',
                    type: 'text',
                    secret: true,
                  },
                ],
              },
              {
                type: 'httpjson',
                title: 'Collect logs from third-party REST API (experimental)',
                description: 'Collect logs from third-party REST API (experimental)',
                input_group: 'logs',
                vars: [
                  {
                    name: 'password',
                    type: 'text',
                    secret: true,
                  },
                ],
              },
            ],
          },
        ],
        vars: [
          {
            name: 'secret_access_key',
            type: 'text',
            title: 'Secret Access Key',
            multi: false,
            required: false,
            show_user: false,
            secret: true,
          },
        ],
        data_streams: [
          {
            type: 'metrics',
            dataset: 'aws.billing',
            title: 'AWS billing metrics',
            release: 'beta',
            streams: [
              {
                input: 'aws/metrics',
                vars: [
                  {
                    name: 'password',
                    type: 'text',
                    secret: true,
                  },
                ],
                template_path: 'stream.yml.hbs',
                title: 'AWS Billing metrics',
                description: 'Collect AWS billing metrics',
                enabled: true,
              },
            ],
            package: 'aws',
            path: 'billing',
          },
          {
            type: 'logs',
            dataset: 'aws.cloudtrail',
            title: 'AWS CloudTrail logs',
            release: 'beta',
            ingest_pipeline: 'default',
            streams: [
              {
                input: 's3',
                vars: [
                  {
                    name: 'password',
                    type: 'text',
                    secret: true,
                  },
                ],
                template_path: 's3.yml.hbs',
              },
              {
                input: 'httpjson',
                vars: [
                  {
                    name: 'username',
                    type: 'text',
                    title: 'Splunk REST API Username',
                    multi: false,
                    required: true,
                    show_user: true,
                  },
                  {
                    name: 'password',
                    type: 'password',
                    title: 'Splunk REST API Password',
                    multi: false,
                    required: true,
                    show_user: true,
                    secret: true,
                  },
                ],
                template_path: 'httpjson.yml.hbs',
              },
            ],
            package: 'aws',
            path: 'cloudtrail',
          },
        ],
      } as PackageInfo;
      it('single policy with package + input + stream level secret var', () => {
        const policy = {
          vars: {
            secret_access_key: {
              value: 'my_secret_access_key',
            },
          },
          inputs: [
            {
              type: 'aws/metrics',
              policy_template: 'billing',
              enabled: true,
              vars: {
                password: { value: 'billing_input_password', type: 'text' },
              },
              streams: [
                {
                  enabled: true,
                  data_stream: { type: 'metrics', dataset: 'aws.billing' },
                  vars: {
                    password: { value: 'billing_stream_password', type: 'text' },
                  },
                },
              ],
            },
          ],
        };
        expect(
          getPolicySecretPaths(
            policy as unknown as NewPackagePolicy,
            miniAWsPackage as unknown as PackageInfo
          )
        ).toEqual([
          {
            path: ['vars', 'secret_access_key'],
            value: {
              value: 'my_secret_access_key',
            },
          },
          {
            path: ['inputs', '0', 'vars', 'password'],
            value: {
              type: 'text',
              value: 'billing_input_password',
            },
          },
          {
            path: ['inputs', '0', 'streams', '0', 'vars', 'password'],
            value: {
              type: 'text',
              value: 'billing_stream_password',
            },
          },
        ]);
      });
      it('double policy with package + input + stream level secret var', () => {
        const policy = {
          vars: {
            secret_access_key: {
              value: 'my_secret_access_key',
            },
          },
          inputs: [
            {
              type: 'httpjson',
              policy_template: 'cloudtrail',
              enabled: false,
              vars: {
                password: { value: 'cloudtrail_httpjson_input_password' },
              },
              streams: [
                {
                  data_stream: { type: 'logs', dataset: 'aws.cloudtrail' },
                  vars: {
                    username: { value: 'hop_dev' },
                    password: { value: 'cloudtrail_httpjson_stream_password' },
                  },
                },
              ],
            },
            {
              type: 's3',
              policy_template: 'cloudtrail',
              enabled: true,
              vars: {
                password: { value: 'cloudtrail_s3_input_password' },
              },
              streams: [
                {
                  enabled: true,
                  data_stream: { type: 'logs', dataset: 'aws.cloudtrail' },
                  vars: {
                    password: { value: 'cloudtrail_s3_stream_password' },
                  },
                },
              ],
            },
          ],
        };

        expect(
          getPolicySecretPaths(
            policy as unknown as NewPackagePolicy,
            miniAWsPackage as unknown as PackageInfo
          )
        ).toEqual([
          {
            path: ['vars', 'secret_access_key'],
            value: {
              value: 'my_secret_access_key',
            },
          },
          {
            path: ['inputs', '0', 'vars', 'password'],
            value: {
              value: 'cloudtrail_httpjson_input_password',
            },
          },
          {
            path: ['inputs', '0', 'streams', '0', 'vars', 'password'],
            value: {
              value: 'cloudtrail_httpjson_stream_password',
            },
          },
          {
            path: ['inputs', '1', 'vars', 'password'],
            value: {
              value: 'cloudtrail_s3_input_password',
            },
          },
          {
            path: ['inputs', '1', 'streams', '0', 'vars', 'password'],
            value: {
              value: 'cloudtrail_s3_stream_password',
            },
          },
        ]);
      });
    });

    describe('input package', () => {
      const mockInputPackage = {
        name: 'log',
        version: '2.0.0',
        description: 'Collect custom logs with Elastic Agent.',
        title: 'Custom Logs',
        format_version: '2.6.0',
        owner: {
          github: 'elastic/elastic-agent-data-plane',
        },
        type: 'input',
        categories: ['custom', 'custom_logs'],
        conditions: {},
        icons: [],
        policy_templates: [
          {
            name: 'logs',
            title: 'Custom log file',
            description: 'Collect your custom log files.',
            multiple: true,
            input: 'logfile',
            type: 'logs',
            template_path: 'input.yml.hbs',
            vars: [
              {
                name: 'paths',
                required: true,
                title: 'Log file path',
                description: 'Path to log files to be collected',
                type: 'text',
                multi: true,
              },
              {
                name: 'data_stream.dataset',
                required: true,
                title: 'Dataset name',
                description:
                  "Set the name for your dataset. Changing the dataset will send the data to a different index. You can't use `-` in the name of a dataset and only valid characters for [Elasticsearch index names](https://www.elastic.co/guide/en/elasticsearch/reference/current/docs-index_.html).\n",
                type: 'text',
              },
              {
                name: 'secret-1',
                type: 'text',
                secret: true,
              },
              {
                name: 'secret-2',
                type: 'text',
                secret: true,
              },
            ],
          },
        ],
      };
      it('template level vars', () => {
        const policy = {
          inputs: [
            {
              type: 'logfile',
              policy_template: 'logs',
              enabled: true,
              streams: [
                {
                  enabled: true,
                  data_stream: {
                    type: 'logs',
                    dataset: 'log.logs',
                  },
                  vars: {
                    paths: {
                      value: ['/tmp/test.log'],
                    },
                    'data_stream.dataset': {
                      value: 'hello',
                    },
                    'secret-1': {
                      value: 'secret-1-value',
                    },
                    'secret-2': {
                      value: 'secret-2-value',
                    },
                  },
                },
              ],
            },
          ],
        };

        expect(
          getPolicySecretPaths(
            policy as unknown as NewPackagePolicy,
            mockInputPackage as unknown as PackageInfo
          )
        ).toEqual([
          {
            path: ['inputs', '0', 'streams', '0', 'vars', 'secret-1'],
            value: {
              value: 'secret-1-value',
            },
          },
          {
            path: ['inputs', '0', 'streams', '0', 'vars', 'secret-2'],
            value: {
              value: 'secret-2-value',
            },
          },
        ]);
      });
    });
  });

  describe('cloud connector secrets references', () => {
    const createCspmPackagePolicy = (supportsCloudConnector?: boolean) => ({
      inputs: [
        {
          type: 'cloudbeat/cis_aws',
          policy_template: 'cspm',
          enabled: true,
          streams: [
            {
              enabled: true,
              data_stream: {
                type: 'logs',
                dataset: 'log.findings',
              },
              vars: {
                paths: {
                  value: ['/tmp/test.log'],
                },
                'data_stream.dataset': {
                  value: 'hello',
                },
                'aws.credentials.external_id': {
                  value: { id: 'aws-external-id-secret', isSecretRef: true },
                  type: 'password',
                },
                'aws.role_arn': {
                  value: 'arn:aws:iam::123456789012:role/CloudSecurityPostureRole',
                  type: 'text',
                },
              },
            },
          ],
        },
      ],
      ...(supportsCloudConnector !== undefined && {
        supports_cloud_connector: supportsCloudConnector,
      }),
    });

    it('should extract cloud connector secret references when supports_cloud_connector is true', () => {
      const packagePolicy = createCspmPackagePolicy(true);
      const secretPaths = [
        { value: { value: { id: 'aws-external-id-secret', isSecretRef: true } } },
        { value: { value: { id: 'role-arn-secret', isSecretRef: true } } },
      ];

      const cloudConnectorsSecretReferences = (packagePolicy as unknown as NewPackagePolicy)
        ?.supports_cloud_connector
        ? secretPaths
            .filter((secretPath) => !!secretPath.value.value && secretPath.value.value?.isSecretRef)
            .map((secretPath) => ({
              id: secretPath.value.value?.id,
            }))
        : [];

      expect(cloudConnectorsSecretReferences).toEqual([
        { id: 'aws-external-id-secret' },
        { id: 'role-arn-secret' },
      ]);
    });

    it('should return empty array when supports_cloud_connector is false', () => {
      const packagePolicy = createCspmPackagePolicy(false);
      const secretPaths = [
        { value: { value: { id: 'aws-external-id-secret', isSecretRef: true } } },
      ];

      const cloudConnectorsSecretReferences = (packagePolicy as unknown as NewPackagePolicy)
        ?.supports_cloud_connector
        ? secretPaths
            .filter((secretPath) => !!secretPath.value.value && secretPath.value.value?.isSecretRef)
            .map((secretPath) => ({
              id: secretPath.value.value?.id,
            }))
        : [];

      expect(cloudConnectorsSecretReferences).toEqual([]);
    });

    it('should return empty array when supports_cloud_connector is undefined', () => {
      const packagePolicy = {
        inputs: [
          {
            type: 'cloudbeat/cis_aws',
            policy_template: 'cspm',
            enabled: true,
            streams: [
              {
                enabled: true,
                data_stream: {
                  type: 'logs',
                  dataset: 'log.findings',
                },
                vars: {
                  paths: {
                    value: ['/tmp/test.log'],
                  },
                  'data_stream.dataset': {
                    value: 'hello',
                  },
                  'secret-1': {
                    value: 'secret-1-value',
                  },
                  'secret-2': {
                    value: 'secret-2-value',
                  },
                },
              },
            ],
          },
        ],
      };
      const secretPaths = [{ value: { value: { id: 'secret-123', isSecretRef: true } } }];

      const cloudConnectorsSecretReferences = (packagePolicy as unknown as NewPackagePolicy)
        ?.supports_cloud_connector
        ? secretPaths
            .filter((secretPath) => !!secretPath.value.value && secretPath.value.value?.isSecretRef)
            .map((secretPath) => ({
              id: secretPath.value.value?.id,
            }))
        : [];

      expect(cloudConnectorsSecretReferences).toEqual([]);
    });

    it('should filter only cloud connector secret references from mixed secret paths', () => {
      const packagePolicy = createCspmPackagePolicy(true);
      const secretPaths = [
        { value: { value: { id: 'aws-external-id-secret', isSecretRef: true } } },
        { value: { value: { id: 'not-secret', isSecretRef: false } } },
        { value: { value: { id: 'aws-role-arn', isSecretRef: false } } },
      ];

      const cloudConnectorsSecretReferences = (packagePolicy as unknown as NewPackagePolicy)
        ?.supports_cloud_connector
        ? secretPaths
            .filter((secretPath) => !!secretPath.value.value && secretPath.value.value?.isSecretRef)
            .map((secretPath) => ({
              id: secretPath.value.value?.id,
            }))
        : [];

      expect(cloudConnectorsSecretReferences).toEqual([{ id: 'aws-external-id-secret' }]);
    });

    it('should return empty array when no secret paths exist', () => {
      const packagePolicy = createCspmPackagePolicy(true);
      const secretPaths: Array<{ value: { value: { id: string; isSecretRef: boolean } } }> = [];

      const cloudConnectorsSecretReferences = (packagePolicy as unknown as NewPackagePolicy)
        ?.supports_cloud_connector
        ? secretPaths
            .filter((secretPath) => !!secretPath.value.value && secretPath.value.value?.isSecretRef)
            .map((secretPath) => ({
              id: secretPath.value.value?.id,
            }))
        : [];

      expect(cloudConnectorsSecretReferences).toEqual([]);
    });
  });

  describe('diffSecretPaths', () => {
    it('should return empty array if no secrets', () => {
      expect(diffSecretPaths([], [])).toEqual({
        toCreate: [],
        toDelete: [],
        noChange: [],
      });
    });
    it('should return empty array if single secret not changed', () => {
      const paths = [
        {
          path: ['somepath'],
          value: {
            value: {
              isSecretRef: true,
              id: 'secret-1',
            },
          },
        },
      ];
      expect(diffSecretPaths(paths, paths)).toEqual({
        toCreate: [],
        toDelete: [],
        noChange: paths,
      });
    });
    it('keeps the new ref and marks the old secret for deletion when a var points at a different secret', () => {
      const oldPaths = [
        { path: ['somepath'], value: { value: { isSecretRef: true, id: 'secret-old' } } },
      ];
      const newPaths = [
        { path: ['somepath'], value: { value: { isSecretRef: true, id: 'secret-new' } } },
      ];
      expect(diffSecretPaths(oldPaths, newPaths)).toEqual({
        toCreate: [],
        toDelete: oldPaths,
        noChange: newPaths,
      });
    });
    it('marks the old secrets for deletion when the ids of a multi-secret var change', () => {
      const oldPaths = [{ path: ['p'], value: { value: { isSecretRef: true, ids: ['a', 'b'] } } }];
      const newPaths = [{ path: ['p'], value: { value: { isSecretRef: true, ids: ['a', 'c'] } } }];
      expect(diffSecretPaths(oldPaths, newPaths).toDelete).toEqual(oldPaths);
    });
    it('does not mark anything for deletion when the same ids are listed in another order', () => {
      const oldPaths = [{ path: ['p'], value: { value: { isSecretRef: true, ids: ['a', 'b'] } } }];
      const newPaths = [{ path: ['p'], value: { value: { isSecretRef: true, ids: ['b', 'a'] } } }];
      expect(diffSecretPaths(oldPaths, newPaths).toDelete).toEqual([]);
    });
    it('should return empty array if multiple secrets not changed', () => {
      const paths = [
        {
          path: ['somepath'],
          value: {
            value: {
              isSecretRef: true,
              id: 'secret-1',
            },
          },
        },
        {
          path: ['somepath2'],
          value: {
            value: {
              isSecretRef: true,
              id: 'secret-2',
            },
          },
        },
        {
          path: ['somepath3'],
          value: {
            value: {
              isSecretRef: true,
              id: 'secret-3',
            },
          },
        },
        {
          path: ['somepath4'],
          value: {
            value: {
              isSecretRef: true,
              ids: ['secret-4-1', 'secret-4-2'],
            },
          },
        },
      ];

      expect(diffSecretPaths(paths, paths.slice().reverse())).toEqual({
        toCreate: [],
        toDelete: [],
        noChange: paths,
      });
    });
    it('single secret modified', () => {
      const paths1 = [
        {
          path: ['somepath1'],
          value: {
            value: {
              isSecretRef: true,
              id: 'secret-1',
            },
          },
        },
        {
          path: ['somepath2'],
          value: {
            value: { isSecretRef: true, id: 'secret-2' },
          },
        },
      ];

      const paths2 = [
        paths1[0],
        {
          path: ['somepath2'],
          value: { value: 'newvalue' },
        },
      ];

      expect(diffSecretPaths(paths1, paths2)).toEqual({
        toCreate: [
          {
            path: ['somepath2'],
            value: { value: 'newvalue' },
          },
        ],
        toDelete: [
          {
            path: ['somepath2'],
            value: {
              value: {
                isSecretRef: true,
                id: 'secret-2',
              },
            },
          },
        ],
        noChange: [paths1[0]],
      });
    });
    it('multiple secret modified', () => {
      const paths1 = [
        {
          path: ['somepath1'],
          value: {
            value: {
              isSecretRef: true,
              id: 'secret-1',
            },
          },
        },
        {
          path: ['somepath2'],
          value: {
            value: {
              isSecretRef: true,
              id: 'secret-2',
            },
          },
        },
        {
          path: ['somepath3'],
          value: {
            value: {
              isSecretRef: true,
              ids: ['secret-3-1', 'secret-3-2'],
            },
          },
        },
      ];

      const paths2 = [
        {
          path: ['somepath1'],
          value: { value: 'newvalue1' },
        },
        {
          path: ['somepath2'],
          value: { value: 'newvalue2' },
        },
        {
          path: ['somepath3'],
          value: { value: ['newvalue3-1', 'newvalue3-2'] },
        },
      ];

      expect(diffSecretPaths(paths1, paths2)).toEqual({
        toCreate: [
          {
            path: ['somepath1'],
            value: { value: 'newvalue1' },
          },
          {
            path: ['somepath2'],
            value: { value: 'newvalue2' },
          },
          {
            path: ['somepath3'],
            value: { value: ['newvalue3-1', 'newvalue3-2'] },
          },
        ],
        toDelete: [
          {
            path: ['somepath1'],
            value: {
              value: {
                isSecretRef: true,
                id: 'secret-1',
              },
            },
          },
          {
            path: ['somepath2'],
            value: {
              value: {
                isSecretRef: true,
                id: 'secret-2',
              },
            },
          },
          {
            path: ['somepath3'],
            value: {
              value: {
                isSecretRef: true,
                ids: ['secret-3-1', 'secret-3-2'],
              },
            },
          },
        ],
        noChange: [],
      });
    });

    it('single secret added', () => {
      const paths1 = [
        {
          path: ['somepath1'],
          value: {
            value: {
              isSecretRef: true,
              id: 'secret-1',
            },
          },
        },
      ];

      const paths2 = [
        paths1[0],
        {
          path: ['somepath2'],
          value: { value: 'newvalue' },
        },
      ];

      expect(diffSecretPaths(paths1, paths2)).toEqual({
        toCreate: [
          {
            path: ['somepath2'],
            value: { value: 'newvalue' },
          },
        ],
        toDelete: [],
        noChange: [paths1[0]],
      });
    });

    it('secret cleared (value set to null) marks old secret for deletion', () => {
      const oldPaths = [
        {
          path: ['somepath1'],
          value: { value: { isSecretRef: true, id: 'secret-1' } },
        },
        {
          path: ['somepath2'],
          value: { value: { isSecretRef: true, ids: ['secret-2a', 'secret-2b'] } },
        },
      ];
      const newPaths = [
        { path: ['somepath1'], value: { value: null } },
        { path: ['somepath2'], value: { value: null } },
      ];

      expect(diffSecretPaths(oldPaths, newPaths)).toEqual({
        toCreate: [],
        toDelete: oldPaths,
        noChange: [],
      });
    });
  });

  describe('extractAndWriteSecrets', () => {
    const esClientMock = elasticsearchServiceMock.createInternalClient();

    esClientMock.transport.request.mockImplementation(async (req) => {
      return {
        id: uuidv4(),
      };
    });

    beforeEach(() => {
      esClientMock.transport.request.mockClear();
    });

    const mockIntegrationPackage = {
      name: 'mock-package',
      title: 'Mock package',
      version: '0.0.0',
      description: 'description',
      type: 'integration',
      status: 'not_installed',
      vars: [
        { name: 'pkg-secret-1', type: 'text', secret: true, required: true },
        { name: 'pkg-secret-2', type: 'text', secret: true, required: false },
        { name: 'dot-notation.pkg-secret-3', type: 'text', secret: true, required: false },
        { name: 'pkg-multi-secret', type: 'text', secret: true, multi: true },
      ],
      data_streams: [
        {
          dataset: 'somedataset',
          streams: [
            {
              input: 'foo',
              title: 'Foo',
              vars: [
                {
                  name: 'dot-notation.stream-secret-1',
                  type: 'text',
                  secret: true,
                  required: false,
                },
                {
                  name: 'stream-multi-secret',
                  type: 'text',
                  secret: true,
                  multi: true,
                },
              ],
            },
          ],
        },
      ],
      policy_templates: [
        {
          name: 'pkgPolicy1',
          title: 'Package policy 1',
          description: 'test package policy',
          inputs: [
            {
              type: 'foo',
              title: 'Foo',
              vars: [
                {
                  name: 'dot-notation.input-secret-1',
                  type: 'text',
                  secret: true,
                  required: false,
                },
                {
                  name: 'input-multi-secret',
                  type: 'text',
                  secret: true,
                  multi: true,
                },
              ],
            },
          ],
        },
      ],
    } as unknown as PackageInfo;

    describe('when only required secret value is provided', () => {
      it('returns single secret reference for required secret', async () => {
        const mockPackagePolicy = {
          vars: {
            'pkg-secret-1': {},
            'pkg-secret-2': {
              value: 'pkg-secret-2-val',
            },
            'dot-notation.stream.pkg-secret-3': {},
          },
          inputs: [],
        } as unknown as NewPackagePolicy;

        const result = await extractAndWriteSecrets({
          packagePolicy: mockPackagePolicy,
          packageInfo: mockIntegrationPackage,
          esClient: esClientMock,
        });

        expect(esClientMock.transport.request).toHaveBeenCalledTimes(1);
        expect(result.secretReferences).toHaveLength(1);
      });
    });

    describe('when a var already carries a secret reference', () => {
      it('keeps the reference, tracks it and does not create a new secret for it', async () => {
        const mockPackagePolicy = {
          vars: {
            'pkg-secret-1': { value: { isSecretRef: true, id: 'existing-secret-id' } },
            'pkg-secret-2': { value: 'pkg-secret-2-val' },
          },
          inputs: [],
        } as unknown as NewPackagePolicy;

        const result = await extractAndWriteSecrets({
          packagePolicy: mockPackagePolicy,
          packageInfo: mockIntegrationPackage,
          esClient: esClientMock,
        });

        expect(esClientMock.transport.request).toHaveBeenCalledTimes(1);
        expect(result.packagePolicy.vars?.['pkg-secret-1'].value).toEqual({
          isSecretRef: true,
          id: 'existing-secret-id',
        });
        expect(result.secretReferences).toHaveLength(2);
        expect(result.secretReferences).toContainEqual({ id: 'existing-secret-id' });
      });
    });

    describe('when a var carries a multi-id secret reference', () => {
      it('tracks every id of the reference', async () => {
        const mockPackagePolicy = {
          vars: {
            'pkg-multi-secret': { value: { isSecretRef: true, ids: ['multi-1', 'multi-2'] } },
            'pkg-secret-1': { value: 'pkg-secret-1-val' },
          },
          inputs: [],
        } as unknown as NewPackagePolicy;

        const result = await extractAndWriteSecrets({
          packagePolicy: mockPackagePolicy,
          packageInfo: mockIntegrationPackage,
          esClient: esClientMock,
        });

        expect(esClientMock.transport.request).toHaveBeenCalledTimes(1);
        expect(result.secretReferences).toHaveLength(3);
        expect(result.secretReferences).toEqual(
          expect.arrayContaining([{ id: 'multi-1' }, { id: 'multi-2' }])
        );
      });
    });

    describe('when the policy uses a cloud connector', () => {
      it('accepts the connector secret refs as they are (the connector may be new)', async () => {
        const mockPackagePolicy = {
          supports_cloud_connector: true,
          cloud_connector_id: 'connector-1',
          vars: {
            'pkg-secret-1': { value: { isSecretRef: true, id: 'connector-secret-1' } },
          },
          inputs: [],
        } as unknown as NewPackagePolicy;

        const result = await extractAndWriteSecrets({
          packagePolicy: mockPackagePolicy,
          packageInfo: mockIntegrationPackage,
          esClient: esClientMock,
        });

        expect(result.secretReferences).toEqual([{ id: 'connector-secret-1' }]);
        expect(esClientMock.transport.request).not.toHaveBeenCalled();
      });
    });

    describe('when a var references a secret no package policy uses', () => {
      it('keeps and tracks the reference: the generic create API does not check it', async () => {
        const mockPackagePolicy = {
          vars: { 'pkg-secret-1': { value: { isSecretRef: true, id: 'unreferenced-secret' } } },
          inputs: [],
        } as unknown as NewPackagePolicy;

        const result = await extractAndWriteSecrets({
          packagePolicy: mockPackagePolicy,
          packageInfo: mockIntegrationPackage,
          esClient: esClientMock,
        });

        expect(result.secretReferences).toEqual([{ id: 'unreferenced-secret' }]);
        expect(esClientMock.transport.request).not.toHaveBeenCalled();
      });
    });

    describe('when both required and optional secret values are provided', () => {
      it('returns secret reference for both required and optional secret', async () => {
        const mockPackagePolicy = {
          vars: {
            'pkg-secret-1': {
              value: 'pkg-secret-1-val',
            },
            'pkg-secret-2': {
              value: 'pkg-secret-2-val',
            },
          },
          inputs: [],
        } as unknown as NewPackagePolicy;

        const result = await extractAndWriteSecrets({
          packagePolicy: mockPackagePolicy,
          packageInfo: mockIntegrationPackage,
          esClient: esClientMock,
        });

        expect(esClientMock.transport.request).toHaveBeenCalledTimes(2);
        expect(result.secretReferences).toHaveLength(2);
      });
    });

    describe('when variable name uses dot notation', () => {
      it('places variable at the right path', async () => {
        const mockPackagePolicy = {
          vars: {
            'dot-notation.pkg-secret-3': {
              value: 'pkg-secret-3-val',
            },
          },
          inputs: [
            {
              type: 'foo',
              vars: {
                'dot-notation.input-secret-1': {
                  value: 'dot-notation-input-secret-1-val',
                },
              },
              streams: [
                {
                  data_stream: { type: 'foo', dataset: 'somedataset' },
                  vars: {
                    'dot-notation.stream-secret-1': {
                      value: 'dot-notation-stream-var-1-val',
                    },
                  },
                },
              ],
            },
          ],
        } as unknown as NewPackagePolicy;

        const result = await extractAndWriteSecrets({
          packagePolicy: mockPackagePolicy,
          packageInfo: mockIntegrationPackage,
          esClient: esClientMock,
        });

        expect(esClientMock.transport.request).toHaveBeenCalledTimes(3);
        expect(result.secretReferences).toHaveLength(3);

        expect(result.packagePolicy.vars!['dot-notation.pkg-secret-3'].value.id).toBeTruthy();
        expect(result.packagePolicy.vars!['dot-notation.pkg-secret-3'].value.isSecretRef).toBe(
          true
        );

        expect(
          result.packagePolicy.inputs[0].vars!['dot-notation.input-secret-1'].value.id
        ).toBeTruthy();
        expect(
          result.packagePolicy.inputs[0].vars!['dot-notation.input-secret-1'].value.isSecretRef
        ).toBe(true);

        expect(
          result.packagePolicy.inputs[0].streams[0].vars!['dot-notation.stream-secret-1'].value.id
        ).toBeTruthy();
        expect(
          result.packagePolicy.inputs[0].streams[0].vars!['dot-notation.stream-secret-1'].value
            .isSecretRef
        ).toBe(true);
      });
    });

    describe('when secrets have multiple values', () => {
      it('handles multi-value secrets correctly', async () => {
        const mockPackagePolicy = {
          vars: {
            'pkg-multi-secret': {
              value: ['multi-secret-val1', 'multi-secret-val2'],
            },
          },
          inputs: [
            {
              type: 'foo',
              vars: {
                'input-multi-secret': {
                  value: ['input-multi-secret-val1', 'input-multi-secret-val2'],
                },
              },
              streams: [
                {
                  data_stream: { type: 'foo', dataset: 'somedataset' },
                  vars: {
                    'stream-multi-secret': {
                      value: ['stream-multi-secret-val1', 'stream-multi-secret-val2'],
                    },
                  },
                },
              ],
            },
          ],
        } as unknown as NewPackagePolicy;

        const result = await extractAndWriteSecrets({
          packagePolicy: mockPackagePolicy,
          packageInfo: mockIntegrationPackage,
          esClient: esClientMock,
        });

        expect(esClientMock.transport.request).toHaveBeenCalledTimes(6);
        expect(result.secretReferences).toHaveLength(6);

        expect(result.packagePolicy.vars!['pkg-multi-secret'].value.ids).toHaveLength(2);
        expect(result.packagePolicy.vars!['pkg-multi-secret'].value.isSecretRef).toBe(true);

        expect(result.packagePolicy.inputs[0].vars!['input-multi-secret'].value.ids).toHaveLength(
          2
        );
        expect(result.packagePolicy.inputs[0].vars!['input-multi-secret'].value.isSecretRef).toBe(
          true
        );

        expect(
          result.packagePolicy.inputs[0].streams[0].vars!['stream-multi-secret'].value.ids
        ).toHaveLength(2);
        expect(
          result.packagePolicy.inputs[0].streams[0].vars!['stream-multi-secret'].value.isSecretRef
        ).toBe(true);
      });
    });
  });

  describe('extractAndUpdateSecrets', () => {
    const esClientMock = elasticsearchServiceMock.createInternalClient();

    esClientMock.transport.request.mockImplementation(async (req) => {
      return {
        id: uuidv4(),
      };
    });

    beforeEach(() => {
      esClientMock.transport.request.mockClear();
    });

    const mockIntegrationPackage = {
      name: 'mock-package',
      title: 'Mock package',
      version: '0.0.0',
      description: 'description',
      type: 'integration',
      status: 'not_installed',
      vars: [
        { name: 'pkg-secret-1', type: 'text', secret: true, required: true },
        { name: 'pkg-secret-2', type: 'text', secret: true, required: false },
        { name: 'dot-notation.pkg-secret-3', type: 'text', secret: true, required: false },
        { name: 'pkg-multi-secret', type: 'text', secret: true, multi: true },
      ],
      data_streams: [
        {
          dataset: 'somedataset',
          streams: [
            {
              input: 'foo',
              title: 'Foo',
              vars: [
                {
                  name: 'dot-notation.stream-secret-1',
                  type: 'text',
                  secret: true,
                  required: false,
                },
                {
                  name: 'stream-multi-secret',
                  type: 'text',
                  secret: true,
                  multi: true,
                },
              ],
            },
          ],
        },
      ],
      policy_templates: [
        {
          name: 'pkgPolicy1',
          title: 'Package policy 1',
          description: 'test package policy',
          inputs: [
            {
              type: 'foo',
              title: 'Foo',
              vars: [
                {
                  name: 'dot-notation.input-secret-1',
                  type: 'text',
                  secret: true,
                  required: false,
                },
                {
                  name: 'input-multi-secret',
                  type: 'text',
                  secret: true,
                  multi: true,
                },
              ],
            },
          ],
        },
      ],
    } as unknown as PackageInfo;

    describe('when only required secret value is provided', () => {
      it('returns single secret reference for required secret', async () => {
        const oldPackagePolicy = {
          vars: {
            'pkg-secret-1': {
              value: 'pkg-secret-1-val',
            },
            'pkg-secret-2': {},
            'dot-notation.pkg-secret-3': {},
          },
          inputs: [],
        } as unknown as PackagePolicy;

        const mockPackagePolicy = {
          vars: {
            'pkg-secret-1': {
              value: 'pkg-secret-1-val-update',
            },
            'pkg-secret-2': {},
          },
          inputs: [],
        } as unknown as UpdatePackagePolicy;

        const result = await extractAndUpdateSecrets({
          oldPackagePolicy,
          packagePolicyUpdate: mockPackagePolicy,
          packageInfo: mockIntegrationPackage,
          esClient: esClientMock,
        });

        expect(esClientMock.transport.request).toHaveBeenCalledTimes(1);
        expect(result.secretReferences).toHaveLength(1);
        expect((result.packagePolicyUpdate.vars as any)['pkg-secret-1'].value.isSecretRef).toEqual(
          true
        );
        expect((result.packagePolicyUpdate.vars as any)['pkg-secret-2'].value).toBeUndefined();
      });
    });

    describe('when both required and optional secret values are provided', () => {
      it('returns secret reference for both required and optional secret', async () => {
        const oldPackagePolicy = {
          vars: {
            'pkg-secret-1': {
              value: 'pkg-secret-1-val',
            },
            'pkg-secret-2': {
              value: { id: '1234', isSecretRef: true },
            },
          },
          inputs: [],
        } as unknown as PackagePolicy;

        const mockPackagePolicy = {
          vars: {
            'pkg-secret-1': {
              value: 'pkg-secret-1-val-update',
            },
            'pkg-secret-2': {
              value: 'pkg-secret-2-val-update',
            },
          },
          inputs: [],
        } as unknown as UpdatePackagePolicy;

        const result = await extractAndUpdateSecrets({
          oldPackagePolicy,
          packagePolicyUpdate: mockPackagePolicy,
          packageInfo: mockIntegrationPackage,
          esClient: esClientMock,
        });

        expect(esClientMock.transport.request).toHaveBeenCalledTimes(2);
        expect(result.secretReferences).toHaveLength(2);
        expect((result.packagePolicyUpdate.vars as any)['pkg-secret-1'].value.isSecretRef).toEqual(
          true
        );
        expect((result.packagePolicyUpdate.vars as any)['pkg-secret-2'].value.isSecretRef).toEqual(
          true
        );
      });
    });

    describe('when variable name uses dot notation', () => {
      it('places variable at the right path', async () => {
        const oldPackagePolicy = {
          vars: {
            'dot-notation.pkg-secret-3': {
              value: { id: 123, isSecretRef: true },
            },
          },
          inputs: [
            {
              type: 'foo',
              vars: {
                'dot-notation.input-secret-1': {
                  value: { id: 12234, isSecretRef: true },
                },
              },
              streams: [],
            },
          ],
        } as unknown as PackagePolicy;

        const updatedPackagePolicy = {
          vars: {
            'dot-notation.pkg-secret-3': {
              value: 'pkg-secret-3-val',
            },
          },
          inputs: [
            {
              type: 'foo',
              vars: {
                'dot-notation.input-secret-1': {
                  value: 'dot-notation-input-secret-1-val',
                },
              },
              streams: [
                {
                  data_stream: { type: 'foo', dataset: 'somedataset' },
                  vars: {
                    'dot-notation.stream-secret-1': {
                      value: 'dot-notation-stream-var-1-val',
                    },
                  },
                },
              ],
            },
          ],
        } as unknown as UpdatePackagePolicy;

        const result = await extractAndUpdateSecrets({
          oldPackagePolicy,
          packagePolicyUpdate: updatedPackagePolicy,
          packageInfo: mockIntegrationPackage,
          esClient: esClientMock,
        });

        expect(esClientMock.transport.request).toHaveBeenCalledTimes(3);
        expect(result.secretReferences).toHaveLength(3);

        expect(result.packagePolicyUpdate.vars!['dot-notation.pkg-secret-3'].value.id).toBeTruthy();
        expect(
          result.packagePolicyUpdate.vars!['dot-notation.pkg-secret-3'].value.isSecretRef
        ).toBe(true);

        expect(
          result.packagePolicyUpdate.inputs[0].vars!['dot-notation.input-secret-1'].value.id
        ).toBeTruthy();
        expect(
          result.packagePolicyUpdate.inputs[0].vars!['dot-notation.input-secret-1'].value
            .isSecretRef
        ).toBe(true);

        expect(
          result.packagePolicyUpdate.inputs[0].streams[0].vars!['dot-notation.stream-secret-1']
            .value.id
        ).toBeTruthy();
        expect(
          result.packagePolicyUpdate.inputs[0].streams[0].vars!['dot-notation.stream-secret-1']
            .value.isSecretRef
        ).toBe(true);

        expect(result.secretsToDelete).toHaveLength(2);
      });
    });

    describe('when secrets have multiple values', () => {
      it('handles multi-value secrets correctly', async () => {
        const oldPackagePolicy = {
          vars: {
            'pkg-multi-secret': {
              value: { ids: ['id1', 'id2'], isSecretRef: true },
            },
          },
          inputs: [
            {
              type: 'foo',
              vars: {
                'input-multi-secret': {
                  value: { ids: ['id3', 'id4'], isSecretRef: true },
                },
              },
              streams: [
                {
                  data_stream: { type: 'foo', dataset: 'somedataset' },
                  vars: {
                    'stream-multi-secret': {
                      value: { ids: ['id5', 'id6'], isSecretRef: true },
                    },
                  },
                },
              ],
            },
          ],
        } as unknown as PackagePolicy;

        const updatedPackagePolicy = {
          vars: {
            'pkg-multi-secret': {
              value: ['multi-secret-val1', 'multi-secret-val2'],
            },
          },
          inputs: [
            {
              type: 'foo',
              vars: {
                'input-multi-secret': {
                  value: ['input-multi-secret-val1', 'input-multi-secret-val2'],
                },
              },
              streams: [
                {
                  data_stream: { type: 'foo', dataset: 'somedataset' },
                  vars: {
                    'stream-multi-secret': {
                      value: ['stream-multi-secret-val1', 'stream-multi-secret-val2'],
                    },
                  },
                },
              ],
            },
          ],
        } as unknown as UpdatePackagePolicy;

        const result = await extractAndUpdateSecrets({
          oldPackagePolicy,
          packagePolicyUpdate: updatedPackagePolicy,
          packageInfo: mockIntegrationPackage,
          esClient: esClientMock,
        });

        expect(esClientMock.transport.request).toHaveBeenCalledTimes(6);
        expect(result.secretReferences).toHaveLength(6);

        expect(result.packagePolicyUpdate.vars!['pkg-multi-secret'].value.ids).toHaveLength(2);
        expect(result.packagePolicyUpdate.vars!['pkg-multi-secret'].value.isSecretRef).toBe(true);

        expect(
          result.packagePolicyUpdate.inputs[0].vars!['input-multi-secret'].value.ids
        ).toHaveLength(2);
        expect(
          result.packagePolicyUpdate.inputs[0].vars!['input-multi-secret'].value.isSecretRef
        ).toBe(true);

        expect(
          result.packagePolicyUpdate.inputs[0].streams[0].vars!['stream-multi-secret'].value.ids
        ).toHaveLength(2);
        expect(
          result.packagePolicyUpdate.inputs[0].streams[0].vars!['stream-multi-secret'].value
            .isSecretRef
        ).toBe(true);

        expect(result.secretsToDelete).toHaveLength(6);
      });
    });

    describe('when secret vars are migrated from an input type with migrate_from to another', () => {
      // New package: only `cel` input, with a secret var `api_key`.
      // The old `httpjson` input is gone, so getPolicySecretPaths on the old policy
      // returns [] because the package no longer declares httpjson secrets.
      // The migrated cel policy carries the old secret reference in `api_key`.
      const newCelPackageInfo = {
        name: 'test-package',
        title: 'Test Package',
        version: '2.0.0',
        description: 'description',
        type: 'integration',
        status: 'not_installed',
        data_streams: [
          {
            dataset: 'test_package.cel_log',
            streams: [
              {
                input: 'cel',
                title: 'CEL',
                vars: [{ name: 'tags', type: 'text', secret: false }],
              },
            ],
          },
        ],
        policy_templates: [
          {
            name: 'template_1',
            title: 'Template 1',
            description: 'Template 1',
            inputs: [
              {
                type: 'cel',
                title: 'CEL',
                description: 'CEL Input',
                vars: [{ name: 'api_key', type: 'text', secret: true }],
              },
            ],
          },
        ],
      } as unknown as PackageInfo;

      it('does not create a new secret when the migrated value is already a secret reference', async () => {
        const oldHttpjsonPolicy = {
          inputs: [
            {
              type: 'httpjson',
              policy_template: 'template_1',
              enabled: true,
              vars: {
                api_key: { value: { id: 'httpjson-secret-id', isSecretRef: true } },
              },
              streams: [],
            },
          ],
        } as unknown as PackagePolicy;

        const migratedCelPolicy = {
          inputs: [
            {
              type: 'cel',
              policy_template: 'template_1',
              enabled: true,
              vars: {
                api_key: { value: { id: 'httpjson-secret-id', isSecretRef: true } },
              },
              streams: [],
            },
          ],
        } as unknown as UpdatePackagePolicy;

        const result = await extractAndUpdateSecrets({
          oldPackagePolicy: oldHttpjsonPolicy,
          packagePolicyUpdate: migratedCelPolicy,
          packageInfo: newCelPackageInfo,
          esClient: esClientMock,
        });

        // No new Elasticsearch secret should be created — the existing one is reused.
        expect(esClientMock.transport.request).not.toHaveBeenCalled();

        // The original secret reference must be tracked so the policy retains it.
        expect(result.secretReferences).toEqual([{ id: 'httpjson-secret-id' }]);

        // Nothing to delete — the old secret is still in use by the new policy.
        expect(result.secretsToDelete).toHaveLength(0);

        // The migrated policy's api_key value should be unchanged.
        expect((result.packagePolicyUpdate.inputs[0].vars as any).api_key.value).toEqual({
          id: 'httpjson-secret-id',
          isSecretRef: true,
        });
      });

      it('handles multi-value migrated secret references without creating new secrets', async () => {
        const oldHttpjsonPolicy = {
          inputs: [
            {
              type: 'httpjson',
              policy_template: 'template_1',
              enabled: true,
              vars: {
                api_key: { value: { ids: ['secret-id-1', 'secret-id-2'], isSecretRef: true } },
              },
              streams: [],
            },
          ],
        } as unknown as PackagePolicy;

        const migratedCelPolicy = {
          inputs: [
            {
              type: 'cel',
              policy_template: 'template_1',
              enabled: true,
              vars: {
                api_key: { value: { ids: ['secret-id-1', 'secret-id-2'], isSecretRef: true } },
              },
              streams: [],
            },
          ],
        } as unknown as UpdatePackagePolicy;

        const result = await extractAndUpdateSecrets({
          oldPackagePolicy: oldHttpjsonPolicy,
          packagePolicyUpdate: migratedCelPolicy,
          packageInfo: newCelPackageInfo,
          esClient: esClientMock,
        });

        expect(esClientMock.transport.request).not.toHaveBeenCalled();
        expect(result.secretReferences).toEqual([{ id: 'secret-id-1' }, { id: 'secret-id-2' }]);
        expect(result.secretsToDelete).toHaveLength(0);
      });

      it('handles a mix: migrated secret reference alongside a new plaintext secret', async () => {
        // New package has two secret vars on the cel input.
        const newCelPackageInfoTwoSecrets = {
          ...newCelPackageInfo,
          policy_templates: [
            {
              name: 'template_1',
              title: 'Template 1',
              description: 'Template 1',
              inputs: [
                {
                  type: 'cel',
                  title: 'CEL',
                  description: 'CEL Input',
                  vars: [
                    { name: 'api_key', type: 'text', secret: true },
                    { name: 'token', type: 'text', secret: true },
                  ],
                },
              ],
            },
          ],
        } as unknown as PackageInfo;

        const oldHttpjsonPolicy = {
          inputs: [
            {
              type: 'httpjson',
              policy_template: 'template_1',
              enabled: true,
              vars: {
                api_key: { value: { id: 'httpjson-secret-id', isSecretRef: true } },
              },
              streams: [],
            },
          ],
        } as unknown as PackagePolicy;

        // api_key is migrated (already a reference); token is a new plaintext value.
        const migratedCelPolicy = {
          inputs: [
            {
              type: 'cel',
              policy_template: 'template_1',
              enabled: true,
              vars: {
                api_key: { value: { id: 'httpjson-secret-id', isSecretRef: true } },
                token: { value: 'my-new-token' },
              },
              streams: [],
            },
          ],
        } as unknown as UpdatePackagePolicy;

        const result = await extractAndUpdateSecrets({
          oldPackagePolicy: oldHttpjsonPolicy,
          packagePolicyUpdate: migratedCelPolicy,
          packageInfo: newCelPackageInfoTwoSecrets,
          esClient: esClientMock,
        });

        // Only the new plaintext `token` should trigger a secret creation.
        expect(esClientMock.transport.request).toHaveBeenCalledTimes(1);

        // Both the migrated reference and the newly created token should be tracked.
        expect(result.secretReferences).toHaveLength(2);
        expect(result.secretReferences).toContainEqual({ id: 'httpjson-secret-id' });

        // The new token var should have been replaced with a secret reference.
        expect((result.packagePolicyUpdate.inputs[0].vars as any).token.value.isSecretRef).toBe(
          true
        );

        // The api_key should still hold the original reference, unchanged.
        expect((result.packagePolicyUpdate.inputs[0].vars as any).api_key.value).toEqual({
          id: 'httpjson-secret-id',
          isSecretRef: true,
        });

        expect(result.secretsToDelete).toHaveLength(0);
      });
    });

    describe('when a secret var is removed entirely from a newer package version', () => {
      // Mirrors the `secrets` test fixture package used by the policy_secrets FTR suite:
      // `package_var_multi_secret` exists in 1.0.0 but is dropped from 1.1.0's manifest.
      const newPackageInfoWithoutMultiSecret = {
        name: 'mock-package',
        title: 'Mock package',
        version: '1.1.0',
        description: 'description',
        type: 'integration',
        status: 'not_installed',
        vars: [{ name: 'pkg-secret-1', type: 'text', secret: true, required: true }],
        data_streams: [],
        policy_templates: [],
      } as unknown as PackageInfo;

      it('still marks the orphaned secret for deletion even though the new package no longer declares it', async () => {
        const oldPackagePolicy = {
          vars: {
            'pkg-secret-1': {
              value: { id: 'pkg-secret-1-id', isSecretRef: true },
            },
            'pkg-multi-secret': {
              value: { ids: ['orphan-id-1', 'orphan-id-2'], isSecretRef: true },
            },
          },
          inputs: [],
        } as unknown as PackagePolicy;

        const packagePolicyUpdate = {
          vars: {
            'pkg-secret-1': {
              value: { id: 'pkg-secret-1-id', isSecretRef: true },
            },
          },
          inputs: [],
        } as unknown as UpdatePackagePolicy;

        const result = await extractAndUpdateSecrets({
          oldPackagePolicy,
          packagePolicyUpdate,
          packageInfo: newPackageInfoWithoutMultiSecret,
          esClient: esClientMock,
        });

        expect(result.secretsToDelete).toEqual([{ id: 'orphan-id-1' }, { id: 'orphan-id-2' }]);
      });
    });
  });

  describe('deleteSecretsIfNotReferenced', () => {
    let esClientMock: ReturnType<typeof elasticsearchServiceMock.createInternalClient>;
    const soClientMock = savedObjectsClientMock.create();

    beforeEach(() => {
      esClientMock = elasticsearchServiceMock.createInternalClient();
      // deleteSecrets calls esClient.transport.request DELETE /_fleet/secret/{id}
      esClientMock.transport.request.mockResolvedValue({});
      mockedPackagePolicyService.list.mockReset();
      mockedPackagePolicyService.list.mockResolvedValue({ total: 0, items: [] } as any);
      mockedFindFleetPolicies.mockReset();
      mockedFindFleetPolicies.mockResolvedValue({ referencedIds: new Set(), checkFailed: false });
    });

    it('deletes a secret that is referenced by neither a package policy SO nor a compiled policy', async () => {
      await deleteSecretsIfNotReferenced({
        esClient: esClientMock,
        soClient: soClientMock,
        ids: ['unreferenced-secret'],
        agentPolicyIds: ['agent-policy-1'],
      });

      expect(esClientMock.transport.request).toHaveBeenCalledWith(
        expect.objectContaining({
          method: 'DELETE',
          path: expect.stringContaining('unreferenced-secret'),
        })
      );
    });

    it('looks for referencing package policies in every Space when asked to', async () => {
      await deleteSecretsIfNotReferenced({
        esClient: esClientMock,
        soClient: soClientMock,
        ids: ['some-secret'],
        agentPolicyIds: ['agent-policy-1'],
        checkAllSpaces: true,
      });
      expect(mockedPackagePolicyService.list).toHaveBeenCalledWith(
        soClientMock,
        expect.objectContaining({ spaceId: '*' })
      );
    });

    it('keeps a secret that only a package policy in another Space references', async () => {
      mockedPackagePolicyService.list.mockResolvedValue({
        total: 1,
        items: [
          {
            id: 'policy-in-other-space',
            secret_references: [{ id: 'shared-secret' }],
            policy_ids: ['agent-policy-other-space'],
          },
        ],
      } as any);
      await deleteSecretsIfNotReferenced({
        esClient: esClientMock,
        soClient: soClientMock,
        ids: ['shared-secret'],
        agentPolicyIds: ['agent-policy-1'],
        checkAllSpaces: true,
      });
      expect(esClientMock.transport.request).not.toHaveBeenCalled();
    });

    it('only looks in the client Space by default', async () => {
      await deleteSecretsIfNotReferenced({
        esClient: esClientMock,
        soClient: soClientMock,
        ids: ['some-secret'],
        agentPolicyIds: ['agent-policy-1'],
      });
      expect(mockedPackagePolicyService.list.mock.calls[0][1]).not.toHaveProperty('spaceId');
    });

    it('skips deletion when the secret is still referenced by a package policy SO', async () => {
      mockedPackagePolicyService.list.mockResolvedValue({
        total: 1,
        items: [
          {
            id: 'kept-secret',
            secret_references: [{ id: 'kept-secret' }],
            policy_ids: ['agent-policy-1'],
          },
        ],
      } as any);

      await deleteSecretsIfNotReferenced({
        esClient: esClientMock,
        soClient: soClientMock,
        ids: ['kept-secret'],
        agentPolicyIds: ['agent-policy-1'],
      });

      expect(esClientMock.transport.request).not.toHaveBeenCalled();
    });

    it('skips deletion when the secret is still referenced by a compiled .fleet-policies document (the fix)', async () => {
      mockedFindFleetPolicies.mockResolvedValue({
        referencedIds: new Set(['compiled-secret']),
        checkFailed: false,
      });

      await deleteSecretsIfNotReferenced({
        esClient: esClientMock,
        soClient: soClientMock,
        ids: ['compiled-secret'],
        agentPolicyIds: ['agent-policy-1'],
      });

      expect(esClientMock.transport.request).not.toHaveBeenCalled();
    });

    it('logs only the candidate ids skipped by the compiled-policy check, not every ref in the compiled docs', async () => {
      // The compiled doc references both 'candidate' and 'bystander', but only 'candidate'
      // was passed as a deletion candidate. The log should mention 'candidate' and be silent
      // about 'bystander' — logging non-candidates was the bug caught during manual testing.
      mockedFindFleetPolicies.mockResolvedValue({
        referencedIds: new Set(['candidate', 'bystander']),
        checkFailed: false,
      });

      await deleteSecretsIfNotReferenced({
        esClient: esClientMock,
        soClient: soClientMock,
        ids: ['candidate'],
        agentPolicyIds: ['agent-policy-1'],
      });

      const debugCalls: string[] = (mockContract.logger.debug as jest.Mock).mock.calls.map(
        (args: unknown[]) => String(args[0])
      );
      expect(debugCalls.some((msg) => msg.includes('candidate'))).toBe(true);
      expect(debugCalls.some((msg) => msg.includes('bystander'))).toBe(false);
    });

    it('skips all deletions when checkFailed is true', async () => {
      mockedFindFleetPolicies.mockResolvedValue({ referencedIds: new Set(), checkFailed: true });

      await deleteSecretsIfNotReferenced({
        esClient: esClientMock,
        soClient: soClientMock,
        ids: ['secret-1', 'secret-2'],
        agentPolicyIds: ['agent-policy-1'],
      });

      expect(esClientMock.transport.request).not.toHaveBeenCalled();
    });

    it('skips all deletions when agentPolicyIds is omitted', async () => {
      // findFleetPoliciesUsingSecrets returns checkFailed: true for empty agentPolicyIds
      mockedFindFleetPolicies.mockResolvedValue({ referencedIds: new Set(), checkFailed: true });

      await deleteSecretsIfNotReferenced({
        esClient: esClientMock,
        soClient: soClientMock,
        ids: ['secret-1'],
      });

      expect(esClientMock.transport.request).not.toHaveBeenCalled();
    });

    it('deletes only the unreferenced subset when some ids are referenced by a compiled doc', async () => {
      mockedFindFleetPolicies.mockResolvedValue({
        referencedIds: new Set(['still-in-compiled-doc']),
        checkFailed: false,
      });

      await deleteSecretsIfNotReferenced({
        esClient: esClientMock,
        soClient: soClientMock,
        ids: ['still-in-compiled-doc', 'safe-to-delete'],
        agentPolicyIds: ['agent-policy-1'],
      });

      // Only safe-to-delete should be deleted, not still-in-compiled-doc
      const deletedPaths: string[] = esClientMock.transport.request.mock.calls.map(
        (call) => (call[0] as any).path as string
      );
      expect(deletedPaths.some((p) => p.includes('safe-to-delete'))).toBe(true);
      expect(deletedPaths.some((p) => p.includes('still-in-compiled-doc'))).toBe(false);
    });

    it('does not throw when the underlying deleteSecrets call rejects — logs a warn', async () => {
      esClientMock.transport.request.mockRejectedValueOnce(new Error('ES error'));

      await expect(
        deleteSecretsIfNotReferenced({
          esClient: esClientMock,
          soClient: soClientMock,
          ids: ['secret-1'],
          agentPolicyIds: ['agent-policy-1'],
        })
      ).resolves.not.toThrow();
    });
  });

  describe('assertSecretIdsReusable', () => {
    const soClientMock = savedObjectsClientMock.create();

    beforeEach(() => {
      mockedPackagePolicyService.list.mockReset();
      mockedPackagePolicyService.list.mockResolvedValue({ total: 0, items: [] } as any);
    });

    it('does nothing and looks nothing up without ids', async () => {
      await assertSecretIdsReusable(soClientMock, []);
      expect(mockedPackagePolicyService.list).not.toHaveBeenCalled();
    });

    it('accepts ids a package policy the caller can see references', async () => {
      mockedPackagePolicyService.list.mockResolvedValue({
        total: 1,
        items: [
          { id: 'sibling', secret_references: [{ id: 'used-1' }], policy_ids: ['agent-policy-1'] },
        ],
      } as any);
      await expect(assertSecretIdsReusable(soClientMock, ['used-1'])).resolves.toBeUndefined();
    });

    it('rejects ids no package policy references, naming them', async () => {
      await expect(assertSecretIdsReusable(soClientMock, ['someone-elses-secret'])).rejects.toThrow(
        /someone-elses-secret/
      );
    });

    it('rejects when only some of the ids are in use', async () => {
      mockedPackagePolicyService.list.mockResolvedValue({
        total: 1,
        items: [
          { id: 'sibling', secret_references: [{ id: 'used' }], policy_ids: ['agent-policy-1'] },
        ],
      } as any);
      await expect(assertSecretIdsReusable(soClientMock, ['used', 'unknown'])).rejects.toThrow(
        /unknown/
      );
    });
  });

  describe('findPackagePoliciesUsingSecrets', () => {
    const soClient = savedObjectsClientMock.create();

    beforeEach(() => {
      mockedPackagePolicyService.list.mockReset();
      mockedPackagePolicyService.list.mockResolvedValue({ total: 0, items: [] } as any);
    });

    it('quotes each id so the generated kuery is valid even when an id contains a KQL keyword', async () => {
      // Real-world ids from https://github.com/elastic/kibana/issues/273040 that end in "Not",
      // which an unquoted kuery would parse as the NOT operator.
      const ids = ['_3bpqZ4BbB0ae8-cYNot', '_nbpqZ4BbB0ae8-cYNot'];

      await findPackagePoliciesUsingSecrets({ soClient, ids });

      const { kuery } = mockedPackagePolicyService.list.mock.calls[0][1];

      expect(kuery).toBe(
        'ingest-package-policies.secret_references.id: ("_3bpqZ4BbB0ae8-cYNot" or "_nbpqZ4BbB0ae8-cYNot")'
      );
      // This is the actual bug: before quoting, this expression throws KQLSyntaxError.
      expect(() => fromKueryExpression(kuery as string)).not.toThrow();
    });

    it('produces a parseable kuery for ids containing other KQL keywords and quote characters', async () => {
      const ids = ['idAndSuffix', 'idOrSuffix', 'id"with"quotes'];

      await findPackagePoliciesUsingSecrets({ soClient, ids });

      const { kuery } = mockedPackagePolicyService.list.mock.calls[0][1];

      expect(() => fromKueryExpression(kuery as string)).not.toThrow();
    });
  });

  describe('YAML secret variables', () => {
    const esClientMock = elasticsearchServiceMock.createInternalClient();
    let seq = 0;

    const yamlSecretPackage = {
      name: 'synthetics',
      title: 'Elastic Synthetics',
      version: '1.14.0',
      description: 'Synthetics',
      type: 'integration',
      status: 'installed',
      data_streams: [
        {
          dataset: 'http',
          streams: [
            {
              input: 'synthetics/http',
              title: 'HTTP',
              vars: [
                { name: 'password', type: 'yaml', secret: true },
                { name: 'ssl.key', type: 'yaml', secret: true },
                { name: 'check.request.headers', type: 'yaml', secret: true },
                { name: 'check.response.json', type: 'yaml', secret: true },
                { name: 'synthetics_args', type: 'yaml', secret: true },
              ],
            },
          ],
        },
      ],
      policy_templates: [
        {
          name: 'synthetics',
          title: 'Elastic Synthetics',
          description: 'Synthetics',
          inputs: [
            {
              type: 'synthetics/http',
              title: 'HTTP',
            },
          ],
        },
      ],
    } as unknown as PackageInfo;

    beforeEach(() => {
      seq = 0;
      esClientMock.transport.request.mockReset();
      esClientMock.transport.request.mockImplementation(async () => ({
        id: `secret-${++seq}`,
      }));
    });

    it('extracts scalar and structured YAML leaf strings into Fleet secrets on create', async () => {
      const policy = {
        inputs: [
          {
            type: 'synthetics/http',
            policy_template: 'synthetics',
            enabled: true,
            streams: [
              {
                enabled: true,
                data_stream: { dataset: 'http', type: 'synthetics' },
                vars: {
                  password: { type: 'yaml', value: '"super:secret#1"' },
                  'ssl.key': {
                    type: 'yaml',
                    value: '"-----BEGIN PRIVATE KEY-----\\nABC\\n-----END PRIVATE KEY-----"',
                  },
                  'check.request.headers': {
                    type: 'yaml',
                    value: '{"Authorization":"Bearer tok-123","X-Empty":"","X-Count":42}',
                  },
                  'check.response.json': {
                    type: 'yaml',
                    value:
                      '[{"description":"token check","expression":"body.ok == true","flag":true}]',
                  },
                  synthetics_args: {
                    type: 'yaml',
                    value: '["--flag","val"]',
                  },
                },
              },
            ],
          },
        ],
      } as unknown as NewPackagePolicy;

      const result = await extractAndWriteSecrets({
        packagePolicy: policy,
        packageInfo: yamlSecretPackage,
        esClient: esClientMock,
      });

      const storedValues = esClientMock.transport.request.mock.calls.map(
        ([req]) => (req.body as { value: string }).value
      );
      expect(storedValues).toEqual([
        'super:secret#1',
        '-----BEGIN PRIVATE KEY-----\nABC\n-----END PRIVATE KEY-----',
        'Bearer tok-123',
        'token check',
        'body.ok == true',
        '--flag',
        'val',
      ]);

      const streamVars = result.packagePolicy.inputs[0].streams[0].vars!;
      expect(streamVars.password.value).toEqual({ id: 'secret-1', isSecretRef: true });
      expect(streamVars['ssl.key'].value).toEqual({ id: 'secret-2', isSecretRef: true });
      expect(streamVars['check.request.headers'].value).toEqual({
        isSecretRef: true,
        ids: ['secret-3'],
        yaml: '{"Authorization":"$co.elastic.secret{secret-3}","X-Empty":"","X-Count":42}',
      });
      expect(streamVars['check.response.json'].value).toEqual({
        isSecretRef: true,
        ids: ['secret-4', 'secret-5'],
        yaml: '[{"description":"$co.elastic.secret{secret-4}","expression":"$co.elastic.secret{secret-5}","flag":true}]',
      });
      expect(streamVars.synthetics_args.value).toEqual({
        isSecretRef: true,
        ids: ['secret-6', 'secret-7'],
        yaml: '["$co.elastic.secret{secret-6}","$co.elastic.secret{secret-7}"]',
      });
      expect(result.secretReferences).toEqual([
        { id: 'secret-1' },
        { id: 'secret-2' },
        { id: 'secret-3' },
        { id: 'secret-4' },
        { id: 'secret-5' },
        { id: 'secret-6' },
        { id: 'secret-7' },
      ]);
    });

    it('creates no secrets for empty YAML values or objects with no non-empty strings', async () => {
      const policy = {
        inputs: [
          {
            type: 'synthetics/http',
            policy_template: 'synthetics',
            enabled: true,
            streams: [
              {
                enabled: true,
                data_stream: { dataset: 'http', type: 'synthetics' },
                vars: {
                  password: { type: 'yaml', value: '""' },
                  'check.request.headers': { type: 'yaml', value: '{}' },
                  synthetics_args: { type: 'yaml', value: '[]' },
                },
              },
            ],
          },
        ],
      } as unknown as NewPackagePolicy;

      const result = await extractAndWriteSecrets({
        packagePolicy: policy,
        packageInfo: yamlSecretPackage,
        esClient: esClientMock,
      });

      expect(esClientMock.transport.request).not.toHaveBeenCalled();
      expect(result.secretReferences).toEqual([]);
      expect(result.packagePolicy.inputs[0].streams[0].vars!['check.request.headers'].value).toBe(
        '{}'
      );
    });

    it('rotates, preserves, clears, and upgrades YAML secret vars on update', async () => {
      const oldPolicy = {
        inputs: [
          {
            type: 'synthetics/http',
            policy_template: 'synthetics',
            enabled: true,
            streams: [
              {
                enabled: true,
                data_stream: { dataset: 'http', type: 'synthetics' },
                vars: {
                  // Unchanged secret ref
                  password: { type: 'yaml', value: { isSecretRef: true, id: 'old-pw' } },
                  // Updated structured secret ref
                  'check.request.headers': {
                    type: 'yaml',
                    value: {
                      isSecretRef: true,
                      ids: ['old-h1', 'old-h2'],
                      yaml: '{"A":"$co.elastic.secret{old-h1}","B":"$co.elastic.secret{old-h2}"}',
                    },
                  },
                  // Cleared to empty object
                  synthetics_args: {
                    type: 'yaml',
                    value: {
                      isSecretRef: true,
                      ids: ['old-arg'],
                      yaml: '["$co.elastic.secret{old-arg}"]',
                    },
                  },
                  // Migrated from legacy plaintext on upgrade
                  'ssl.key': { type: 'yaml', value: '"LEGACY_PEM_KEY"' },
                },
              },
            ],
          },
        ],
      } as unknown as PackagePolicy;

      const updatePolicy = {
        inputs: [
          {
            type: 'synthetics/http',
            policy_template: 'synthetics',
            enabled: true,
            streams: [
              {
                enabled: true,
                data_stream: { dataset: 'http', type: 'synthetics' },
                vars: {
                  password: { type: 'yaml', value: { isSecretRef: true, id: 'old-pw' } },
                  'check.request.headers': {
                    type: 'yaml',
                    value: '{"Authorization":"Bearer rotated"}',
                  },
                  synthetics_args: { type: 'yaml', value: '{}' },
                  'ssl.key': { type: 'yaml', value: '"LEGACY_PEM_KEY"' },
                },
              },
            ],
          },
        ],
      } as unknown as UpdatePackagePolicy;

      const result = await extractAndUpdateSecrets({
        oldPackagePolicy: oldPolicy,
        packagePolicyUpdate: updatePolicy,
        packageInfo: yamlSecretPackage,
        esClient: esClientMock,
      });

      const storedValues = esClientMock.transport.request.mock.calls.map(
        ([req]) => (req.body as { value: string }).value
      );
      expect(storedValues).toEqual(['Bearer rotated', 'LEGACY_PEM_KEY']);

      const streamVars = result.packagePolicyUpdate.inputs[0].streams[0].vars!;
      expect(streamVars.password.value).toEqual({ isSecretRef: true, id: 'old-pw' });
      expect(streamVars['check.request.headers'].value).toEqual({
        isSecretRef: true,
        ids: ['secret-1'],
        yaml: '{"Authorization":"$co.elastic.secret{secret-1}"}',
      });
      expect(streamVars.synthetics_args.value).toBe('{}');
      expect(streamVars['ssl.key'].value).toEqual({ isSecretRef: true, id: 'secret-2' });

      expect(result.secretReferences).toEqual([
        { id: 'old-pw' },
        { id: 'secret-1' },
        { id: 'secret-2' },
      ]);
      expect(result.secretsToDelete).toEqual([
        { id: 'old-h1' },
        { id: 'old-h2' },
        { id: 'old-arg' },
      ]);
    });

    it('leaves unquoted non-string YAML scalars typed and unextracted while extracting quoted numeric strings', async () => {
      const policy = {
        inputs: [
          {
            type: 'synthetics/http',
            policy_template: 'synthetics',
            enabled: true,
            streams: [
              {
                enabled: true,
                data_stream: { dataset: 'http', type: 'synthetics' },
                vars: {
                  // Unquoted top-level numeric/boolean scalars stay unextracted so YAML types are preserved
                  password: { type: 'yaml', value: '123456' },
                  'ssl.key': { type: 'yaml', value: 'false' },
                  // Quoted numeric strings are extracted as secrets; unquoted numeric leaves stay typed
                  'check.request.headers': {
                    type: 'yaml',
                    value: '{"X-Api-Key":1234567890,"X-Quoted-Key":"1234567890"}',
                  },
                },
              },
            ],
          },
        ],
      } as unknown as NewPackagePolicy;

      const result = await extractAndWriteSecrets({
        packagePolicy: policy,
        packageInfo: yamlSecretPackage,
        esClient: esClientMock,
      });

      const storedValues = esClientMock.transport.request.mock.calls.map(
        ([req]) => (req.body as { value: string }).value
      );
      expect(storedValues).toEqual(['1234567890']);

      const streamVars = result.packagePolicy.inputs[0].streams[0].vars!;
      expect(streamVars.password.value).toBe('123456');
      expect(streamVars['ssl.key'].value).toBe('false');
      expect(streamVars['check.request.headers'].value).toEqual({
        isSecretRef: true,
        ids: ['secret-1'],
        yaml: '{"X-Api-Key":1234567890,"X-Quoted-Key":"$co.elastic.secret{secret-1}"}',
      });
    });

    it('persists type yaml when extracting a yaml secret variable whose legacy entry omitted type', async () => {
      const policy = {
        inputs: [
          {
            type: 'synthetics/http',
            policy_template: 'synthetics',
            enabled: true,
            streams: [
              {
                enabled: true,
                data_stream: { dataset: 'http', type: 'synthetics' },
                vars: {
                  'check.request.headers': {
                    value: '{"Authorization":"Bearer tok-legacy"}',
                  },
                },
              },
            ],
          },
        ],
      } as unknown as NewPackagePolicy;

      const result = await extractAndWriteSecrets({
        packagePolicy: policy,
        packageInfo: yamlSecretPackage,
        esClient: esClientMock,
      });

      const streamVars = result.packagePolicy.inputs[0].streams[0].vars!;
      expect(streamVars['check.request.headers']).toEqual({
        type: 'yaml',
        value: {
          isSecretRef: true,
          ids: ['secret-1'],
          yaml: '{"Authorization":"$co.elastic.secret{secret-1}"}',
        },
      });
    });

    it('fails closed without leaking source text when a secret YAML variable contains invalid YAML', async () => {
      const policy = {
        inputs: [
          {
            type: 'synthetics/http',
            policy_template: 'synthetics',
            enabled: false,
            streams: [
              {
                enabled: false,
                data_stream: { dataset: 'http', type: 'synthetics' },
                vars: {
                  'check.request.headers': {
                    type: 'yaml',
                    value: 'Authorization: [super-secret-value',
                  },
                },
              },
            ],
          },
        ],
      } as unknown as NewPackagePolicy;

      await expect(
        extractAndWriteSecrets({
          packagePolicy: policy,
          packageInfo: yamlSecretPackage,
          esClient: esClientMock,
        })
      ).rejects.toThrow(
        /^Invalid YAML in secret variable "inputs\.0\.streams\.0\.vars\.check\.request\.headers"$/
      );
      expect(esClientMock.transport.request).not.toHaveBeenCalled();
    });

    it('rejects structured YAML secret variables exceeding 500 string leaves', async () => {
      const manyHeaders = Object.fromEntries(
        Array.from({ length: 501 }, (_, i) => [`X-Key-${i}`, `val-${i}`])
      );
      const policy = {
        inputs: [
          {
            type: 'synthetics/http',
            policy_template: 'synthetics',
            enabled: true,
            streams: [
              {
                enabled: true,
                data_stream: { dataset: 'http', type: 'synthetics' },
                vars: {
                  'check.request.headers': { type: 'yaml', value: JSON.stringify(manyHeaders) },
                },
              },
            ],
          },
        ],
      } as unknown as NewPackagePolicy;

      await expect(
        extractAndWriteSecrets({
          packagePolicy: policy,
          packageInfo: yamlSecretPackage,
          esClient: esClientMock,
        })
      ).rejects.toThrow(/exceeds maximum of 500 secret values/);
      expect(esClientMock.transport.request).not.toHaveBeenCalled();
    });

    it('rejects structured YAML secret variables exceeding the max serialized length before creating secrets', async () => {
      const oversized = { ['k'.repeat(262145)]: 'secret-val' };
      const policy = {
        inputs: [
          {
            type: 'synthetics/http',
            policy_template: 'synthetics',
            enabled: true,
            streams: [
              {
                enabled: true,
                data_stream: { dataset: 'http', type: 'synthetics' },
                vars: {
                  'check.request.headers': { type: 'yaml', value: JSON.stringify(oversized) },
                },
              },
            ],
          },
        ],
      } as unknown as NewPackagePolicy;

      await expect(
        extractAndWriteSecrets({
          packagePolicy: policy,
          packageInfo: yamlSecretPackage,
          esClient: esClientMock,
        })
      ).rejects.toThrow(/exceeds maximum serialized length of 262144 characters/);
      expect(esClientMock.transport.request).not.toHaveBeenCalled();
    });

    it('rejects !!omap, !!set, and !!binary YAML tags in secret YAML variables instead of leaving plaintext or dropping data', async () => {
      for (const yamlSource of [
        '!!omap\n- Authorization: "Bearer top-secret"\n- X-Api-Key: "key-2"\n',
        'headers:\n  !!set\n  ? "Bearer top-secret"\n',
        'payload: !!binary "c2VjcmV0"\n',
      ]) {
        const policy = {
          inputs: [
            {
              type: 'synthetics/http',
              policy_template: 'synthetics',
              enabled: true,
              streams: [
                {
                  enabled: true,
                  data_stream: { dataset: 'http', type: 'synthetics' },
                  vars: {
                    'check.request.headers': { type: 'yaml', value: yamlSource },
                  },
                },
              ],
            },
          ],
        } as unknown as NewPackagePolicy;

        await expect(
          extractAndWriteSecrets({
            packagePolicy: policy,
            packageInfo: yamlSecretPackage,
            esClient: esClientMock,
          })
        ).rejects.toThrow(/Unsupported YAML/i);
      }
      expect(esClientMock.transport.request).not.toHaveBeenCalled();
    });

    it('normalizes explicit non-yaml type to yaml when extracting a manifest yaml secret', async () => {
      const policy = {
        inputs: [
          {
            type: 'synthetics/http',
            policy_template: 'synthetics',
            enabled: true,
            streams: [
              {
                enabled: true,
                data_stream: { dataset: 'http', type: 'synthetics' },
                vars: {
                  'check.request.headers': {
                    type: 'text',
                    value: 'Authorization: "Bearer tok-1"\nX-Api-Key: "key-2"\n',
                  },
                  password: {
                    type: 'text',
                    value: '"my-password"',
                  },
                },
              },
            ],
          },
        ],
      } as unknown as NewPackagePolicy;

      const result = await extractAndWriteSecrets({
        packagePolicy: policy,
        packageInfo: yamlSecretPackage,
        esClient: esClientMock,
      });

      const streamVars = result.packagePolicy.inputs[0].streams[0].vars!;
      expect(streamVars['check.request.headers'].type).toBe('yaml');
      expect(streamVars.password.type).toBe('yaml');
    });

    it('validates provided structured YAML secret refs even on disabled streams', async () => {
      for (const badRef of [
        {
          isSecretRef: true,
          ids: ['own-1'],
          yaml: 'Authorization: "$co.elastic.secret{own-1}"\nX-Leak: "plaintext-secret"\n',
        },
        {
          isSecretRef: true,
          ids: ['own-1'],
          yaml: 'Authorization: "$co.elastic.secret{own-1}"\nX-Stolen: "\\u0024co.elastic.secret{victim}"\n',
        },
        {
          isSecretRef: true,
          ids: ['own-1'],
          yaml: '!!omap\n- Authorization: "$co.elastic.secret{victim}"\n',
        },
      ]) {
        const policy = {
          inputs: [
            {
              type: 'synthetics/http',
              policy_template: 'synthetics',
              enabled: false,
              streams: [
                {
                  enabled: false,
                  data_stream: { dataset: 'http', type: 'synthetics' },
                  vars: {
                    'check.request.headers': { type: 'yaml', value: badRef },
                  },
                },
              ],
            },
          ],
        } as unknown as NewPackagePolicy;

        await expect(
          extractAndWriteSecrets({
            packagePolicy: policy,
            packageInfo: yamlSecretPackage,
            esClient: esClientMock,
          })
        ).rejects.toThrow(/Invalid structured YAML secret reference/i);
      }
      expect(esClientMock.transport.request).not.toHaveBeenCalled();
    });

    it('rejects non-string values (such as malformed secret ref objects) in YAML secret variables', async () => {
      for (const nonStringValue of [
        {
          isSecretRef: 1,
          ids: ['own-1'],
          yaml: 'Authorization: "$co.elastic.secret{victim}"\n',
        },
        { Authorization: 'Bearer raw-object' },
      ]) {
        const policy = {
          inputs: [
            {
              type: 'synthetics/http',
              policy_template: 'synthetics',
              enabled: true,
              streams: [
                {
                  enabled: true,
                  data_stream: { dataset: 'http', type: 'synthetics' },
                  vars: {
                    'check.request.headers': {
                      type: 'yaml',
                      value: nonStringValue,
                    },
                  },
                },
              ],
            },
          ],
        } as unknown as NewPackagePolicy;

        await expect(
          extractAndWriteSecrets({
            packagePolicy: policy,
            packageInfo: yamlSecretPackage,
            esClient: esClientMock,
          })
        ).rejects.toThrow(
          /^Invalid YAML in secret variable "inputs\.0\.streams\.0\.vars\.check\.request\.headers"$/
        );
      }

      expect(esClientMock.transport.request).not.toHaveBeenCalled();
    });
  });
});
