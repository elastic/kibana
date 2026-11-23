/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

jest.mock('../epm/packages');

import type { SecurityRoleDescriptor } from '@elastic/elasticsearch/lib/api/types';
import { loggingSystemMock } from '@kbn/core/server/mocks';

import { DATA_STREAM_TYPE_VAR_NAME } from '../../../common/constants';
import type { PackagePolicy, RegistryDataStream } from '../../types';

import { appContextService } from '../app_context';

import type { DataStreamMeta } from './package_policies_to_agent_permissions';
import {
  getDataStreamPrivileges,
  storedPackagePoliciesToAgentPermissions,
  UNIVERSAL_PROFILING_PERMISSIONS,
} from './package_policies_to_agent_permissions';
import { getRoleDescriptorNames } from './role_descriptor_name';

const packageInfoCache = new Map();
packageInfoCache.set('test_package-0.0.0', {
  name: 'test_package',
  version: '0.0.0',
  latestVersion: '0.0.0',
  release: 'experimental',
  format_version: '1.0.0',
  title: 'Test Package',
  description: '',
  icons: [],
  owner: { github: '' },
  status: 'not_installed',
  assets: {
    kibana: {
      csp_rule_template: [],
      dashboard: [],
      visualization: [],
      search: [],
      index_pattern: [],
      map: [],
      lens: [],
      security_ai_prompt: [],
      security_rule: [],
      ml_module: [],
      tag: [],
      osquery_pack_asset: [],
      osquery_saved_query: [],
    },
    elasticsearch: {
      component_template: [],
      ingest_pipeline: [],
      ilm_policy: [],
      transform: [],
      index_template: [],
      data_stream_ilm_policy: [],
      ml_model: [],
    },
  },
  data_streams: [
    {
      type: 'logs',
      dataset: 'some-logs',
      title: '',
      release: '',
      package: 'test_package',
      path: '',
      ingest_pipeline: '',
      streams: [{ input: 'test-logs', title: 'Test Logs', template_path: '' }],
    },
    {
      type: 'metrics',
      dataset: 'some-metrics',
      title: '',
      release: '',
      package: 'test_package',
      path: '',
      ingest_pipeline: '',
      streams: [{ input: 'test-metrics', title: 'Test Logs', template_path: '' }],
    },
  ],
});
packageInfoCache.set('osquery_manager-0.3.0', {
  format_version: '1.0.0',
  name: 'osquery_manager',
  title: 'Osquery Manager',
  version: '0.3.0',
  license: 'basic',
  description:
    'Centrally manage osquery deployments, run live queries, and schedule recurring queries',
  type: 'integration',
  release: 'beta',
  categories: ['security', 'os_system', 'config_management'],
  icons: [
    {
      src: '/img/logo_osquery.svg',
      title: 'logo osquery',
      size: '32x32',
      type: 'image/svg+xml',
    },
  ],
  owner: { github: 'elastic/integrations' },
  readme: '/package/osquery_manager/0.3.0/docs/README.md',
  data_streams: [
    {
      dataset: 'osquery_manager.result',
      package: 'osquery_manager',
      ingest_pipeline: 'test',
      path: 'result',
      streams: [],
      title: 'Osquery Manager queries',
      type: 'logs',
      release: 'experimental',
    },
  ],
  latestVersion: '0.3.0',
  notice: undefined,
  status: 'not_installed',
  assets: {
    kibana: {
      csp_rule_template: [],
      dashboard: [],
      visualization: [],
      search: [],
      index_pattern: [],
      map: [],
      lens: [],
      security_ai_prompt: [],
      security_rule: [],
      ml_module: [],
      tag: [],
      osquery_pack_asset: [],
      osquery_saved_query: [],
    },
    elasticsearch: {
      component_template: [],
      ingest_pipeline: [],
      ilm_policy: [],
      transform: [],
      index_template: [],
      data_stream_ilm_policy: [],
      ml_model: [],
    },
  },
});
packageInfoCache.set('profiler_symbolizer-8.8.0-preview', {
  format_version: '2.7.0',
  name: 'profiler_symbolizer',
  title: 'Universal Profiling Symbolizer',
  version: '8.8.0-preview',
  license: 'basic',
  description:
    ' Fleet-wide, whole-system, continuous profiling with zero instrumentation. Symbolize native frames.',
  type: 'integration',
  release: 'beta',
  categories: ['monitoring', 'elastic_stack'],
  icons: [
    {
      src: '/img/logo_profiling_symbolizer.svg',
      title: 'logo symbolizer',
      size: '32x32',
      type: 'image/svg+xml',
    },
  ],
  owner: { github: 'elastic/profiling' },
  data_streams: [],
  latestVersion: '8.8.0-preview',
  notice: undefined,
  status: 'not_installed',
  assets: {
    kibana: {
      csp_rule_template: [],
      dashboard: [],
      visualization: [],
      search: [],
      index_pattern: [],
      map: [],
      lens: [],
      security_ai_prompt: [],
      security_rule: [],
      ml_module: [],
      tag: [],
      osquery_pack_asset: [],
      osquery_saved_query: [],
    },
    elasticsearch: {
      component_template: [],
      ingest_pipeline: [],
      ilm_policy: [],
      transform: [],
      index_template: [],
      data_stream_ilm_policy: [],
      ml_model: [],
    },
  },
});
packageInfoCache.set('profiler_collector-8.9.0-preview', {
  format_version: '2.7.0',
  name: 'profiler_collector',
  title: 'Universal Profiling Collector',
  version: '8.9.0-preview',
  license: 'basic',
  description:
    'Fleet-wide, whole-system, continuous profiling with zero instrumentation. Collect profiling data.',
  type: 'integration',
  release: 'beta',
  categories: ['monitoring', 'elastic_stack'],
  icons: [
    {
      src: '/img/logo_profiling_symbolizer.svg',
      title: 'logo symbolizer',
      size: '32x32',
      type: 'image/svg+xml',
    },
  ],
  owner: { github: 'elastic/profiling' },
  data_streams: [],
  latestVersion: '8.9.0-preview',
  notice: undefined,
  status: 'not_installed',
  assets: {
    kibana: {
      csp_rule_template: [],
      dashboard: [],
      visualization: [],
      search: [],
      index_pattern: [],
      map: [],
      lens: [],
      security_ai_prompt: [],
      security_rule: [],
      ml_module: [],
      tag: [],
      osquery_pack_asset: [],
      osquery_saved_query: [],
    },
    elasticsearch: {
      component_template: [],
      ingest_pipeline: [],
      ilm_policy: [],
      transform: [],
      index_template: [],
      data_stream_ilm_policy: [],
      ml_model: [],
    },
  },
});

packageInfoCache.set('apm-8.9.0-preview', {
  format_version: '2.7.0',
  name: 'apm',
  title: 'APM',
  version: '8.9.0-preview',
  license: 'basic',
  description: 'APM Server integration',
  type: 'integration',
  release: 'beta',
  categories: ['observability'],
  icons: [],
  owner: { github: 'elastic/apm-server' },
  data_streams: [],
  latestVersion: '8.9.0-preview',
  status: 'not_installed',
  assets: {
    kibana: {
      csp_rule_template: [],
      dashboard: [],
      visualization: [],
      search: [],
      index_pattern: [],
      map: [],
      lens: [],
      security_ai_prompt: [],
      security_rule: [],
      ml_module: [],
      tag: [],
      osquery_pack_asset: [],
      osquery_saved_query: [],
    },
    elasticsearch: {
      component_template: [],
      ingest_pipeline: [],
      ilm_policy: [],
      transform: [],
      index_template: [],
      data_stream_ilm_policy: [],
      ml_model: [],
    },
  },
});

packageInfoCache.set('sql_input-1.0.0', {
  format_version: '3.1.5',
  name: 'sql_input',
  title: 'SQL Input',
  version: '1.0.0',
  type: 'input',
  release: 'ga',
  policy_templates: [
    {
      name: 'mysql',
      type: 'metrics',
      title: 'MySQL',
      description: 'Collect metrics from MySQL.',
      input: 'sql/metrics',
      template_path: 'input.yml.hbs',
      vars: [],
    },
  ],
  data_streams: [],
  latestVersion: '1.0.0',
  status: 'not_installed',
  assets: { kibana: {}, elasticsearch: {} },
});

// Package that is NOT agentless-eligible (no policy template enables the agentless deployment mode).
packageInfoCache.set('non_agentless_pkg-1.0.0', {
  format_version: '2.7.0',
  name: 'non_agentless_pkg',
  title: 'Non Agentless Package',
  version: '1.0.0',
  type: 'integration',
  release: 'ga',
  policy_templates: [
    {
      name: 'logs',
      title: 'Logs',
      description: 'Collect logs.',
      inputs: [{ type: 'logfile', title: 'Logs', description: 'Collect logs.' }],
    },
  ],
  data_streams: [
    {
      type: 'logs',
      dataset: 'non_agentless_pkg.logs',
      title: 'Logs',
      release: 'ga',
      package: 'non_agentless_pkg',
      path: 'logs',
      streams: [],
    },
  ],
  latestVersion: '1.0.0',
  status: 'not_installed',
  assets: { kibana: {}, elasticsearch: {} },
} as any);

// Package that IS agentless-eligible (a policy template enables the agentless deployment mode).
packageInfoCache.set('agentless_pkg-1.0.0', {
  format_version: '2.7.0',
  name: 'agentless_pkg',
  title: 'Agentless Package',
  version: '1.0.0',
  type: 'integration',
  release: 'ga',
  policy_templates: [
    {
      name: 'agentless',
      title: 'Agentless',
      description: 'Agentless-eligible template.',
      deployment_modes: { agentless: { enabled: true } },
      inputs: [{ type: 'httpjson', title: 'HTTP JSON', description: 'Collect over HTTP.' }],
    },
  ],
  data_streams: [
    {
      type: 'logs',
      dataset: 'agentless_pkg.logs',
      title: 'Logs',
      release: 'ga',
      package: 'agentless_pkg',
      path: 'logs',
      streams: [],
    },
  ],
  latestVersion: '1.0.0',
  status: 'not_installed',
  assets: { kibana: {}, elasticsearch: {} },
} as any);


describe('storedPackagePoliciesToAgentPermissions()', () => {
  it('Returns `undefined` if there are no package policies', async () => {
    const permissions = await storedPackagePoliciesToAgentPermissions(packageInfoCache, 'test', []);
    expect(permissions).toBeUndefined();
  });

  it('Throw an error if package policies is not an array', () => {
    expect(() =>
      storedPackagePoliciesToAgentPermissions(packageInfoCache, 'test', undefined)
    ).toThrow(/storedPackagePoliciesToAgentPermissions should be called with a PackagePolicy/);
  });

  it('Returns the default permissions if a package policy does not have a package', () => {
    expect(() =>
      storedPackagePoliciesToAgentPermissions(packageInfoCache, 'test', [
        { name: 'foo', package: undefined } as PackagePolicy,
      ])
    ).toThrow(/No package for package policy foo/);
  });

  it('Returns the permissions for the enabled inputs', async () => {
    const packagePolicies: PackagePolicy[] = [
      {
        id: 'package-policy-uuid-test-123',
        name: 'test-policy',
        namespace: 'test',
        enabled: true,
        package: { name: 'test_package', version: '0.0.0', title: 'Test Package' },
        inputs: [
          {
            type: 'test-logs',
            enabled: true,
            streams: [
              {
                id: 'test-logs',
                enabled: true,
                data_stream: { type: 'logs', dataset: 'some-logs' },
              },
            ],
          },
          {
            type: 'test-metrics',
            enabled: false,
            streams: [
              {
                id: 'test-logs',
                enabled: false,
                data_stream: { type: 'metrics', dataset: 'some-metrics' },
              },
            ],
          },
        ],
        created_at: '',
        updated_at: '',
        created_by: '',
        updated_by: '',
        revision: 1,
        policy_id: '',
        policy_ids: [''],
      },
    ];

    const permissions = await storedPackagePoliciesToAgentPermissions(
      packageInfoCache,
      'test',
      packagePolicies
    );
    expect(permissions).toMatchObject({
      'package-policy-uuid-test-123': {
        indices: [
          {
            names: ['logs-some-logs-test'],
            privileges: ['auto_configure', 'create_doc'],
          },
        ],
      },
    });
  });

  it('Returns the dataset for the compiled data_streams', async () => {
    const packagePolicies: PackagePolicy[] = [
      {
        id: 'package-policy-uuid-test-123',
        name: 'test-policy',
        namespace: 'test',
        enabled: true,
        package: { name: 'test_package', version: '0.0.0', title: 'Test Package' },
        inputs: [
          {
            type: 'test-logs',
            enabled: true,
            streams: [
              {
                id: 'test-logs',
                enabled: true,
                data_stream: { type: 'logs', dataset: 'some-logs' },
                compiled_stream: { data_stream: { dataset: 'compiled' } },
              },
            ],
          },
        ],
        created_at: '',
        updated_at: '',
        created_by: '',
        updated_by: '',
        revision: 1,
        policy_id: '',
        policy_ids: [''],
      },
    ];

    const permissions = await storedPackagePoliciesToAgentPermissions(
      packageInfoCache,
      'test',
      packagePolicies
    );
    expect(permissions).toMatchObject({
      'package-policy-uuid-test-123': {
        indices: [
          {
            names: ['logs-compiled-test'],
            privileges: ['auto_configure', 'create_doc'],
          },
        ],
      },
    });
  });

  it('Returns the cluster privileges if there is one in the package policy', async () => {
    const packagePolicies: PackagePolicy[] = [
      {
        id: 'package-policy-uuid-test-123',
        name: 'test-policy',
        namespace: 'test',
        enabled: true,
        package: { name: 'test_package', version: '0.0.0', title: 'Test Package' },
        elasticsearch: {
          privileges: {
            cluster: ['monitor'],
          },
        },
        inputs: [
          {
            type: 'test-logs',
            enabled: true,
            streams: [
              {
                id: 'test-logs',
                enabled: true,
                data_stream: { type: 'logs', dataset: 'some-logs' },
                compiled_stream: { data_stream: { dataset: 'compiled' } },
              },
            ],
          },
        ],
        created_at: '',
        updated_at: '',
        created_by: '',
        updated_by: '',
        revision: 1,
        policy_id: '',
        policy_ids: [''],
      },
    ];

    const permissions = await storedPackagePoliciesToAgentPermissions(
      packageInfoCache,
      'test',
      packagePolicies
    );
    expect(permissions).toMatchObject({
      'package-policy-uuid-test-123': {
        indices: [
          {
            names: ['logs-compiled-test'],
            privileges: ['auto_configure', 'create_doc'],
          },
        ],
        cluster: ['monitor'],
      },
    });
  });

  it('Filters out disallowed cluster privileges and logs a warning', async () => {
    const mockLogger = loggingSystemMock.createLogger();
    jest.spyOn(appContextService, 'getLogger').mockReturnValue(mockLogger);

    const packagePolicies: PackagePolicy[] = [
      {
        id: 'package-policy-uuid-test-123',
        name: 'test-policy',
        namespace: 'test',
        enabled: true,
        package: { name: 'test_package', version: '0.0.0', title: 'Test Package' },
        elasticsearch: {
          privileges: {
            cluster: ['monitor', 'all'],
          },
        },
        inputs: [
          {
            type: 'test-logs',
            enabled: true,
            streams: [
              {
                id: 'test-logs',
                enabled: true,
                data_stream: { type: 'logs', dataset: 'some-logs' },
                compiled_stream: { data_stream: { dataset: 'compiled' } },
              },
            ],
          },
        ],
        created_at: '',
        updated_at: '',
        created_by: '',
        updated_by: '',
        revision: 1,
        policy_id: '',
        policy_ids: [''],
      },
    ];

    const permissions = await storedPackagePoliciesToAgentPermissions(
      packageInfoCache,
      'test',
      packagePolicies
    );
    expect(permissions).toMatchObject({
      'package-policy-uuid-test-123': {
        cluster: ['monitor'],
      },
    });
    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.stringContaining('package-policy-uuid-test-123')
    );
    expect(mockLogger.warn).toHaveBeenCalledWith(expect.stringContaining('all'));
  });

  it('Omits cluster descriptor when all declared cluster privileges are disallowed', async () => {
    const mockLogger = loggingSystemMock.createLogger();
    jest.spyOn(appContextService, 'getLogger').mockReturnValue(mockLogger);

    const packagePolicies: PackagePolicy[] = [
      {
        id: 'package-policy-uuid-test-123',
        name: 'test-policy',
        namespace: 'test',
        enabled: true,
        package: { name: 'test_package', version: '0.0.0', title: 'Test Package' },
        elasticsearch: {
          privileges: {
            cluster: ['all', 'manage_security'],
          },
        },
        inputs: [
          {
            type: 'test-logs',
            enabled: true,
            streams: [
              {
                id: 'test-logs',
                enabled: true,
                data_stream: { type: 'logs', dataset: 'some-logs' },
                compiled_stream: { data_stream: { dataset: 'compiled' } },
              },
            ],
          },
        ],
        created_at: '',
        updated_at: '',
        created_by: '',
        updated_by: '',
        revision: 1,
        policy_id: '',
        policy_ids: [''],
      },
    ];

    const permissions = await storedPackagePoliciesToAgentPermissions(
      packageInfoCache,
      'test',
      packagePolicies
    );
    expect(permissions?.['package-policy-uuid-test-123']).not.toHaveProperty('cluster');
    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.stringContaining('package-policy-uuid-test-123')
    );
  });

  it('Returns the dataset for osquery_manager package', async () => {
    const packagePolicies: PackagePolicy[] = [
      {
        id: 'package-policy-uuid-test-123',
        name: 'test-policy',
        namespace: 'test',
        enabled: true,
        package: { name: 'osquery_manager', version: '0.3.0', title: 'Test Package' },
        inputs: [
          {
            type: 'osquery_manager',
            enabled: true,
            streams: [
              {
                id: 'test-logs',
                enabled: true,
                data_stream: { type: 'logs', dataset: 'some-logs' },
                compiled_stream: { data_stream: { dataset: 'compiled' } },
              },
            ],
          },
        ],
        created_at: '',
        updated_at: '',
        created_by: '',
        updated_by: '',
        revision: 1,
        policy_id: '',
        policy_ids: [''],
      },
    ];

    const permissions = await storedPackagePoliciesToAgentPermissions(
      packageInfoCache,
      'test',
      packagePolicies
    );
    expect(permissions).toMatchObject({
      'package-policy-uuid-test-123': {
        indices: [
          {
            names: ['logs-osquery_manager.result-test'],
            privileges: ['auto_configure', 'create_doc'],
          },
        ],
      },
    });
  });

  it('Returns the Universal Profiling permissions for profiler_symbolizer package', async () => {
    const packagePolicies: PackagePolicy[] = [
      {
        id: 'package-policy-uuid-test-123',
        name: 'test-policy',
        namespace: '',
        enabled: true,
        package: { name: 'profiler_symbolizer', version: '8.8.0-preview', title: 'Test Package' },
        inputs: [
          {
            type: 'pf-elastic-symbolizer',
            enabled: true,
            streams: [],
          },
        ],
        created_at: '',
        updated_at: '',
        created_by: '',
        updated_by: '',
        revision: 1,
        policy_id: '',
        policy_ids: [''],
      },
    ];

    const permissions = await storedPackagePoliciesToAgentPermissions(
      packageInfoCache,
      'test',
      packagePolicies
    );

    expect(permissions).toMatchObject({
      'package-policy-uuid-test-123': {
        indices: [
          {
            names: ['profiling-*'],
            privileges: UNIVERSAL_PROFILING_PERMISSIONS,
          },
        ],
      },
    });
  });
  it('Returns the Universal Profiling permissions for profiler_collector package', async () => {
    const packagePolicies: PackagePolicy[] = [
      {
        id: 'package-policy-uuid-test-123',
        name: 'test-policy',
        namespace: '',
        enabled: true,
        package: { name: 'profiler_collector', version: '8.9.0-preview', title: 'Test Package' },
        inputs: [
          {
            type: 'pf-elastic-collector',
            enabled: true,
            streams: [],
          },
        ],
        created_at: '',
        updated_at: '',
        created_by: '',
        updated_by: '',
        revision: 1,
        policy_id: '',
        policy_ids: [''],
      },
    ];

    const permissions = await storedPackagePoliciesToAgentPermissions(
      packageInfoCache,
      'test',
      packagePolicies
    );

    expect(permissions).toMatchObject({
      'package-policy-uuid-test-123': {
        indices: [
          {
            names: ['profiling-*'],
            privileges: UNIVERSAL_PROFILING_PERMISSIONS,
          },
        ],
      },
    });
  });

  it('returns the correct permissions for the APM package', async () => {
    const packagePolicies: PackagePolicy[] = [
      {
        id: 'package-policy-uuid-test-123',
        name: 'test-policy',
        namespace: '',
        enabled: true,
        package: { name: 'apm', version: '8.9.0-preview', title: 'Test Package' },
        inputs: [
          {
            type: 'pf-elastic-collector',
            enabled: true,
            streams: [],
          },
        ],
        created_at: '',
        updated_at: '',
        created_by: '',
        updated_by: '',
        revision: 1,
        policy_id: '',
        policy_ids: [''],
      },
    ];

    const permissions = await storedPackagePoliciesToAgentPermissions(
      packageInfoCache,
      'test',
      packagePolicies
    );

    expect(permissions).toMatchObject({
      'package-policy-uuid-test-123': {
        cluster: ['cluster:monitor/main'],
        indices: [
          {
            names: ['traces-*', 'logs-*', 'metrics-*'],
            privileges: ['auto_configure', 'create_doc'],
          },
          {
            names: ['traces-apm.sampled-*'],
            privileges: ['auto_configure', 'create_doc', 'maintenance', 'monitor', 'read'],
          },
        ],
      },
    });
  });

  describe('derives index privileges, type and dynamic flags from the manifest', () => {
    let mockLogger: ReturnType<typeof loggingSystemMock.createLogger>;
    beforeEach(() => {
      mockLogger = loggingSystemMock.createLogger();
      jest.spyOn(appContextService, 'getLogger').mockReturnValue(mockLogger);
    });
    afterEach(() => {
      jest.restoreAllMocks();
    });

    const buildPolicy = (dataStreamOverride: any, vars?: any): PackagePolicy[] => [
      {
        id: 'package-policy-uuid-test-123',
        name: 'test-policy',
        namespace: 'test',
        enabled: true,
        package: { name: 'test_package', version: '0.0.0', title: 'Test Package' },
        inputs: [
          {
            type: 'test-logs',
            enabled: true,
            streams: [
              {
                id: 'test-logs',
                enabled: true,
                data_stream: dataStreamOverride,
                ...(vars ? { vars } : {}),
              },
            ],
          },
        ],
        created_at: '',
        updated_at: '',
        created_by: '',
        updated_by: '',
        revision: 1,
        policy_id: '',
        policy_ids: [''],
      } as PackagePolicy,
    ];

    it('uses the manifest over stream-supplied privileges, wildcard type and dynamic flags', async () => {
      const permissions = await storedPackagePoliciesToAgentPermissions(
        packageInfoCache,
        'test',
        buildPolicy({
          type: '*',
          dataset: 'some-logs',
          elasticsearch: {
            dynamic_dataset: true,
            dynamic_namespace: true,
            privileges: { indices: ['all'] },
          },
        })
      );
      expect(permissions).toMatchObject({
        'package-policy-uuid-test-123': {
          indices: [
            {
              names: ['logs-some-logs-test'],
              privileges: ['auto_configure', 'create_doc'],
            },
          ],
        },
      });
    });

    it('ignores client dynamic flags when the manifest does not set them', async () => {
      const permissions = await storedPackagePoliciesToAgentPermissions(
        packageInfoCache,
        'test',
        buildPolicy({
          type: 'logs',
          dataset: 'some-logs',
          elasticsearch: { dynamic_dataset: true, dynamic_namespace: true },
        })
      );
      expect(permissions).toMatchObject({
        'package-policy-uuid-test-123': {
          indices: [
            {
              names: ['logs-some-logs-test'],
              privileges: ['auto_configure', 'create_doc'],
            },
          ],
        },
      });
    });

    it('skips a wildcard-type stream that has no manifest data stream', async () => {
      const permissions = (await storedPackagePoliciesToAgentPermissions(
        packageInfoCache,
        'test',
        buildPolicy({
          type: '*',
          dataset: 'not-in-manifest',
          elasticsearch: { privileges: { indices: ['all'] } },
        })
      )) as Record<string, { indices?: unknown[] }>;
      expect(permissions['package-policy-uuid-test-123'].indices).toEqual([]);
    });

    // sql_input is an input package: its normalized data stream is dynamic
    // (metrics-*-*) and does not declare the data_stream.type var.
    const buildInputPackagePolicy = (typeVarValue: string): PackagePolicy[] => [
      {
        ...buildPolicy({ type: 'metrics', dataset: 'sql_input.mysql' })[0],
        package: { name: 'sql_input', version: '1.0.0', title: 'SQL Input' },
        inputs: [
          {
            type: 'sql/metrics',
            enabled: true,
            streams: [
              {
                id: 'stream-1',
                enabled: true,
                data_stream: { type: 'metrics', dataset: 'sql_input.mysql' },
                vars: { [DATA_STREAM_TYPE_VAR_NAME]: { value: typeVarValue } },
              },
            ],
          },
        ],
      } as PackagePolicy,
    ];

    it.each(['*', 'not-a-type', 'profiles', 'logs'])(
      'ignores a data_stream.type var of %s on an input package stream',
      async (typeVarValue) => {
        const permissions = await storedPackagePoliciesToAgentPermissions(
          packageInfoCache,
          'test',
          buildInputPackagePolicy(typeVarValue)
        );
        expect(permissions).toMatchObject({
          'package-policy-uuid-test-123': {
            indices: [{ names: ['metrics-*-*'], privileges: ['auto_configure', 'create_doc'] }],
          },
        });
      }
    );

    it('ignores the data_stream.type var when the manifest data stream does not declare it', async () => {
      const permissions = await storedPackagePoliciesToAgentPermissions(
        packageInfoCache,
        'test',
        buildPolicy(
          { type: 'logs', dataset: 'some-logs' },
          { [DATA_STREAM_TYPE_VAR_NAME]: { value: 'metrics' } }
        )
      );
      expect(permissions).toMatchObject({
        'package-policy-uuid-test-123': {
          indices: [
            {
              names: ['logs-some-logs-test'],
              privileges: ['auto_configure', 'create_doc'],
            },
          ],
        },
      });
    });

    describe('stored type differs from the permission type', () => {
      it('logs a warning when the stored type differs from the manifest type', async () => {
        await storedPackagePoliciesToAgentPermissions(
          packageInfoCache,
          'test',
          buildPolicy({ type: 'metrics', dataset: 'some-logs' })
        );
        expect(mockLogger.warn).toHaveBeenCalledWith(
          expect.stringContaining(
            'has data_stream.type "metrics", but its agent output permissions are built for "logs"'
          )
        );
      });

      it('does not log a warning when the stored type matches', async () => {
        await storedPackagePoliciesToAgentPermissions(
          packageInfoCache,
          'test',
          buildPolicy({ type: 'logs', dataset: 'some-logs' })
        );
        expect(mockLogger.warn).not.toHaveBeenCalled();
      });
    });

    it.each(['*', 'foo*', 'fo?', '.hidden', '/regex/'])(
      'skips a stream whose stored dataset is %s',
      async (dataset) => {
        const permissions = (await storedPackagePoliciesToAgentPermissions(
          packageInfoCache,
          'test',
          [
            {
              ...buildPolicy({ type: 'logs', dataset: 'some-logs' })[0],
              inputs: [
                {
                  type: 'test-logs',
                  enabled: true,
                  streams: [
                    {
                      id: 'test-logs',
                      enabled: true,
                      data_stream: { type: 'logs', dataset: 'some-logs' },
                      compiled_stream: { data_stream: { dataset } },
                    },
                  ],
                },
              ],
            } as PackagePolicy,
          ]
        )) as Record<string, { indices?: unknown[] }>;
        expect(permissions['package-policy-uuid-test-123'].indices).toEqual([]);
      }
    );

    it('keeps an agent variable dataset', async () => {
      const permissions = await storedPackagePoliciesToAgentPermissions(packageInfoCache, 'test', [
        {
          ...buildPolicy({ type: 'logs', dataset: 'some-logs' })[0],
          inputs: [
            {
              type: 'test-logs',
              enabled: true,
              streams: [
                {
                  id: 'test-logs',
                  enabled: true,
                  data_stream: { type: 'logs', dataset: 'some-logs' },
                  compiled_stream: { data_stream: { dataset: '${env.DATASET}' } },
                },
              ],
            },
          ],
        } as PackagePolicy,
      ]);
      expect(permissions).toMatchObject({
        'package-policy-uuid-test-123': {
          indices: [{ names: ['logs-${env.DATASET}-test'] }],
        },
      });
    });

    it('keeps a non-string compiled dataset', async () => {
      const permissions = await storedPackagePoliciesToAgentPermissions(packageInfoCache, 'test', [
        {
          ...buildPolicy({ type: 'logs', dataset: 'some-logs' })[0],
          inputs: [
            {
              type: 'test-logs',
              enabled: true,
              streams: [
                {
                  id: 'test-logs',
                  enabled: true,
                  data_stream: { type: 'logs', dataset: 'some-logs' },
                  compiled_stream: { data_stream: { dataset: 2024 } },
                },
              ],
            },
          ],
        } as PackagePolicy,
      ]);
      expect(permissions).toMatchObject({
        'package-policy-uuid-test-123': {
          indices: [{ names: ['logs-2024-test'] }],
        },
      });
    });

    it('keeps a namespace with a leading dot', async () => {
      const permissions = await storedPackagePoliciesToAgentPermissions(packageInfoCache, 'test', [
        { ...buildPolicy({ type: 'logs', dataset: 'some-logs' })[0], namespace: '.prod' },
      ]);
      expect(permissions).toMatchObject({
        'package-policy-uuid-test-123': {
          indices: [{ names: ['logs-some-logs-.prod'] }],
        },
      });
    });

    it.each(['*', 'fo?'])('skips data streams that use a namespace of %s', async (namespace) => {
      const permissions = (await storedPackagePoliciesToAgentPermissions(
        packageInfoCache,
        'default',
        [
          {
            ...buildPolicy({ type: 'logs', dataset: 'some-logs' })[0],
            namespace,
          } as PackagePolicy,
        ]
      )) as Record<string, { indices?: unknown[] }>;
      expect(permissions['package-policy-uuid-test-123'].indices).toEqual([]);
    });

    describe('manifest index privileges', () => {
      beforeAll(() => {
        packageInfoCache.set('privileged_package-1.0.0', {
          ...packageInfoCache.get('test_package-0.0.0'),
          name: 'privileged_package',
          version: '1.0.0',
          data_streams: [
            {
              type: 'logs',
              dataset: 'privileged_package.logs',
              title: '',
              release: '',
              package: 'privileged_package',
              path: 'logs',
              ingest_pipeline: '',
              streams: [{ input: 'test-logs', title: '', template_path: '' }],
              elasticsearch: {
                privileges: { indices: ['read', 'all', 'write', 'read_cross_cluster'] },
              },
            },
          ],
        });
      });

      const buildPrivilegedPolicy = (): PackagePolicy[] => [
        {
          ...buildPolicy({ type: 'logs', dataset: 'privileged_package.logs' })[0],
          package: { name: 'privileged_package', version: '1.0.0', title: 'Privileged' },
        } as PackagePolicy,
      ];

      it('drops manifest privileges outside the allow list and keeps read_cross_cluster on stateful', async () => {
        jest.spyOn(appContextService, 'getCloud').mockReturnValue({
          isServerlessEnabled: false,
        } as any);
        const permissions = await storedPackagePoliciesToAgentPermissions(
          packageInfoCache,
          'test',
          buildPrivilegedPolicy()
        );
        expect(permissions).toMatchObject({
          'package-policy-uuid-test-123': {
            indices: [
              {
                names: ['logs-privileged_package.logs-test'],
                privileges: ['read', 'read_cross_cluster'],
              },
            ],
          },
        });
      });

      it('drops read_cross_cluster on serverless', async () => {
        jest.spyOn(appContextService, 'getCloud').mockReturnValue({
          isServerlessEnabled: true,
        } as any);
        const permissions = await storedPackagePoliciesToAgentPermissions(
          packageInfoCache,
          'test',
          buildPrivilegedPolicy()
        );
        expect(permissions).toMatchObject({
          'package-policy-uuid-test-123': {
            indices: [
              {
                names: ['logs-privileged_package.logs-test'],
                privileges: ['read'],
              },
            ],
          },
        });
      });
    });

    it('keeps dynamic_namespace data streams when the namespace is not concrete', async () => {
      const permissions = await storedPackagePoliciesToAgentPermissions(
        packageInfoCache,
        'default',
        [{ ...buildInputPackagePolicy('logs')[0], namespace: '*' } as PackagePolicy]
      );
      expect(permissions).toMatchObject({
        'package-policy-uuid-test-123': {
          indices: [{ names: ['metrics-*-*'], privileges: ['auto_configure', 'create_doc'] }],
        },
      });
    });
  });

  describe('agentless permissions', () => {
    let mockLogger: ReturnType<typeof loggingSystemMock.createLogger>;

    beforeEach(() => {
      mockLogger = loggingSystemMock.createLogger();
      jest.spyOn(appContextService, 'getLogger').mockReturnValue(mockLogger);
    });

    const buildAgentlessPackagePolicy = (
      pkgName: string,
      supportsAgentless: boolean,
      input: { type?: string; policyTemplate?: string } = {}
    ): PackagePolicy =>
      ({
        id: `package-policy-${pkgName}`,
        name: 'agentless-test-policy',
        namespace: 'test',
        enabled: true,
        supports_agentless: supportsAgentless,
        package: { name: pkgName, version: '1.0.0', title: pkgName },
        inputs: [
          {
            type: input.type ?? 'httpjson',
            policy_template: input.policyTemplate,
            enabled: true,
            streams: [
              {
                id: 'stream-0',
                enabled: true,
                data_stream: { type: 'logs', dataset: `${pkgName}.logs` },
              },
            ],
          },
        ],
        created_at: '',
        updated_at: '',
        created_by: '',
        updated_by: '',
        revision: 1,
        policy_id: '',
        policy_ids: [''],
      } as PackagePolicy);

    const hasAgentlessGrant = (descriptor: SecurityRoleDescriptor | undefined) =>
      (descriptor?.indices ?? []).some((index) => [index.names].flat().includes('agentless-*'));

    const expectNormalGrant = (descriptor: SecurityRoleDescriptor | undefined, pkgName: string) =>
      // The normal data stream grant must survive so the integration keeps ingesting; a dropped
      // descriptor would also report no agentless grant and hide a regression.
      expect(descriptor?.indices).toEqual(
        expect.arrayContaining([expect.objectContaining({ names: [`logs-${pkgName}.logs-test`] })])
      );

    it('does NOT grant agentless-* permissions when the package is not agentless-eligible, even with the flag set', async () => {
      const permissions = await storedPackagePoliciesToAgentPermissions(packageInfoCache, 'test', [
        buildAgentlessPackagePolicy('non_agentless_pkg', true),
      ]);

      const descriptor = permissions?.['package-policy-non_agentless_pkg'];
      expect(hasAgentlessGrant(descriptor)).toBe(false);
      expectNormalGrant(descriptor, 'non_agentless_pkg');
    });

    it('grants agentless-* permissions when the package is agentless-eligible and the flag is set', async () => {
      const permissions = await storedPackagePoliciesToAgentPermissions(packageInfoCache, 'test', [
        buildAgentlessPackagePolicy('agentless_pkg', true, { policyTemplate: 'agentless' }),
      ]);

      expect(hasAgentlessGrant(permissions?.['package-policy-agentless_pkg'])).toBe(true);
    });

    it('does NOT grant agentless-* permissions for an eligible package when the flag is not set', async () => {
      const permissions = await storedPackagePoliciesToAgentPermissions(packageInfoCache, 'test', [
        buildAgentlessPackagePolicy('agentless_pkg', false, { policyTemplate: 'agentless' }),
      ]);

      const descriptor = permissions?.['package-policy-agentless_pkg'];
      expect(hasAgentlessGrant(descriptor)).toBe(false);
      expectNormalGrant(descriptor, 'agentless_pkg');
    });

    // A policy with an allowed input and an input type that agentless mode disallows: every ENABLED
    // input must be allowed, and disabled inputs must be ignored.
    const buildBlockedInputPackagePolicy = (blockedInputEnabled: boolean): PackagePolicy =>
      ({
        id: 'package-policy-agentless_pkg',
        name: 'agentless-test-policy',
        namespace: 'test',
        enabled: true,
        supports_agentless: true,
        package: { name: 'agentless_pkg', version: '1.0.0', title: 'agentless_pkg' },
        inputs: [
          {
            type: 'httpjson',
            policy_template: 'agentless',
            enabled: true,
            streams: [
              {
                id: 'stream-httpjson',
                enabled: true,
                data_stream: { type: 'logs', dataset: 'agentless_pkg.logs' },
              },
            ],
          },
          {
            type: 'tcp',
            policy_template: 'agentless',
            enabled: blockedInputEnabled,
            streams: [
              {
                id: 'stream-tcp',
                enabled: blockedInputEnabled,
                data_stream: { type: 'logs', dataset: 'agentless_pkg.logs' },
              },
            ],
          },
        ],
        created_at: '',
        updated_at: '',
        created_by: '',
        updated_by: '',
        revision: 1,
        policy_id: '',
        policy_ids: [''],
      } as PackagePolicy);

    it('does NOT grant agentless-* permissions when any enabled input is not allowed in agentless mode', async () => {
      const permissions = await storedPackagePoliciesToAgentPermissions(packageInfoCache, 'test', [
        buildBlockedInputPackagePolicy(true),
      ]);

      const descriptor = permissions?.['package-policy-agentless_pkg'];
      expect(hasAgentlessGrant(descriptor)).toBe(false);
      // The normal data-stream grant must still be present, so withholding the agentless grant
      // does not also drop the whole descriptor and block ingestion.
      expectNormalGrant(descriptor, 'agentless_pkg');
    });

    it('grants agentless-* permissions when the only disallowed input is disabled', async () => {
      const permissions = await storedPackagePoliciesToAgentPermissions(packageInfoCache, 'test', [
        buildBlockedInputPackagePolicy(false),
      ]);

      expect(hasAgentlessGrant(permissions?.['package-policy-agentless_pkg'])).toBe(true);
    });

    describe('warning when agentless permissions are withheld', () => {
      it('logs the package reason when the package is not agentless-eligible', () => {
        storedPackagePoliciesToAgentPermissions(packageInfoCache, 'test', [
          buildAgentlessPackagePolicy('non_agentless_pkg', true),
        ]);

        expect(mockLogger.warn).toHaveBeenCalledWith(
          expect.stringContaining(
            'Package policy "package-policy-non_agentless_pkg" has agentless enabled but is not eligible (package "non_agentless_pkg" does not support agentless deployment mode)'
          )
        );
      });

      it('logs the disallowed input types when an enabled input is not agentless-eligible', () => {
        storedPackagePoliciesToAgentPermissions(packageInfoCache, 'test', [
          buildBlockedInputPackagePolicy(true),
        ]);

        expect(mockLogger.warn).toHaveBeenCalledWith(
          expect.stringContaining('input(s) not allowed in agentless deployment mode: tcp')
        );
      });

      it('does not log when the policy is a valid agentless deployment', () => {
        storedPackagePoliciesToAgentPermissions(packageInfoCache, 'test', [
          buildBlockedInputPackagePolicy(false),
        ]);

        expect(mockLogger.warn).not.toHaveBeenCalled();
      });

      it('does not log when agentless is not enabled on the policy', () => {
        storedPackagePoliciesToAgentPermissions(packageInfoCache, 'test', [
          buildAgentlessPackagePolicy('non_agentless_pkg', false),
        ]);

        expect(mockLogger.warn).not.toHaveBeenCalled();
      });
    });
  });

  describe('role descriptor names', () => {
    const buildPackagePolicy = (id: string, dataset = 'some-logs'): PackagePolicy => ({
      id,
      name: 'test-policy',
      namespace: 'test',
      enabled: true,
      package: { name: 'test_package', version: '0.0.0', title: 'Test Package' },
      inputs: [
        {
          type: 'test-logs',
          enabled: true,
          streams: [
            {
              id: 'test-logs',
              enabled: true,
              data_stream: { type: 'logs', dataset },
            },
          ],
        },
      ],
      created_at: '',
      updated_at: '',
      created_by: '',
      updated_by: '',
      revision: 1,
      policy_id: '',
      policy_ids: [''],
    });

    it('keeps the package policy ID as the name when ES accepts it', () => {
      const id = 'aws ec2 eu-west-3-synthetics-default-d9b5d343-0c46-4edf-9960-fef47b72a449';

      const permissions = storedPackagePoliciesToAgentPermissions(packageInfoCache, 'test', [
        buildPackagePolicy(id),
      ]);

      expect(Object.keys(permissions!)).toEqual([id]);
    });

    it('replaces a package policy ID that ES rejects with a valid, deterministic name', () => {
      const id = 'モニター-synthetics-default-d9b5d343-0c46-4edf-9960-fef47b72a449';

      const first = storedPackagePoliciesToAgentPermissions(packageInfoCache, 'test', [
        buildPackagePolicy(id),
      ]);
      const second = storedPackagePoliciesToAgentPermissions(packageInfoCache, 'test', [
        buildPackagePolicy(id),
      ]);

      const names = Object.keys(first!);
      expect(names).toHaveLength(1);
      expect(names[0]).not.toBe(id);
      expect(names[0]).toMatch(/^[\x21-\x7e](?:[\x20-\x7e]*[\x21-\x7e])?$/);
      expect(Object.keys(second!)).toEqual(names);
      expect(first![names[0]]).toMatchObject({
        indices: [{ names: ['logs-some-logs-test'] }],
      });
    });

    it('keeps the permissions of both policies when a valid ID equals the name generated for a rejected ID', () => {
      const rejectedId = 'monitor-é-loc';
      const [generatedName] = getRoleDescriptorNames([rejectedId]);

      const permissions = storedPackagePoliciesToAgentPermissions(packageInfoCache, 'test', [
        buildPackagePolicy(rejectedId, 'rejected-id-logs'),
        buildPackagePolicy(generatedName, 'valid-id-logs'),
      ]);

      expect(Object.keys(permissions!)).toHaveLength(2);
      expect(permissions![generatedName]).toMatchObject({
        indices: [{ names: ['logs-valid-id-logs-test'] }],
      });
      const [otherName] = Object.keys(permissions!).filter((name) => name !== generatedName);
      expect(permissions![otherName]).toMatchObject({
        indices: [{ names: ['logs-rejected-id-logs-test'] }],
      });
    });

    it('keeps the permissions of every package policy when only some IDs are rejected', () => {
      const validId = 'package-policy-uuid-test-123';
      const invalidIds = ['monitor-é-loc', 'monitor-ü-loc'];

      const permissions = storedPackagePoliciesToAgentPermissions(packageInfoCache, 'test', [
        buildPackagePolicy(validId),
        ...invalidIds.map((id) => buildPackagePolicy(id)),
      ]);

      const names = Object.keys(permissions!);
      expect(names).toHaveLength(3);
      expect(names).toContain(validId);
      expect(names).not.toContain(invalidIds[0]);
      expect(names).not.toContain(invalidIds[1]);
    });
  });
});

describe('getDataStreamPrivileges()', () => {
  it('returns defaults for a datastream with no privileges', () => {
    const dataStream = { type: 'logs', dataset: 'test' } as RegistryDataStream;
    const privileges = getDataStreamPrivileges(dataStream);

    expect(privileges).toMatchObject({
      names: ['logs-test-*'],
      privileges: ['auto_configure', 'create_doc'],
    });
  });

  it('adds the namespace to the index name', () => {
    const dataStream = { type: 'logs', dataset: 'test' } as RegistryDataStream;
    const privileges = getDataStreamPrivileges(dataStream, 'namespace');

    expect(privileges).toMatchObject({
      names: ['logs-test-namespace'],
      privileges: ['auto_configure', 'create_doc'],
    });
  });

  it('appends a wildcard if dataset is prefix', () => {
    const dataStream = {
      type: 'logs',
      dataset: 'test',
      dataset_is_prefix: true,
    } as RegistryDataStream;
    const privileges = getDataStreamPrivileges(dataStream, 'namespace');

    expect(privileges).toMatchObject({
      names: ['logs-test.*-namespace'],
      privileges: ['auto_configure', 'create_doc'],
    });
  });

  it('prepends a dot if datastream is hidden', () => {
    const dataStream = {
      type: 'logs',
      dataset: 'test',
      hidden: true,
    } as DataStreamMeta;
    const privileges = getDataStreamPrivileges(dataStream, 'namespace');

    expect(privileges).toMatchObject({
      names: ['.logs-test-namespace'],
      privileges: ['auto_configure', 'create_doc'],
    });
  });

  it('uses custom privileges if they are present in the datastream', () => {
    const dataStream = {
      type: 'logs',
      dataset: 'test',
      elasticsearch: {
        privileges: { indices: ['read', 'monitor'] },
      },
    } as DataStreamMeta;
    const privileges = getDataStreamPrivileges(dataStream, 'namespace');

    expect(privileges).toMatchObject({
      names: ['logs-test-namespace'],
      privileges: ['read', 'monitor'],
    });
  });

  it('sets a wildcard namespace when dynamic_namespace: true', () => {
    const dataStream = {
      type: 'logs',
      dataset: 'test',
      elasticsearch: {
        dynamic_namespace: true,
      },
    } as DataStreamMeta;
    const privileges = getDataStreamPrivileges(dataStream, 'namespace');

    expect(privileges).toMatchObject({
      names: ['logs-test-*'],
      privileges: ['auto_configure', 'create_doc'],
    });
  });

  it('sets a wildcard dataset when dynamic_dataset: true', () => {
    const dataStream = {
      type: 'logs',
      dataset: 'test',
      elasticsearch: {
        dynamic_dataset: true,
      },
    } as DataStreamMeta;
    const privileges = getDataStreamPrivileges(dataStream, 'namespace');

    expect(privileges).toMatchObject({
      names: ['logs-*-namespace'],
      privileges: ['auto_configure', 'create_doc'],
    });
  });

  it('sets a wildcard namespace and dataset when dynamic_namespace: true and dynamic_dataset: true', () => {
    const dataStream = {
      type: 'logs',
      dataset: 'test',
      elasticsearch: {
        dynamic_dataset: true,
        dynamic_namespace: true,
      },
    } as DataStreamMeta;
    const privileges = getDataStreamPrivileges(dataStream, 'namespace');

    expect(privileges).toMatchObject({
      names: ['logs-*-*'],
      privileges: ['auto_configure', 'create_doc'],
    });
  });
});
