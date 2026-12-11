/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  AWS_ONBOARDING_PACKAGE_NAMES,
  LEGACY_AWS_ONBOARDING_PACKAGE_NAMES,
} from '../../../common/constants';
import type { AwsServiceMatrixEntry, DeploymentMethod, SignalType } from './aws_service_matrix';
import {
  AWS_SERVICES_STATIC,
  applyDeploymentMethodView,
  buildAwsServiceMatrix,
  getDefaultEnabledDataStreams,
  makeDsView,
} from './aws_service_matrix';

const VALID_SIGNAL_TYPES: SignalType[] = ['logs', 'metrics'];
const VALID_DEPLOYMENT_METHODS: DeploymentMethod[] = ['managed_integration', 'ecf', 'agent_based'];

// Build a mock packages record.
// For the aws package: provide data streams for all aws entries so that signalType and
// defaultEnabled are derived from the manifest rather than static fallbacks (which are now removed).
// Each entry gets a data stream with type 'logs' and one aws-s3 stream so signalType = 'logs'.
// All aws policy templates are marked agentless-enabled to exercise managed_integration derivation.
const MOCK_PACKAGES: Record<string, any> = {
  aws: {
    policy_templates: AWS_SERVICES_STATIC.filter((e) => e.packageName === 'aws').map((e) => ({
      name: e.id,
      data_streams: [e.id],
      deployment_modes: { agentless: { enabled: true } },
    })),
    data_streams: AWS_SERVICES_STATIC.filter((e) => e.packageName === 'aws').map((e) => ({
      path: e.id,
      type: e.id.includes('_metrics') || e.id === 'billing' ? 'metrics' : 'logs',
      streams: [{ input: 'aws-s3', vars: [], enabled: true }],
    })),
  },
  aws_bedrock: {
    policy_templates: [],
    data_streams: [
      { path: 'guardrails', type: 'metrics', streams: [] },
      { path: 'invocation', type: 'logs', streams: [] },
      { path: 'runtime', type: 'metrics', streams: [] },
    ],
  },
  aws_bedrock_agentcore: {
    policy_templates: [],
    data_streams: [{ path: 'bedrock_agentcore', type: 'logs', streams: [] }],
  },
  awsfargate: {
    policy_templates: [],
    data_streams: [{ path: 'task_stats', type: 'metrics', streams: [] }],
  },
  aws_mq: {
    policy_templates: [],
    data_streams: [{ path: 'mq', type: 'metrics', streams: [] }],
  },
  aws_logs: {
    policy_templates: [],
    data_streams: [{ path: 'aws_logs', type: 'logs', streams: [] }],
  },
};

const BUILT_MATRIX = buildAwsServiceMatrix(MOCK_PACKAGES, AWS_SERVICES_STATIC);

describe('AWS service matrix', () => {
  it('should cover the packages Fleet marks as part of the AWS onboarding flow', () => {
    expect([...new Set(AWS_SERVICES_STATIC.map((s) => s.packageName))].sort()).toEqual(
      AWS_ONBOARDING_PACKAGE_NAMES.filter(
        (name) => !LEGACY_AWS_ONBOARDING_PACKAGE_NAMES.includes(name)
      ).sort()
    );
  });

  it('should have at least 40 entries', () => {
    expect(BUILT_MATRIX.length).toBeGreaterThanOrEqual(40);
  });

  it('should have no duplicate ids', () => {
    const ids = BUILT_MATRIX.map((s) => s.id);
    const unique = new Set(ids);
    expect(unique.size).toBe(ids.length);
  });

  describe.each(BUILT_MATRIX.map((entry) => [entry.id, entry] as [string, AwsServiceMatrixEntry]))(
    'service "%s"',
    (_id, entry) => {
      it('has a non-empty id', () => {
        expect(entry.id).toBeTruthy();
      });

      it('has a non-empty name', () => {
        expect(entry.name).toBeTruthy();
      });

      it('has a valid signalTypes array', () => {
        expect(Array.isArray(entry.signalTypes)).toBe(true);
        for (const st of entry.signalTypes) {
          expect(VALID_SIGNAL_TYPES).toContain(st);
        }
      });

      it('has a deploymentMethods array', () => {
        expect(Array.isArray(entry.deploymentMethods)).toBe(true);
      });

      it('has only valid deployment method values', () => {
        entry.deploymentMethods.forEach(({ method }) => {
          expect(VALID_DEPLOYMENT_METHODS).toContain(method);
        });
      });

      it('has at most one preferred deployment method', () => {
        const preferred = entry.deploymentMethods.filter((dm) => dm.preferred === true);
        expect(preferred.length).toBeLessThanOrEqual(1);
      });

      it('has exactly one preferred deployment method when methods are present', () => {
        if (entry.deploymentMethods.length > 0) {
          const preferred = entry.deploymentMethods.filter((dm) => dm.preferred === true);
          expect(preferred).toHaveLength(1);
        }
      });

      it('has a non-empty packageName', () => {
        expect(entry.packageName).toBeTruthy();
      });

      it('has a boolean defaultEnabled', () => {
        expect(typeof entry.defaultEnabled).toBe('boolean');
      });

      it('has defaultEnabledInputs as an array of strings', () => {
        expect(Array.isArray(entry.defaultEnabledInputs)).toBe(true);
        for (const input of entry.defaultEnabledInputs) {
          expect(typeof input).toBe('string');
        }
      });

      it('has a boolean showInUI', () => {
        expect(typeof entry.showInUI).toBe('boolean');
      });
    }
  );

  describe('identityFederationSupported derivation', () => {
    const IF_MOCK_PKG_CONTENT = {
      policy_templates: [
        {
          name: 'guardduty',
          data_streams: ['guardduty'],
          inputs: [{ type: 'aws-s3', title: 'GuardDuty S3' }],
        },
        {
          name: 'config',
          data_streams: ['config'],
          inputs: [
            {
              type: 'aws-s3',
              title: 'Config S3',
              hide_in_var_group_options: { credential_type: ['identity_federation'] },
            },
            {
              type: 'aws-cloudwatch',
              title: 'Config CW',
              hide_in_var_group_options: { credential_type: ['identity_federation'] },
            },
          ],
        },
        {
          name: 'elb',
          data_streams: ['elb_logs'],
          inputs: [
            { type: 'aws-s3', title: 'ELB S3' },
            {
              type: 'aws-cloudwatch',
              title: 'ELB CW',
              hide_in_var_group_options: { credential_type: ['identity_federation'] },
            },
          ],
        },
      ],
      data_streams: [
        { path: 'guardduty', type: 'logs', streams: [{ input: 'aws-s3', vars: [] }] },
        {
          path: 'config',
          type: 'logs',
          streams: [
            { input: 'aws-s3', vars: [] },
            { input: 'aws-cloudwatch', vars: [] },
          ],
        },
        {
          path: 'elb_logs',
          type: 'logs',
          streams: [
            { input: 'aws-s3', vars: [] },
            { input: 'aws-cloudwatch', vars: [] },
          ],
        },
      ],
    };

    const IF_PACKAGES = { aws: IF_MOCK_PKG_CONTENT } as any;

    const IF_STATIC = AWS_SERVICES_STATIC.filter((e) =>
      ['guardduty', 'config', 'elb'].includes(e.id)
    );
    const IF_MATRIX = buildAwsServiceMatrix(IF_PACKAGES, IF_STATIC);

    it('is true when no input hides identity_federation', () => {
      const guardduty = IF_MATRIX.find((e) => e.id === 'guardduty');
      expect(guardduty?.identityFederationSupported).toBe(true);
    });

    it('is false when all inputs hide identity_federation', () => {
      const config = IF_MATRIX.find((e) => e.id === 'config');
      expect(config?.identityFederationSupported).toBe(false);
    });

    it('is true when at least one input does not hide identity_federation', () => {
      // elb has aws-s3 (no hide) and aws-cloudwatch (hides IF).
      // Supported because one valid IF input path exists.
      const elbLogs = IF_MATRIX.find((e) => e.id === 'elb');
      expect(elbLogs?.identityFederationSupported).toBe(true);
    });

    it('is undefined when data stream has no matching streams in manifest', () => {
      const noDataStreamPackage = {
        policy_templates: [{ name: 'guardduty', inputs: [] }],
        data_streams: [],
      } as any;
      const result = buildAwsServiceMatrix(
        { aws: noDataStreamPackage },
        IF_STATIC.filter((e) => e.id === 'guardduty')
      );
      expect(result[0].identityFederationSupported).toBeUndefined();
    });
  });

  // All entries with managed_integration as preferred method must have a non-empty deploymentMethods array.
  const preferredManagedIntegrationEntries = BUILT_MATRIX.filter((entry) =>
    entry.deploymentMethods.some(
      ({ method, preferred }) => method === 'managed_integration' && preferred
    )
  );

  describe.each(
    preferredManagedIntegrationEntries.map(
      (entry) => [entry.id, entry] as [string, AwsServiceMatrixEntry]
    )
  )('managed_integration service "%s"', (_id, entry) => {
    it('has managed_integration as a deployment method', () => {
      expect(entry.deploymentMethods.some((dm) => dm.method === 'managed_integration')).toBe(true);
    });
  });

  describe('ECF OTel twins', () => {
    // waf_otel is a retained static twin that aliases the 'waf' ECS policy template. Its PT is
    // agentless-enabled in this mock (matching a realistic EPR layout), but ecfOnly: true must
    // suppress that flag so the entry stays ECF-only and the trigger-var restriction fires correctly.
    // Using a real AWS_SERVICES_STATIC entry ensures that removing or misconfiguring waf_otel
    // (e.g. losing ecfOnly or policyTemplate) breaks this test.
    const WAF_PKG = {
      policy_templates: [
        {
          name: 'waf',
          data_streams: ['waf'],
          deployment_modes: { agentless: { enabled: true } },
          inputs: [{ type: 'aws-s3', title: 'WAF S3' }],
        },
      ],
      data_streams: [
        {
          path: 'waf',
          type: 'logs',
          streams: [
            {
              input: 'aws-s3',
              vars: [{ name: 'bucket_arn', required: true, type: 'text', show_user: true }],
            },
          ],
        },
      ],
    };

    const WAF_OTEL_STATIC = AWS_SERVICES_STATIC.filter((e) => e.id === 'waf_otel');
    const WAF_OTEL_MATRIX = buildAwsServiceMatrix({ aws: WAF_PKG as any }, WAF_OTEL_STATIC as any);
    const wafOtel = WAF_OTEL_MATRIX[0];

    it('resolves vars from the aliased waf PT despite having no *_otel PT in the manifest', () => {
      expect(wafOtel).toBeDefined();
      expect(wafOtel.varDefsByInput?.['aws-s3']).toBeDefined();
    });

    it('keeps deploymentMethods as ECF-only even though the aliased PT is agentless-enabled', () => {
      expect(wafOtel.deploymentMethods).toEqual([{ method: 'ecf', preferred: true }]);
    });

    it('collapses dataStreams to the single ecfDataStream (waf)', () => {
      expect(wafOtel.dataStreams).toEqual(['waf']);
    });

    it('restricts requiredConfig to ECF trigger vars only (bucket_arn)', () => {
      expect(wafOtel.requiredConfig).toEqual(['bucket_arn']);
    });

    it('sets identityFederationSupported based on the aliased PT inputs', () => {
      // waf's aws-s3 input has no hide_in_var_group_options → supported.
      expect(wafOtel.identityFederationSupported).toBe(true);
    });
  });

  describe('composable integration entries (aws_otel)', () => {
    const streamVars = (names: string[]) =>
      names.map((name) => ({ name, type: 'text', required: false, show_user: false }));
    const COMPOSABLE_PKG = {
      policy_templates: [
        {
          name: 'aws',
          title: 'AWS metrics',
          data_streams: ['ec2', 'sqs'],
          deployment_modes: { agentless: { enabled: true } },
          // Input vars are not resolved from the input package: the stream vars are the settings.
          inputs: [{ type: 'otelcol', title: 'AWS CloudWatch', vars: [] }],
        },
      ],
      data_streams: [
        {
          path: 'ec2',
          type: 'metrics',
          dataset: 'aws.ec2',
          streams: [{ input: 'otelcol', vars: streamVars(['period', 'autodiscover_limit']) }],
        },
        {
          path: 'sqs',
          type: 'metrics',
          dataset: 'aws.sqs',
          streams: [{ input: 'otelcol', vars: streamVars(['period']) }],
        },
      ],
    };

    const OTEL_STATIC = AWS_SERVICES_STATIC.filter((e) => ['ec2_otel', 'sqs_otel'].includes(e.id));
    const [ec2Otel, sqsOtel] = buildAwsServiceMatrix(
      { aws_otel: COMPOSABLE_PKG as any },
      OTEL_STATIC
    );

    it('restricts each service to its own data stream of the aws policy template', () => {
      expect(ec2Otel.dataStreams).toEqual(['ec2']);
      expect(sqsOtel.dataStreams).toEqual(['sqs']);
    });

    it('sets inputs to the stream input type (otelcol)', () => {
      expect(ec2Otel.inputs).toEqual(['otelcol']);
    });

    it('derives the var definitions from the data stream streams', () => {
      expect(Object.keys(ec2Otel.varDefsByDataStream?.ec2.varDefsByInput.otelcol ?? {})).toEqual([
        'period',
        'autodiscover_limit',
      ]);
      expect(Object.keys(sqsOtel.varDefsByDataStream?.sqs.varDefsByInput.otelcol ?? {})).toEqual([
        'period',
      ]);
    });

    it('keeps the dataset pinned by the data stream', () => {
      expect(ec2Otel.varDefsByDataStream?.ec2.dataset).toBe('aws.ec2');
    });

    it('derives signalTypes from the data stream type', () => {
      expect(ec2Otel.signalTypes).toEqual(['metrics']);
    });

    it('is a managed integration deployable agentless', () => {
      expect(ec2Otel.deploymentMethods.map((m) => m.method)).toContain('managed_integration');
    });
  });

  describe('input package entries', () => {
    const INPUT_STATIC = [{ id: 'input_pkg_service', packageName: 'input_pkg' }];
    const INPUT_PKG = {
      policy_templates: [
        {
          name: 'input_pkg_service',
          input: 'otelcol',
          type: 'metrics',
          title: 'Input package service',
          vars: [
            { name: 'period', type: 'text', required: false, show_user: true },
            {
              name: 'autodiscover_limit',
              type: 'integer',
              required: false,
              show_user: false,
              default: 100,
            },
          ],
          deployment_modes: { agentless: { enabled: true } },
        },
      ],
      data_streams: [],
    };

    const [inputPkgEntry] = buildAwsServiceMatrix({ input_pkg: INPUT_PKG as any }, INPUT_STATIC);

    it('uses a synthetic data stream keyed to the entry id', () => {
      expect(inputPkgEntry.dataStreams).toEqual(['input_pkg_service']);
    });

    it('sets inputs to the PT input type (otelcol)', () => {
      expect(inputPkgEntry.inputs).toEqual(['otelcol']);
    });

    it('stores the PT title in inputTitles for the otelcol input', () => {
      expect(inputPkgEntry.inputTitles?.otelcol).toBe('Input package service');
    });

    it('sets identityFederationSupported to false without a cloud-provider var_group option', () => {
      expect(inputPkgEntry.identityFederationSupported).toBe(false);
    });

    describe('with an Identity Federation var_group option', () => {
      const IDF_VAR_GROUPS = [
        {
          name: 'credential_type',
          title: 'Setup Access',
          selector_title: 'Preferred method',
          required: true,
          options: [
            {
              name: 'identity_federation',
              title: 'Identity Federation',
              vars: ['role_arn', 'supports_identity_federation'],
              hide_in_deployment_modes: ['default'],
              provider: 'aws',
              iac_template_url:
                'https://console.aws.amazon.com/cloudformation/home#/stacks/quickcreate',
            },
            { name: 'direct_access_key', title: 'Direct Access Keys', vars: ['access_key_id'] },
          ],
        },
      ];

      it('derives true from package-level var_groups', () => {
        const [entry] = buildAwsServiceMatrix(
          { input_pkg: { ...INPUT_PKG, var_groups: IDF_VAR_GROUPS } as any },
          INPUT_STATIC
        );
        expect(entry.identityFederationSupported).toBe(true);
      });

      it('derives true from policy-template-level var_groups', () => {
        const pkg = {
          ...INPUT_PKG,
          policy_templates: [{ ...INPUT_PKG.policy_templates[0], var_groups: IDF_VAR_GROUPS }],
        };
        const [entry] = buildAwsServiceMatrix({ input_pkg: pkg as any }, INPUT_STATIC);
        expect(entry.identityFederationSupported).toBe(true);
      });

      it('stays false when no option carries a cloud provider', () => {
        const keysOnly = [
          {
            ...IDF_VAR_GROUPS[0],
            options: IDF_VAR_GROUPS[0].options.filter((o) => o.name !== 'identity_federation'),
          },
        ];
        const [entry] = buildAwsServiceMatrix(
          { input_pkg: { ...INPUT_PKG, var_groups: keysOnly } as any },
          INPUT_STATIC
        );
        expect(entry.identityFederationSupported).toBe(false);
      });
    });

    it('injects data_stream.dataset with default = PT name into varDefsByDataStream', () => {
      const dsInfo = inputPkgEntry.varDefsByDataStream?.input_pkg_service;
      expect(dsInfo?.varDefsByInput?.otelcol?.['data_stream.dataset']?.default).toBe(
        'input_pkg_service'
      );
    });

    it('injects data_stream.type with default = PT signal type into varDefsByDataStream', () => {
      const dsInfo = inputPkgEntry.varDefsByDataStream?.input_pkg_service;
      expect(dsInfo?.varDefsByInput?.otelcol?.['data_stream.type']?.default).toBe('metrics');
    });

    it('derives signalTypes from the PT type field', () => {
      expect(inputPkgEntry.signalTypes).toContain('metrics');
    });

    it('uses a synthetic DS even when the package has data_streams (input package detection fix)', () => {
      // Regression test: a PT with `input:` but no `data_streams` previously fell through to the
      // all-package-DS fallback when packageInfo.data_streams was non-empty, causing the regular DS
      // loop to run and the input-package branch to be skipped. This led to wrong stream keys like
      // amazon_security_lake.application_activity instead of the Fleet-synthesized
      // amazon_security_lake.amazon_security_lake.
      const pkg = {
        policy_templates: [
          {
            name: 'amazon_security_lake',
            input: 'aws-sw',
            type: 'logs',
            title: 'Amazon Security Lake',
          },
        ],
        data_streams: [
          {
            path: 'application_activity',
            type: 'logs',
            streams: [{ input: 'aws-sw', vars: [] }],
          },
        ],
      };
      const [result] = buildAwsServiceMatrix({ amazon_security_lake: pkg as any }, [
        {
          id: 'amazon_security_lake',
          packageName: 'amazon_security_lake',
        },
      ]);
      // Must use the synthetic dsId (entry.id), not the package data_stream path
      expect(result.dataStreams).toEqual(['amazon_security_lake']);
      expect(result.inputs).toEqual(['aws-sw']);
      expect(result.signalTypes).toContain('logs');
    });
  });

  describe('agent_based fallback deployment method', () => {
    it('applies to non-ECF entries when no package is available', () => {
      const [result] = buildAwsServiceMatrix({} as any, [
        {
          id: 'aws_securityhub',
          packageName: 'aws_securityhub',
        },
      ]);
      expect(result.deploymentMethods).toEqual([{ method: 'agent_based', preferred: true }]);
      expect(result.showInUI).toBe(true);
    });

    it('does not apply to ecfOnly entries when no package is available', () => {
      const [result] = buildAwsServiceMatrix({} as any, [
        {
          id: 'vpcflow_otel',
          packageName: 'aws',
          ecfOnly: true,
          deploymentMethods: [{ method: 'ecf', preferred: true }],
        },
      ]);
      expect(result.deploymentMethods).toEqual([{ method: 'ecf', preferred: true }]);
    });

    it('applies to non-ECF entries whose PT is not agentless-enabled', () => {
      const pkg = {
        policy_templates: [
          {
            name: 'fargate',
            // no deployment_modes.agentless → managedIntegrations = false → fallback fires
            inputs: [{ type: 'awsfargate/metrics', title: 'Fargate Metrics' }],
          },
        ],
        data_streams: [
          {
            path: 'task_stats',
            type: 'metrics',
            streams: [{ input: 'awsfargate/metrics', vars: [] }],
          },
        ],
      };
      const [result] = buildAwsServiceMatrix({ awsfargate: pkg as any }, [
        {
          id: 'awsfargate',
          packageName: 'awsfargate',
          policyTemplate: 'fargate',
        },
      ]);
      expect(result.deploymentMethods).toEqual([{ method: 'agent_based', preferred: true }]);
    });
  });

  describe('stream-level var_groups', () => {
    const LOG_GROUP_SOURCE = {
      name: 'log_group_source',
      title: 'Log group',
      required: true,
      options: [{ name: 'log_group_arn', title: 'Log Group ARN', vars: ['log_group_arn'] }],
    };
    const dsId = MOCK_PACKAGES.aws.data_streams[0].path as string;
    const packages = {
      ...MOCK_PACKAGES,
      aws: {
        ...MOCK_PACKAGES.aws,
        data_streams: MOCK_PACKAGES.aws.data_streams.map((ds: any) =>
          ds.path === dsId
            ? {
                ...ds,
                streams: [
                  {
                    input: 'aws-s3',
                    enabled: true,
                    vars: [{ name: 'log_group_arn', type: 'text' }],
                    var_groups: [LOG_GROUP_SOURCE],
                  },
                ],
              }
            : ds
        ),
      },
    };
    const entry = buildAwsServiceMatrix(packages, AWS_SERVICES_STATIC).find((e) => e.id === dsId)!;

    it('captures the groups per input on the data stream, the entry union and the DS view', () => {
      expect(entry.varDefsByDataStream?.[dsId]?.varGroupsByInput).toEqual({
        'aws-s3': [LOG_GROUP_SOURCE],
      });
      expect(entry.varGroupsByInput).toEqual({ 'aws-s3': [LOG_GROUP_SOURCE] });
      expect(makeDsView(entry, dsId).varGroupsByInput).toEqual({ 'aws-s3': [LOG_GROUP_SOURCE] });
    });

    it('drops the groups in the ECF view, which collects only the trigger ARN', () => {
      const ecfEntry = {
        ...entry,
        ecfSettings: {
          requiredConfig: ['log_group_arn'],
          dataStreams: [dsId],
          inputs: ['aws-s3'],
          defaultEnabledInputs: ['aws-s3'],
        },
      };
      const ecfView = applyDeploymentMethodView(ecfEntry, 'managed_integration');
      expect(ecfView.varGroupsByInput).toBeUndefined();
      expect(makeDsView(ecfView, dsId).varGroupsByInput).toBeUndefined();
      expect(applyDeploymentMethodView(ecfEntry, 'agent_based').varGroupsByInput).toEqual({
        'aws-s3': [LOG_GROUP_SOURCE],
      });
    });

    it('leaves varGroupsByInput undefined when no stream declares groups', () => {
      const plain = BUILT_MATRIX.find((e) => e.id === dsId)!;
      expect(plain.varGroupsByInput).toBeUndefined();
      expect(plain.varDefsByDataStream?.[dsId]?.varGroupsByInput).toBeUndefined();
    });
  });

  describe('PT data_streams fallback', () => {
    it('uses all package data_streams when PT omits the data_streams field', () => {
      const pkg = {
        policy_templates: [
          {
            name: 'aws_securityhub',
            inputs: [{ type: 'cel', title: 'Security Hub via API' }],
            deployment_modes: { agentless: { enabled: true } },
          },
        ],
        data_streams: [
          {
            path: 'finding',
            type: 'logs',
            streams: [
              { input: 'cel', vars: [{ name: 'proxy_url', type: 'text', required: false }] },
            ],
          },
        ],
      };
      const [result] = buildAwsServiceMatrix({ aws_securityhub: pkg as any }, [
        {
          id: 'aws_securityhub',
          packageName: 'aws_securityhub',
        },
      ]);
      expect(result.dataStreams).toEqual(['finding']);
      expect(result.signalTypes).toContain('logs');
      expect(result.inputs).toContain('cel');
      expect(result.varDefsByDataStream?.finding).toBeDefined();
      expect(result.varDefsByDataStream?.finding?.varDefsByInput?.cel?.proxy_url).toBeDefined();
    });

    it('flags a service whose stream declares proxy_url', () => {
      const pkg = {
        policy_templates: [
          {
            name: 'aws_securityhub',
            inputs: [{ type: 'cel', title: 'Security Hub via API' }],
            deployment_modes: { agentless: { enabled: true } },
          },
        ],
        data_streams: [
          {
            path: 'finding',
            type: 'logs',
            streams: [
              { input: 'cel', vars: [{ name: 'proxy_url', type: 'text', required: false }] },
            ],
          },
        ],
      };
      const [result] = buildAwsServiceMatrix({ aws_securityhub: pkg as any }, [
        { id: 'aws_securityhub', packageName: 'aws_securityhub' },
      ]);
      expect(result.declaresProxyUrl).toBe(true);
    });

    it('flags a service whose package declares proxy_url as a package var', () => {
      const pkg = {
        vars: [{ name: 'proxy_url', type: 'text' }],
        policy_templates: [
          {
            name: 'aws_logs',
            inputs: [{ type: 'aws-s3', title: 'Logs' }],
            deployment_modes: { agentless: { enabled: true } },
          },
        ],
        data_streams: [{ path: 'generic', type: 'logs', streams: [{ input: 'aws-s3', vars: [] }] }],
      };
      const [result] = buildAwsServiceMatrix({ aws_logs: pkg as any }, [
        { id: 'aws_logs', packageName: 'aws_logs' },
      ]);
      expect(result.declaresProxyUrl).toBe(true);
    });

    it('does not flag a service that declares no proxy_url', () => {
      const pkg = {
        vars: [{ name: 'default_region', type: 'text' }],
        policy_templates: [
          {
            name: 'aws_logs',
            inputs: [{ type: 'aws-s3', title: 'Logs' }],
            deployment_modes: { agentless: { enabled: true } },
          },
        ],
        data_streams: [{ path: 'generic', type: 'logs', streams: [{ input: 'aws-s3', vars: [] }] }],
      };
      const [result] = buildAwsServiceMatrix({ aws_logs: pkg as any }, [
        { id: 'aws_logs', packageName: 'aws_logs' },
      ]);
      expect(result.declaresProxyUrl).toBe(false);
    });

    it('uses all package data_streams when PT has an explicit empty data_streams array', () => {
      const pkg = {
        policy_templates: [
          {
            name: 'aws_bedrock',
            data_streams: [],
            inputs: [{ type: 'aws-cloudwatch', title: 'Bedrock via CloudWatch' }],
            deployment_modes: { agentless: { enabled: true } },
          },
        ],
        data_streams: [
          {
            path: 'model_invocation',
            type: 'logs',
            streams: [{ input: 'aws-cloudwatch', vars: [] }],
          },
        ],
      };
      const [result] = buildAwsServiceMatrix({ aws_bedrock: pkg as any }, [
        { id: 'aws_bedrock', packageName: 'aws_bedrock' },
      ]);
      expect(result.dataStreams).toEqual(['model_invocation']);
      expect(result.signalTypes).toContain('logs');
      expect(result.inputs).toContain('aws-cloudwatch');
    });

    it('uses only explicit PT data_streams when present — no regression for aws-style packages', () => {
      const pkg = {
        policy_templates: [
          {
            name: 'elb',
            data_streams: ['elb_logs'],
            deployment_modes: { agentless: { enabled: true } },
          },
        ],
        data_streams: [
          { path: 'elb_logs', type: 'logs', streams: [{ input: 'aws-s3', vars: [] }] },
          { path: 'other_logs', type: 'logs', streams: [{ input: 'aws-cloudwatch', vars: [] }] },
        ],
      };
      const [result] = buildAwsServiceMatrix({ aws: pkg as any }, [
        { id: 'elb', packageName: 'aws' },
      ]);
      expect(result.dataStreams).toEqual(['elb_logs']);
      expect(result.dataStreams).not.toContain('other_logs');
    });

    it('populates full metadata (inputs, varDefs, signalTypes) for standalone no-PT packages', () => {
      const pkg = {
        policy_templates: [],
        data_streams: [
          {
            path: 'log',
            type: 'logs',
            streams: [
              {
                input: 'http_endpoint',
                vars: [{ name: 'listen_port', type: 'integer', required: true }],
              },
            ],
          },
        ],
      };
      const [result] = buildAwsServiceMatrix({ amazon_security_lake: pkg as any }, [
        {
          id: 'amazon_security_lake',
          packageName: 'amazon_security_lake',
          deploymentMethods: [{ method: 'agent_based', preferred: true }],
        },
      ]);
      expect(result.dataStreams).toEqual(['log']);
      expect(result.signalTypes).toContain('logs');
      expect(result.inputs).toContain('http_endpoint');
      expect(result.varDefsByDataStream?.log).toBeDefined();
      expect(
        result.varDefsByDataStream?.log?.varDefsByInput?.http_endpoint?.listen_port
      ).toBeDefined();
      expect(result.isManifestLoaded).toBe(true);
    });

    it('leaves varDefsByInput undefined when streams declare an input but no vars', () => {
      // Streams with an input key but vars:[] must not create an empty varDefsByInput bucket —
      // that would cause requiresCredentials=true for a credential-free service.
      const pkg = {
        policy_templates: [],
        data_streams: [
          {
            path: 'log',
            type: 'logs',
            streams: [{ input: 'http_endpoint', vars: [] }],
          },
        ],
      };
      const [result] = buildAwsServiceMatrix({ amazon_security_lake: pkg as any }, [
        {
          id: 'amazon_security_lake',
          packageName: 'amazon_security_lake',
          deploymentMethods: [{ method: 'agent_based', preferred: true }],
        },
      ]);
      expect(result.varDefsByInput).toBeUndefined();
      expect(result.inputs).toContain('http_endpoint');
    });

    it('excludes data streams claimed by other PTs when the target PT has no data_streams list', () => {
      // Regression: for multi-PT packages like amazon_security_lake, the all-package-DS fallback
      // was including data streams owned by other policy templates, producing cross-PT stream keys
      // that Fleet rejected as "stream not found".
      const pkg = {
        policy_templates: [
          {
            name: 'amazon_security_lake',
            // no data_streams list — triggers fallback
            inputs: [{ type: 'aws-s3', title: 'S3' }],
          },
          {
            name: 'amazon_security_lake_application',
            data_streams: ['application_activity'],
          },
        ],
        data_streams: [
          {
            path: 'vpc_flow',
            type: 'logs',
            streams: [{ input: 'aws-s3', vars: [] }],
          },
          {
            path: 'application_activity',
            type: 'logs',
            streams: [{ input: 'aws-s3', vars: [] }],
          },
        ],
      };
      const [result] = buildAwsServiceMatrix({ amazon_security_lake: pkg as any }, [
        {
          id: 'amazon_security_lake',
          packageName: 'amazon_security_lake',
          deploymentMethods: [{ method: 'agent_based', preferred: true }],
        },
      ]);
      // application_activity is owned by the other PT — must be excluded
      expect(result.dataStreams).toEqual(['vpc_flow']);
      expect(result.dataStreams).not.toContain('application_activity');
    });

    it('excludes data streams with no stream definitions (routing-rule-only streams)', () => {
      // Regression: amazon_security_lake has 7 data streams but only `event` has an explicit
      // `streams:` section. The rest use routing rules and have `streams: null`. Fleet's
      // getStreamsForInputType skips them, so they are never in Fleet's streamsMap. Sending
      // stream keys for them always produces "stream not found".
      const pkg = {
        policy_templates: [
          { name: 'amazon_security_lake', inputs: [{ type: 'aws-s3', title: 'S3' }] },
        ],
        data_streams: [
          // Only `event` has a stream definition; the rest use routing rules (streams: null).
          { path: 'event', type: 'logs', streams: [{ input: 'aws-s3', vars: [] }] },
          { path: 'application_activity', type: 'logs', streams: null },
          { path: 'network_activity', type: 'logs', streams: null },
        ],
      };
      const [result] = buildAwsServiceMatrix({ amazon_security_lake: pkg as any }, [
        {
          id: 'amazon_security_lake',
          packageName: 'amazon_security_lake',
        },
      ]);
      // Only `event` has a stream definition — routing-rule streams must be excluded.
      expect(result.dataStreams).toEqual(['event']);
      expect(result.dataStreams).not.toContain('application_activity');
      expect(result.dataStreams).not.toContain('network_activity');
    });

    it('does not consume aws-package data streams when the entry has a policyTemplate set', () => {
      // An `aws` entry whose PT is temporarily missing must not fall through to the no-PT
      // fallback and pick up ALL package data streams (regression guard for Libra 4125759535).
      const pkg = {
        policy_templates: [{ name: 'other_pt', data_streams: ['other_ds'] }],
        data_streams: [
          { path: 'elb_logs', type: 'logs', streams: [{ input: 'aws-s3', vars: [] }] },
          { path: 'other_ds', type: 'logs', streams: [{ input: 'aws-cloudwatch', vars: [] }] },
        ],
      };
      const [result] = buildAwsServiceMatrix({ aws: pkg as any }, [
        {
          id: 'elb',
          packageName: 'aws',
          policyTemplate: 'elb',
        },
      ]);
      // PT 'elb' not found in the package → no data streams should be assigned
      expect(result.dataStreams).toEqual([]);
      expect(result.inputs).toBeUndefined();
    });
  });

  describe('defaultEnabledInputs derivation', () => {
    it('excludes inputs whose stream has enabled:false', () => {
      const pkg = {
        policy_templates: [{ name: 'elb', data_streams: ['elb_logs'] }],
        data_streams: [
          {
            path: 'elb_logs',
            type: 'logs',
            streams: [
              { input: 'aws-s3', enabled: true },
              { input: 'aws-cloudwatch', enabled: false },
            ],
          },
        ],
      };
      const [result] = buildAwsServiceMatrix({ aws: pkg as any }, [
        { id: 'elb', packageName: 'aws' },
      ]);
      expect(result.inputs).toEqual(['aws-s3', 'aws-cloudwatch']);
      expect(result.defaultEnabledInputs).toEqual(['aws-s3']);
    });

    it('includes all inputs when enabled is absent (implicit true)', () => {
      const pkg = {
        policy_templates: [{ name: 'elb', data_streams: ['elb_logs'] }],
        data_streams: [
          {
            path: 'elb_logs',
            type: 'logs',
            streams: [{ input: 'aws-s3' }, { input: 'aws-cloudwatch' }],
          },
        ],
      };
      const [result] = buildAwsServiceMatrix({ aws: pkg as any }, [
        { id: 'elb', packageName: 'aws' },
      ]);
      expect(result.defaultEnabledInputs).toEqual(['aws-s3', 'aws-cloudwatch']);
    });
  });
  describe('deployment-method-aware settings view', () => {
    const v = (name: string, extra: object = {}) => ({
      name,
      type: 'text',
      required: true,
      show_user: true,
      ...extra,
    });
    const WAF_PKG = {
      policy_templates: [
        {
          name: 'waf',
          data_streams: ['waf'],
          deployment_modes: { agentless: { enabled: false } },
          inputs: [
            { type: 'aws-s3', title: 'S3' },
            { type: 'aws-cloudwatch', title: 'CloudWatch' },
          ],
        },
      ],
      data_streams: [
        {
          path: 'waf',
          type: 'logs',
          streams: [
            {
              input: 'aws-s3',
              vars: [v('bucket_arn'), v('queue_url', { required: false }), v('collect_s3_logs')],
            },
            { input: 'aws-cloudwatch', vars: [v('log_group_arn'), v('region_name')] },
          ],
        },
      ],
    };
    const [waf] = buildAwsServiceMatrix(
      { aws: WAF_PKG as any },
      AWS_SERVICES_STATIC.filter((e) => e.id === 'waf') as any
    );

    it('keeps the full manifest config on the entry and derives ecfSettings separately', () => {
      expect(waf.inputs).toEqual(['aws-s3', 'aws-cloudwatch']);
      expect(waf.requiredConfig).toEqual(
        expect.arrayContaining(['bucket_arn', 'log_group_arn', 'region_name'])
      );
      expect(waf.ecfInputs).toEqual(['aws-s3']);
      expect(waf.ecfSettings).toEqual(
        expect.objectContaining({ requiredConfig: ['bucket_arn'], inputs: ['aws-s3'] })
      );
    });

    it('shows the ECF-minimal view unless agent-based is selected', () => {
      const managed = applyDeploymentMethodView(waf, 'managed_integration');
      expect(managed.requiredConfig).toEqual(['bucket_arn']);
      expect(managed.optionalConfig).toBeUndefined();
      expect(managed.inputs).toEqual(['aws-s3']);
      expect(managed.settingsScope).toBe('ecf');
    });

    it('shows the full manifest view, including CloudWatch, under agent-based', () => {
      const agent = applyDeploymentMethodView(waf, 'agent_based');
      expect(agent).toBe(waf);
      expect(agent.inputs).toEqual(['aws-s3', 'aws-cloudwatch']);
      expect(agent.settingsScope).toBeUndefined();
    });

    it('scopes makeDsView inputs to ecfInputs only in the ECF view', () => {
      expect(
        makeDsView(applyDeploymentMethodView(waf, 'managed_integration'), 'waf').inputs
      ).toEqual(['aws-s3']);
      expect(makeDsView(applyDeploymentMethodView(waf, 'agent_based'), 'waf').inputs).toEqual([
        'aws-s3',
        'aws-cloudwatch',
      ]);
    });

    it('keeps ecfOnly OTel twins on the ECF view even under agent-based', () => {
      const [wafOtel] = buildAwsServiceMatrix(
        { aws: WAF_PKG as any },
        AWS_SERVICES_STATIC.filter((e) => e.id === 'waf_otel') as any
      );
      expect(applyDeploymentMethodView(wafOtel, 'agent_based').settingsScope).toBe('ecf');
    });
  });

  describe('getDefaultEnabledDataStreams', () => {
    const multiStream = (overrides: Partial<AwsServiceMatrixEntry> = {}) =>
      ({
        id: 'svc',
        dataStreams: ['metrics_ds', 's3_ds', 'cw_ds'],
        defaultEnabledInputs: ['aws/metrics', 'aws-s3', 'aws-cloudwatch'],
        varDefsByDataStream: {
          metrics_ds: { inputs: ['aws/metrics'], defaultEnabledInputs: ['aws/metrics'] },
          s3_ds: { inputs: ['aws-s3'], defaultEnabledInputs: ['aws-s3'] },
          cw_ds: { inputs: ['aws-cloudwatch'], defaultEnabledInputs: [] },
        },
        ...overrides,
      }) as unknown as AwsServiceMatrixEntry;

    it('keeps the only data stream of a single-stream service', () => {
      const single = multiStream({ dataStreams: ['cw_ds'] });
      expect(getDefaultEnabledDataStreams(single)).toEqual(['cw_ds']);
    });

    it('keeps only the data streams the manifest enables by default', () => {
      expect(getDefaultEnabledDataStreams(multiStream())).toEqual(['metrics_ds', 's3_ds']);
    });

    it('returns none when the manifest disables every data stream, as the flyout shows', () => {
      const allOff = multiStream({
        varDefsByDataStream: {
          s3_ds: { inputs: ['aws-s3'], defaultEnabledInputs: [] },
          cw_ds: { inputs: ['aws-cloudwatch'], defaultEnabledInputs: [] },
        } as unknown as AwsServiceMatrixEntry['varDefsByDataStream'],
        dataStreams: ['s3_ds', 'cw_ds'],
      });
      expect(getDefaultEnabledDataStreams(allOff)).toEqual([]);
    });

    it('drops a stream whose defaults ECF cannot route in the ECF view', () => {
      const ecfView = multiStream({
        settingsScope: 'ecf',
        defaultEnabledInputs: ['aws-s3'],
      });
      expect(getDefaultEnabledDataStreams(ecfView)).toEqual(['s3_ds']);
    });
  });
});
