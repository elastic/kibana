/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parse } from 'yaml';
import { validateAgentConditionExpression } from '@kbn/elastic-agent-condition-language';

import { installationStatuses } from '../constants';
import type {
  PackageInfo,
  NewPackagePolicy,
  RegistryPolicyTemplate,
  NewPackagePolicyInputStream,
  NewPackagePolicyInput,
} from '../types';

import {
  validatePackagePolicy,
  validatePackagePolicyConfig,
  validationHasErrors,
  parseDuration,
} from './validate_package_policy';
import { AWS_PACKAGE, INVALID_AWS_POLICY, VALID_AWS_POLICY } from './fixtures/aws_package';

const deps = { safeLoadYaml: parse, conditionValidator: validateAgentConditionExpression };

describe('Fleet - validatePackagePolicy()', () => {
  describe('works for packages with single policy template (aka no integrations)', () => {
    const mockPackage = {
      name: 'mock-package',
      title: 'Mock package',
      version: '0.0.0',
      description: 'description',
      type: 'mock',
      categories: [],
      requirement: { kibana: { versions: '' }, elasticsearch: { versions: '' } },
      format_version: '',
      download: '',
      path: '',
      assets: {
        kibana: {
          dashboard: [],
          visualization: [],
          search: [],
          'index-pattern': [],
        },
      },
      status: installationStatuses.NotInstalled,
      data_streams: [
        {
          dataset: 'foo',
          streams: [
            {
              input: 'foo',
              title: 'Foo',
              vars: [{ name: 'var-name', type: 'yaml' }],
            },
          ],
        },
        {
          dataset: 'bar',
          streams: [
            {
              input: 'bar',
              title: 'Bar',
              vars: [{ name: 'var-name', type: 'yaml', required: true }],
            },
            {
              input: 'with-no-stream-vars',
              title: 'Bar stream no vars',
              enabled: true,
            },
          ],
        },
        {
          dataset: 'bar2',
          streams: [
            {
              input: 'bar',
              title: 'Bar 2',
              vars: [{ default: 'bar2-var-value', name: 'var-name', type: 'text' }],
            },
          ],
        },
        {
          dataset: 'bar3',
          streams: [
            {
              input: 'bar',
              title: 'Bar 3',
              vars: [{ default: true, name: 'var-name', type: 'bool' }],
            },
          ],
        },
        {
          dataset: 'disabled',
          streams: [
            {
              input: 'with-disabled-streams',
              title: 'Disabled',
              enabled: false,
              vars: [{ multi: true, required: true, name: 'var-name', type: 'text' }],
            },
          ],
        },
        {
          dataset: 'disabled2',
          streams: [
            {
              input: 'with-disabled-streams',
              title: 'Disabled 2',
              enabled: false,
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
                  default: 'foo-input2-var-value',
                  name: 'foo-input2-var-name',
                  required: true,
                  type: 'text',
                },
                { name: 'foo-input3-var-name', type: 'text', required: true, multi: true },
              ],
            },
            {
              type: 'bar',
              title: 'Bar',
              vars: [
                {
                  default: ['value1', 'value2'],
                  name: 'bar-input-var-name',
                  type: 'text',
                  multi: true,
                },
                { name: 'bar-input2-var-name', required: true, type: 'text' },
              ],
            },
            {
              type: 'with-no-config-or-streams',
              title: 'With no config or streams',
            },
            {
              type: 'with-disabled-streams',
              title: 'With disabled streams',
            },
            {
              type: 'with-no-stream-vars',
              enabled: true,
              vars: [{ required: true, name: 'var-name', type: 'text' }],
            },
          ],
        },
      ],
    } as unknown as PackageInfo;

    const validPackagePolicy: NewPackagePolicy = {
      name: 'pkgPolicy1-1',
      namespace: 'default',
      policy_id: 'test-policy',
      policy_ids: ['test-policy'],
      enabled: true,
      inputs: [
        {
          type: 'foo',
          policy_template: 'pkgPolicy1',
          enabled: true,
          vars: {
            'foo-input-var-name': { value: 'foo-input-var-value', type: 'text' },
            'foo-input2-var-name': { value: 'foo-input2-var-value', type: 'text' },
            'foo-input3-var-name': { value: ['test'], type: 'text' },
          },
          streams: [
            {
              data_stream: { dataset: 'foo', type: 'logs' },
              enabled: true,
              vars: { 'var-name': { value: 'test_yaml: value', type: 'yaml' } },
            },
          ],
        },
        {
          type: 'bar',
          policy_template: 'pkgPolicy1',
          enabled: true,
          vars: {
            'bar-input-var-name': { value: ['value1', 'value2'], type: 'text' },
            'bar-input2-var-name': { value: 'test', type: 'text' },
          },
          streams: [
            {
              data_stream: { dataset: 'bar', type: 'logs' },
              enabled: true,
              vars: { 'var-name': { value: 'test_yaml: value', type: 'yaml' } },
            },
            {
              data_stream: { dataset: 'bar2', type: 'logs' },
              enabled: true,
              vars: { 'var-name': { value: undefined, type: 'text' } },
            },
            {
              data_stream: { dataset: 'bar3', type: 'logs' },
              enabled: true,
              vars: { 'var-name': { value: true, type: 'text' } },
            },
          ],
        },
        {
          type: 'with-no-config-or-streams',
          policy_template: 'pkgPolicy1',
          enabled: true,
          streams: [],
        },
        {
          type: 'with-disabled-streams',
          policy_template: 'pkgPolicy1',
          enabled: true,
          streams: [
            {
              data_stream: { dataset: 'disabled', type: 'logs' },
              enabled: false,
              vars: { 'var-name': { value: undefined, type: 'text' } },
            },
            {
              data_stream: { dataset: 'disabled2', type: 'logs' },
              enabled: false,
            },
          ],
        },
        {
          type: 'with-no-stream-vars',
          policy_template: 'pkgPolicy1',
          enabled: true,
          vars: {
            'var-name': { value: 'test', type: 'text' },
          },
          streams: [
            {
              data_stream: { dataset: 'with-no-stream-vars-bar', type: 'logs' },
              enabled: true,
            },
          ],
        },
      ],
      vars: {},
    };

    const invalidPackagePolicy: NewPackagePolicy = {
      ...validPackagePolicy,
      name: '',
      inputs: [
        {
          type: 'foo',
          policy_template: 'pkgPolicy1',
          enabled: true,
          vars: {
            'foo-input-var-name': { value: undefined, type: 'text' },
            'foo-input2-var-name': { value: undefined, type: 'text' },
            'foo-input3-var-name': { value: [], type: 'text' },
          },
          streams: [
            {
              data_stream: { dataset: 'foo', type: 'logs' },
              enabled: true,
              vars: { 'var-name': { value: 'invalidyaml: test\n foo bar:', type: 'yaml' } },
            },
          ],
        },
        {
          type: 'bar',
          policy_template: 'pkgPolicy1',
          enabled: true,
          vars: {
            'bar-input-var-name': { value: 'invalid value for multi', type: 'text' },
            'bar-input2-var-name': { value: undefined, type: 'text' },
          },
          streams: [
            {
              data_stream: { dataset: 'bar', type: 'logs' },
              enabled: true,
              vars: { 'var-name': { value: '    \n\n', type: 'yaml' } },
            },
            {
              data_stream: { dataset: 'bar2', type: 'logs' },
              enabled: true,
              vars: { 'var-name': { value: undefined, type: 'text' } },
            },
            {
              data_stream: { dataset: 'bar3', type: 'logs' },
              enabled: true,
              vars: { 'var-name': { value: 'not a bool', type: 'bool' } },
            },
          ],
        },
        {
          type: 'with-no-config-or-streams',
          policy_template: 'pkgPolicy1',
          enabled: true,
          streams: [],
        },
        {
          type: 'with-disabled-streams',
          policy_template: 'pkgPolicy1',
          enabled: true,
          streams: [
            {
              data_stream: { dataset: 'disabled', type: 'logs' },
              enabled: false,
              vars: {
                'var-name': {
                  value: 'invalid value but not checked due to not enabled',
                  type: 'text',
                },
              },
            },
            {
              data_stream: { dataset: 'disabled2', type: 'logs' },
              enabled: false,
            },
          ],
        },
        {
          type: 'with-no-stream-vars',
          policy_template: 'pkgPolicy1',
          enabled: true,
          vars: {
            'var-name': { value: undefined, type: 'text' },
          },
          streams: [
            {
              data_stream: { dataset: 'with-no-stream-vars-bar', type: 'logs' },
              enabled: true,
            },
          ],
        },
      ],
      vars: {},
    };

    const noErrorsValidationResults = {
      name: null,
      additional_datastreams_permissions: null,
      condition: null,
      description: null,
      namespace: null,
      inputs: {
        foo: {
          vars: {
            'foo-input-var-name': null,
            'foo-input2-var-name': null,
            'foo-input3-var-name': null,
          },
          streams: { foo: { vars: { 'var-name': null } } },
        },
        bar: {
          vars: { 'bar-input-var-name': null, 'bar-input2-var-name': null },
          streams: {
            bar: { vars: { 'var-name': null } },
            bar2: { vars: { 'var-name': null } },
            bar3: { vars: { 'var-name': null } },
          },
        },
        'with-disabled-streams': {
          streams: {
            disabled: {
              vars: { 'var-name': null },
            },
            disabled2: {},
          },
        },
        'with-no-stream-vars': {
          streams: {
            'with-no-stream-vars-bar': {},
          },
          vars: { 'var-name': null },
        },
      },
      vars: {},
    };

    it('returns no errors for valid package policy', () => {
      expect(validatePackagePolicy(validPackagePolicy, mockPackage, deps)).toEqual(
        noErrorsValidationResults
      );
    });

    it('returns errors for invalid package policy', () => {
      expect(validatePackagePolicy(invalidPackagePolicy, mockPackage, deps)).toEqual({
        name: ['Name is required'],
        description: null,
        namespace: null,
        additional_datastreams_permissions: null,
        condition: null,
        inputs: {
          foo: {
            vars: {
              'foo-input-var-name': null,
              'foo-input2-var-name': ['foo-input2-var-name is required'],
              'foo-input3-var-name': ['foo-input3-var-name is required'],
            },
            streams: { foo: { vars: { 'var-name': ['Invalid YAML format'] } } },
          },
          bar: {
            vars: {
              'bar-input-var-name': ['Invalid format for bar-input-var-name: expected array'],
              'bar-input2-var-name': ['bar-input2-var-name is required'],
            },
            streams: {
              bar: { vars: { 'var-name': ['var-name is required'] } },
              bar2: { vars: { 'var-name': null } },
              bar3: { vars: { 'var-name': ['Boolean values must be either true or false'] } },
            },
          },
          'with-disabled-streams': {
            streams: {
              disabled: { vars: { 'var-name': null } },
              disabled2: {},
            },
          },
          'with-no-stream-vars': {
            vars: {
              'var-name': ['var-name is required'],
            },
            streams: { 'with-no-stream-vars-bar': {} },
          },
        },
        vars: {},
      });
    });

    it('returns no errors for disabled inputs', () => {
      const disabledInputs = invalidPackagePolicy.inputs.map((input) => ({
        ...input,
        enabled: false,
      }));
      expect(
        validatePackagePolicy({ ...validPackagePolicy, inputs: disabledInputs }, mockPackage, deps)
      ).toEqual(noErrorsValidationResults);
    });

    it('returns only package policy and input-level errors for disabled streams', () => {
      const inputsWithDisabledStreams = invalidPackagePolicy.inputs.map((input) =>
        input.streams
          ? {
              ...input,
              streams: input.streams.map((stream) => ({ ...stream, enabled: false })),
            }
          : input
      );
      expect(
        validatePackagePolicy(
          { ...invalidPackagePolicy, inputs: inputsWithDisabledStreams },
          mockPackage,
          deps
        )
      ).toEqual({
        name: ['Name is required'],
        description: null,
        namespace: null,
        additional_datastreams_permissions: null,
        condition: null,
        inputs: {
          foo: {
            vars: {
              'foo-input-var-name': null,
              'foo-input2-var-name': ['foo-input2-var-name is required'],
              'foo-input3-var-name': ['foo-input3-var-name is required'],
            },
            streams: { foo: { vars: { 'var-name': null } } },
          },
          bar: {
            vars: {
              'bar-input-var-name': ['Invalid format for bar-input-var-name: expected array'],
              'bar-input2-var-name': ['bar-input2-var-name is required'],
            },
            streams: {
              bar: { vars: { 'var-name': null } },
              bar2: { vars: { 'var-name': null } },
              bar3: { vars: { 'var-name': null } },
            },
          },
          'with-disabled-streams': {
            streams: {
              disabled: {
                vars: { 'var-name': null },
              },
              disabled2: {},
            },
          },
          'with-no-stream-vars': {
            vars: {
              'var-name': ['var-name is required'],
            },
            streams: { 'with-no-stream-vars-bar': {} },
          },
        },
        vars: {},
      });
    });

    it('returns no errors for packages with no package policies', () => {
      expect(
        validatePackagePolicy(
          validPackagePolicy,
          {
            ...mockPackage,
            policy_templates: undefined,
          },
          deps
        )
      ).toEqual({
        name: null,
        description: null,
        namespace: null,
        additional_datastreams_permissions: null,
        condition: null,
        inputs: {},
        vars: {},
      });
      expect(
        validatePackagePolicy(
          validPackagePolicy,
          {
            ...mockPackage,
            policy_templates: [],
          },
          deps
        )
      ).toEqual({
        name: null,
        description: null,
        namespace: null,
        additional_datastreams_permissions: null,
        condition: null,
        inputs: {},
        vars: {},
      });
    });

    it('returns no errors for packages with no inputs', () => {
      expect(
        validatePackagePolicy(
          validPackagePolicy,
          {
            ...mockPackage,
            policy_templates: [{} as RegistryPolicyTemplate],
          },
          deps
        )
      ).toEqual({
        name: null,
        description: null,
        namespace: null,
        additional_datastreams_permissions: null,
        condition: null,
        inputs: {},
        vars: {},
      });
      expect(
        validatePackagePolicy(
          validPackagePolicy,
          {
            ...mockPackage,
            policy_templates: [{ inputs: [] } as unknown as RegistryPolicyTemplate],
          },
          deps
        )
      ).toEqual({
        name: null,
        description: null,
        additional_datastreams_permissions: null,
        condition: null,
        namespace: null,
        inputs: {},
        vars: {},
      });
    });

    it('returns no errors when required field is present but empty', () => {
      expect(
        validatePackagePolicy(
          {
            ...validPackagePolicy,
            inputs: [
              {
                type: 'foo',
                policy_template: 'pkgPolicy1',
                enabled: true,
                vars: {
                  'foo-input-var-name': { value: '', type: 'text' },
                  'foo-input2-var-name': { value: '', type: 'text' },
                  'foo-input3-var-name': { value: ['test'], type: 'text' },
                },
                streams: [
                  {
                    data_stream: { dataset: 'foo', type: 'logs' },
                    enabled: true,
                    vars: { 'var-name': { value: 'test_yaml: value', type: 'yaml' } },
                  },
                ],
              },
            ],
          },
          mockPackage,
          deps
        )
      ).toEqual({
        name: null,
        description: null,
        namespace: null,
        additional_datastreams_permissions: null,
        condition: null,
        inputs: {
          foo: {
            streams: {
              foo: {
                vars: {
                  'var-name': null,
                },
              },
            },
            vars: {
              'foo-input-var-name': null,
              'foo-input2-var-name': null,
              'foo-input3-var-name': null,
            },
          },
        },
        vars: {},
      });
    });

    describe('condition field', () => {
      const VALID_EXPR = "${host.platform} == 'linux'";
      const INVALID_EXPR = "(${host.platform} == 'linux'"; // unclosed paren

      it('condition is null when no condition is set at any level', () => {
        const result = validatePackagePolicy(validPackagePolicy, mockPackage, deps);
        expect(result.condition).toBeNull();
        expect(validationHasErrors(result)).toBe(false);
      });

      it('condition is null for a valid integration-level expression', () => {
        const result = validatePackagePolicy(
          { ...validPackagePolicy, condition: VALID_EXPR },
          mockPackage,
          deps
        );
        expect(result.condition).toBeNull();
        expect(validationHasErrors(result)).toBe(false);
      });

      it('returns errors for an invalid integration-level condition', () => {
        const result = validatePackagePolicy(
          { ...validPackagePolicy, condition: INVALID_EXPR },
          mockPackage,
          deps
        );
        expect(result.condition).not.toBeNull();
        expect(result.condition!.length).toBeGreaterThan(0);
        expect(result.condition![0]).toMatch(/column \d+:/);
        expect(validationHasErrors(result)).toBe(true);
      });

      it('has no condition errors for a valid input-level expression', () => {
        const result = validatePackagePolicy(
          {
            ...validPackagePolicy,
            inputs: [
              { ...validPackagePolicy.inputs[0], condition: VALID_EXPR },
              ...validPackagePolicy.inputs.slice(1),
            ],
          },
          mockPackage,
          deps
        );
        expect(result.inputs?.foo?.condition).toBeFalsy();
        expect(validationHasErrors(result)).toBe(false);
      });

      it('returns errors for an invalid input-level condition', () => {
        const result = validatePackagePolicy(
          {
            ...validPackagePolicy,
            inputs: [
              { ...validPackagePolicy.inputs[0], condition: INVALID_EXPR },
              ...validPackagePolicy.inputs.slice(1),
            ],
          },
          mockPackage,
          deps
        );
        expect(result.inputs?.foo?.condition).toBeTruthy();
        expect(result.inputs?.foo?.condition!.length).toBeGreaterThan(0);
        expect(validationHasErrors(result)).toBe(true);
      });

      it('has no condition errors for a valid stream-level expression', () => {
        const result = validatePackagePolicy(
          {
            ...validPackagePolicy,
            inputs: [
              {
                ...validPackagePolicy.inputs[0],
                streams: [{ ...validPackagePolicy.inputs[0].streams[0], condition: VALID_EXPR }],
              },
              ...validPackagePolicy.inputs.slice(1),
            ],
          },
          mockPackage,
          deps
        );
        expect(result.inputs?.foo?.streams?.foo?.condition).toBeFalsy();
        expect(validationHasErrors(result)).toBe(false);
      });

      it('returns errors for an invalid stream-level condition', () => {
        const result = validatePackagePolicy(
          {
            ...validPackagePolicy,
            inputs: [
              {
                ...validPackagePolicy.inputs[0],
                streams: [{ ...validPackagePolicy.inputs[0].streams[0], condition: INVALID_EXPR }],
              },
              ...validPackagePolicy.inputs.slice(1),
            ],
          },
          mockPackage,
          deps
        );
        expect(result.inputs?.foo?.streams?.foo?.condition).toBeTruthy();
        expect(result.inputs?.foo?.streams?.foo?.condition!.length).toBeGreaterThan(0);
        expect(validationHasErrors(result)).toBe(true);
      });

      it('does not throw and returns no condition errors for a boolean condition', () => {
        // Handlebars can coerce 'true'/'false' text to boolean; validateCondition must not
        // call .trim() on the raw boolean value.
        const result = validatePackagePolicy(
          { ...validPackagePolicy, condition: true as any },
          mockPackage,
          deps
        );
        expect(result.condition).toBeNull();
        expect(validationHasErrors(result)).toBe(false);
      });

      it('does not throw and returns no condition errors for boolean false condition', () => {
        const result = validatePackagePolicy(
          { ...validPackagePolicy, condition: false as any },
          mockPackage,
          deps
        );
        expect(result.condition).toBeNull();
        expect(validationHasErrors(result)).toBe(false);
      });
    });
  });

  describe('works for packages with multiple policy templates (aka integrations)', () => {
    it('returns errors for invalid package policy', () => {
      expect(
        validatePackagePolicy(
          INVALID_AWS_POLICY as NewPackagePolicy,
          AWS_PACKAGE as unknown as PackageInfo,
          deps
        )
      ).toMatchSnapshot();
    });

    it('returns no errors for valid package policy', () => {
      expect(
        validationHasErrors(
          validatePackagePolicy(
            VALID_AWS_POLICY as NewPackagePolicy,
            AWS_PACKAGE as unknown as PackageInfo,
            deps
          )
        )
      ).toBe(false);
    });
  });

  describe('works for inputs with same type but different ids', () => {
    const packageWithDuplicateTypeInputs: PackageInfo = {
      name: 'nginx',
      title: 'Nginx',
      version: '1.0.0',
      latestVersion: '1.0.0',
      description: 'Nginx integration',
      type: 'integration',
      categories: [],
      conditions: { kibana: { version: '' } },
      format_version: '',
      download: '',
      path: '',
      assets: { kibana: {} as any, elasticsearch: {} as any },
      status: 'not_installed',
      release: 'ga',
      owner: { github: 'elastic/fleet' },
      policy_templates: [
        {
          name: 'nginx',
          title: 'Nginx',
          description: 'Nginx logs and metrics',
          data_streams: ['access', 'stubstatus'],
          inputs: [
            {
              name: 'filelog_otel',
              type: 'otelcol',
              title: 'Logs via filelog',
              description: 'Collect logs',
              vars: [{ name: 'log_path', type: 'text', required: true }],
            },
            {
              name: 'nginx_otel',
              type: 'otelcol',
              title: 'Metrics via nginx receiver',
              description: 'Collect metrics',
              vars: [{ name: 'endpoint', type: 'text', required: true }],
            },
          ],
        },
      ] as unknown as RegistryPolicyTemplate[],
      data_streams: [
        {
          type: 'logs',
          dataset: 'nginx.access',
          title: 'Access logs',
          path: 'access',
          release: 'ga',
          package: 'nginx',
          streams: [{ input: 'filelog_otel', title: 'Access logs', vars: [] }],
        },
        {
          type: 'metrics',
          dataset: 'nginx.stubstatus',
          title: 'Stub status',
          path: 'stubstatus',
          release: 'ga',
          package: 'nginx',
          streams: [{ input: 'nginx_otel', title: 'Stub status', vars: [] }],
        },
      ] as any,
    };

    it('validates each input independently using name as key', () => {
      const packagePolicy: NewPackagePolicy = {
        name: 'nginx-1',
        namespace: 'default',
        policy_ids: ['policy1'],
        enabled: true,
        inputs: [
          {
            type: 'otelcol',
            name: 'filelog_otel',
            policy_template: 'nginx',
            enabled: true,
            vars: { log_path: { value: '/var/log/nginx/access.log' } },
            streams: [
              {
                enabled: true,
                data_stream: { type: 'logs', dataset: 'nginx.access' },
              },
            ],
          },
          {
            type: 'otelcol',
            name: 'nginx_otel',
            policy_template: 'nginx',
            enabled: true,
            vars: { endpoint: { value: undefined } },
            streams: [
              {
                enabled: true,
                data_stream: { type: 'metrics', dataset: 'nginx.stubstatus' },
              },
            ],
          },
        ],
      };

      const result = validatePackagePolicy(packagePolicy, packageWithDuplicateTypeInputs, deps);

      // The first input (filelog_otel) has a valid var, so no error
      // Single policy template packages use just the effectiveName as key (no template prefix)
      expect(result.inputs?.filelog_otel?.vars?.log_path).toBeNull();
      // The second input (nginx_otel) has an empty required var, so it should error
      expect(result.inputs?.nginx_otel?.vars?.endpoint).not.toBeNull();
    });
  });
});

describe('Fleet - validateConditionalRequiredVars()', () => {
  const createMockRequiredVarPackageInfo = (streams: unknown, inputs: unknown[]) => {
    return {
      name: 'mock-package',
      title: 'Mock package',
      version: '0.0.0',
      description: 'description',
      type: 'mock',
      categories: [],
      requirement: { kibana: { versions: '' }, elasticsearch: { versions: '' } },
      format_version: '',
      download: '',
      path: '',
      assets: {
        kibana: {
          dashboard: [],
          visualization: [],
          search: [],
          'index-pattern': [],
        },
      },
      status: installationStatuses.NotInstalled,
      data_streams: [
        {
          dataset: 'foo',
          streams,
        },
        {
          dataset: 'bar',
          streams: [
            {
              input: 'bar',
              title: 'Bar',
              vars: [
                { name: 'bar-name', type: 'text', required: true },
                { name: 'bar-age', type: 'text' },
              ],
            },
            {
              input: 'with-no-stream-vars',
              title: 'Bar stream no vars',
              enabled: true,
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
                  default: 'foo-input2-var-value',
                  name: 'foo-input2-var-name',
                  required: true,
                  type: 'text',
                },
                { name: 'foo-input3-var-name', type: 'text', required: true, multi: true },
              ],
            },
            {
              type: 'bar',
              title: 'Bar',
              vars: [
                {
                  default: ['value1', 'value2'],
                  name: 'bar-input-var-name',
                  type: 'text',
                  multi: true,
                },
                { name: 'bar-input2-var-name', required: true, type: 'text' },
              ],
            },
            {
              type: 'with-no-config-or-streams',
              title: 'With no config or streams',
            },
            {
              type: 'with-disabled-streams',
              title: 'With disabled streams',
            },
            {
              type: 'with-no-stream-vars',
              enabled: true,
              vars: [{ required: true, name: 'var-name', type: 'text' }],
            },
            ...inputs,
          ],
        },
      ],
    } as unknown as PackageInfo;
  };

  const createPackagePolicyForRequiredVars = (
    streams: NewPackagePolicyInputStream[],
    inputs: NewPackagePolicyInput[]
  ) => {
    return {
      name: 'pkgPolicy1-1',
      namespace: 'default',
      policy_id: 'test-policy',
      policy_ids: ['test-policy'],
      enabled: true,
      inputs: [
        {
          type: 'foo-input',
          policy_template: 'pkgPolicy1',
          enabled: true,
          streams,
        },
        ...inputs,
      ],
      vars: {},
    };
  };

  it('should return package policy validation error if invalid required_vars exist', () => {
    const mockPackageInfoRequireVars = createMockRequiredVarPackageInfo(
      [
        {
          title: 'Foo',
          input: 'foo-input',
          vars: [
            { name: 'foo-name', type: 'text' },
            { name: 'foo-age', type: 'text' },
          ],
          required_vars: {
            'foo-required-var-name': [{ name: 'foo-name' }, { name: 'foo-age', value: '1' }],
          },
        },
      ],
      [
        {
          type: 'lorem',
          title: 'Lorem',
          vars: [
            { name: 'lorem-name', type: 'text' },
            { name: 'lorem-age', type: 'text' },
          ],
          required_vars: {
            'lorem-required-var-name': [{ name: 'lorem-name' }, { name: 'lorem-age', value: '1' }],
          },
        },
      ]
    );
    const invalidPackagePolicyWithRequiredVars = createPackagePolicyForRequiredVars(
      [
        {
          data_stream: { dataset: 'foo', type: 'logs' },
          enabled: true,
          vars: { 'foo-name': { type: 'text' }, 'foo-age': { type: 'text' } },
        },
      ],
      [
        {
          type: 'lorem',
          enabled: true,
          vars: { 'lorem-name': { type: 'text' }, 'lorem-age': { type: 'text' } },
          streams: [],
        },
      ]
    );

    const validationResults = validatePackagePolicy(
      invalidPackagePolicyWithRequiredVars,
      mockPackageInfoRequireVars,
      deps
    );

    expect(validationResults).toEqual({
      name: null,
      description: null,
      namespace: null,
      additional_datastreams_permissions: null,
      condition: null,
      inputs: {
        'foo-input': {
          streams: {
            foo: {
              required_vars: {
                'foo-required-var-name': [
                  { name: 'foo-name', invalid: true },
                  { name: 'foo-age', invalid: true },
                ],
              },
              vars: {
                'foo-name': null,
                'foo-age': null,
              },
            },
          },
        },
        lorem: {
          vars: {
            'lorem-name': null,
            'lorem-age': null,
          },
          required_vars: {
            'lorem-required-var-name': [
              {
                name: 'lorem-name',
                invalid: true,
              },
              {
                name: 'lorem-age',
                invalid: true,
              },
            ],
          },
        },
      },
      vars: {},
    });

    expect(validationHasErrors(validationResults)).toBe(true);
  });

  it('should return package policy validation error if partial invalid required_vars exist', () => {
    const mockPackageInfoRequireVars = createMockRequiredVarPackageInfo(
      [
        {
          title: 'Foo',
          input: 'foo-input',
          vars: [
            { name: 'foo-name', type: 'text' },
            { name: 'foo-age', type: 'text' },
          ],
          required_vars: {
            'foo-required-var-name': [{ name: 'foo-name' }, { name: 'foo-age', value: '1' }],
          },
        },
      ],
      [
        {
          type: 'lorem',
          title: 'Lorem',
          vars: [
            { name: 'lorem-name', type: 'text' },
            { name: 'lorem-age', type: 'text' },
          ],
          required_vars: {
            'lorem-required-var-name': [{ name: 'lorem-name' }, { name: 'lorem-age', value: '1' }],
          },
        },
      ]
    );
    const invalidPackagePolicyWithRequiredVars = createPackagePolicyForRequiredVars(
      [
        {
          data_stream: { dataset: 'foo', type: 'logs' },
          enabled: true,
          vars: { 'foo-name': { type: 'text' }, 'foo-age': { type: 'text', value: '1' } },
        },
      ],
      [
        {
          type: 'lorem',
          enabled: true,
          vars: { 'lorem-name': { type: 'text' }, 'lorem-age': { type: 'text', value: '1' } },
          streams: [],
        },
      ]
    );

    const validationResults = validatePackagePolicy(
      invalidPackagePolicyWithRequiredVars,
      mockPackageInfoRequireVars,
      deps
    );

    expect(validationResults).toEqual({
      name: null,
      description: null,
      namespace: null,
      additional_datastreams_permissions: null,
      condition: null,
      inputs: {
        'foo-input': {
          streams: {
            foo: {
              vars: {
                'foo-name': null,
                'foo-age': null,
              },
              required_vars: {
                'foo-required-var-name': [
                  {
                    name: 'foo-name',
                    invalid: true,
                  },
                ],
              },
            },
          },
        },
        lorem: {
          vars: {
            'lorem-name': null,
            'lorem-age': null,
          },
          required_vars: {
            'lorem-required-var-name': [
              {
                name: 'lorem-name',
                invalid: true,
              },
            ],
          },
        },
      },
      vars: {},
    });

    expect(validationHasErrors(validationResults)).toBe(true);
  });

  it('should not return package policy validation errors if required_vars have existence and a value', () => {
    const mockPackageInfoRequireVars = createMockRequiredVarPackageInfo(
      [
        {
          title: 'Foo',
          input: 'foo-input',
          vars: [
            { name: 'foo-name', type: 'text' },
            { name: 'foo-age', type: 'text' },
          ],
          required_vars: {
            'foo-required-var-name': [{ name: 'foo-name' }, { name: 'foo-age', value: '1' }],
          },
        },
      ],
      [
        {
          type: 'lorem',
          title: 'Lorem',
          vars: [
            { name: 'lorem-name', type: 'text' },
            { name: 'lorem-age', type: 'text' },
          ],
          required_vars: {
            'lorem-required-var-name': [{ name: 'lorem-name' }, { name: 'lorem-age', value: '1' }],
          },
        },
      ]
    );
    const invalidPackagePolicyWithRequiredVars = createPackagePolicyForRequiredVars(
      [
        {
          data_stream: { dataset: 'foo', type: 'logs' },
          enabled: true,
          vars: {
            'foo-name': { type: 'text', value: 'Some name' },
            'foo-age': { type: 'text', value: '1' },
          },
        },
      ],
      [
        {
          type: 'lorem',
          enabled: true,
          vars: {
            'lorem-name': { type: 'text', value: 'Some name' },
            'lorem-age': { type: 'text', value: '1' },
          },
          streams: [],
        },
      ]
    );

    const validationResults = validatePackagePolicy(
      invalidPackagePolicyWithRequiredVars,
      mockPackageInfoRequireVars,
      deps
    );

    expect(validationResults).toEqual({
      name: null,
      description: null,
      namespace: null,
      additional_datastreams_permissions: null,
      condition: null,
      inputs: {
        'foo-input': {
          streams: {
            foo: {
              vars: {
                'foo-name': null,
                'foo-age': null,
              },
            },
          },
        },
        lorem: {
          vars: {
            'lorem-name': null,
            'lorem-age': null,
          },
        },
      },
      vars: {},
    });

    expect(validationHasErrors(validationResults)).toBe(false);
  });

  it('should not return package policy validation errors if required_vars all have values', () => {
    const mockPackageInfoRequireVars = createMockRequiredVarPackageInfo(
      [
        {
          title: 'Foo',
          input: 'foo-input',
          vars: [
            { name: 'foo-name', type: 'text' },
            { name: 'foo-age', type: 'text' },
          ],
          required_vars: {
            'foo-required-var-name': [
              { name: 'foo-name', value: 'Some name' },
              { name: 'foo-age', value: '1' },
            ],
          },
        },
      ],
      [
        {
          type: 'lorem',
          title: 'Lorem',
          vars: [
            { name: 'lorem-name', type: 'text' },
            { name: 'lorem-age', type: 'text' },
          ],
          required_vars: {
            'lorem-required-var-name': [
              { name: 'lorem-name', value: 'Some name' },
              { name: 'lorem-age', value: '1' },
            ],
          },
        },
      ]
    );
    const invalidPackagePolicyWithRequiredVars = createPackagePolicyForRequiredVars(
      [
        {
          data_stream: { dataset: 'foo', type: 'logs' },
          enabled: true,
          vars: {
            'foo-name': { type: 'text', value: 'Some name' },
            'foo-age': { type: 'text', value: '1' },
          },
        },
      ],
      [
        {
          type: 'lorem',
          enabled: true,
          vars: {
            'lorem-name': { type: 'text', value: 'Some name' },
            'lorem-age': { type: 'text', value: '1' },
          },
          streams: [],
        },
      ]
    );

    const validationResults = validatePackagePolicy(
      invalidPackagePolicyWithRequiredVars,
      mockPackageInfoRequireVars,
      deps
    );

    expect(validationResults).toEqual({
      name: null,
      description: null,
      namespace: null,
      additional_datastreams_permissions: null,
      condition: null,
      inputs: {
        'foo-input': {
          streams: {
            foo: {
              vars: {
                'foo-name': null,
                'foo-age': null,
              },
            },
          },
        },
        lorem: {
          vars: {
            'lorem-name': null,
            'lorem-age': null,
          },
        },
      },
      vars: {},
    });

    expect(validationHasErrors(validationResults)).toBe(false);
  });
});

describe('Fleet - validatePackagePolicy() additional_datastreams_permissions', () => {
  const minimalPackage = {
    name: 'mock-package',
    title: 'Mock package',
    version: '0.0.0',
    description: 'description',
    type: 'mock',
    categories: [],
    requirement: { kibana: { versions: '' }, elasticsearch: { versions: '' } },
    format_version: '',
    download: '',
    path: '',
    assets: {
      kibana: { dashboard: [], visualization: [], search: [], 'index-pattern': [] },
    },
    status: installationStatuses.NotInstalled,
    data_streams: [],
    policy_templates: [],
  } as unknown as PackageInfo;

  const buildPolicy = (permissions: string[]): NewPackagePolicy =>
    ({
      name: 'pkgPolicy-perms',
      namespace: 'default',
      enabled: true,
      policy_id: 'test',
      policy_ids: ['test'],
      package: { name: 'mock-package', title: 'Mock package', version: '0.0.0' },
      inputs: [],
      additional_datastreams_permissions: permissions,
    }) as unknown as NewPackagePolicy;

  const errorsFor = (permissions: string[]) =>
    validatePackagePolicy(buildPolicy(permissions), minimalPackage, deps)
      .additional_datastreams_permissions;

  // Values that must be accepted: a datastream-type prefix (logs/metrics/traces/synthetics/
  // profiles) followed by "-" and a non-empty suffix (wildcards in the suffix are allowed).
  const LEGITIMATE = [
    'logs-myapp',
    'metrics-foo-default',
    'traces-apm-default',
    'synthetics-http-default',
    'profiles-events-all',
    'logs-nginx.access-*',
    'metrics-system.cpu-*',
  ];

  // Values that must be rejected: leading wildcards, substring matches, dot-prefixed system
  // indices, and bare prefixes with no suffix. The mis-grouped alternation accepted every one.
  const REJECTED = [
    '*metrics*',
    'logs*',
    '.metrics-endpoint.metadata_united_default',
    '.kibana_alerting_cases*metrics*',
    'xxxsyntheticsxxx',
    'anything-with-metrics-in-the-middle',
    '*',
    '.*',
    'logs-',
    'metrics-',
  ];

  it.each(LEGITIMATE)('accepts legitimate datastream permission %p', (value) => {
    expect(errorsFor([value])).toBeNull();
  });

  it.each(REJECTED)('rejects out-of-scope datastream permission %p', (value) => {
    const errors = errorsFor([value]);
    expect(errors).not.toBeNull();
    expect(errors).toHaveLength(1);
  });

  it('reports every invalid value when a mix is supplied', () => {
    const errors = errorsFor(['logs-myapp', '*metrics*', 'xxxsyntheticsxxx']);
    expect(errors).toHaveLength(2);
  });
});

describe('Fleet - validationHasErrors()', () => {
  it('returns true for stream validation results with errors', () => {
    expect(
      validationHasErrors({
        vars: { foo: ['foo error'], bar: null },
      })
    ).toBe(true);
  });

  it('returns false for stream validation results with no errors', () => {
    expect(
      validationHasErrors({
        vars: { foo: null, bar: null },
      })
    ).toBe(false);
  });

  it('returns true for input validation results with errors', () => {
    expect(
      validationHasErrors({
        vars: { foo: ['foo error'], bar: null },
        streams: { stream1: { vars: { foo: null, bar: null } } },
      })
    ).toBe(true);
    expect(
      validationHasErrors({
        vars: { foo: null, bar: null },
        streams: { stream1: { vars: { foo: ['foo error'], bar: null } } },
      })
    ).toBe(true);
  });

  it('returns false for input validation results with no errors', () => {
    expect(
      validationHasErrors({
        vars: { foo: null, bar: null },
        streams: { stream1: { vars: { foo: null, bar: null } } },
      })
    ).toBe(false);
  });

  it('returns true for package policy validation results with errors', () => {
    expect(
      validationHasErrors({
        name: ['name error'],
        description: null,
        additional_datastreams_permissions: null,
        condition: null,
        namespace: null,
        inputs: {
          input1: {
            vars: { foo: null, bar: null },
            streams: { stream1: { vars: { foo: null, bar: null } } },
          },
        },
      })
    ).toBe(true);

    expect(
      validationHasErrors({
        name: null,
        description: null,
        additional_datastreams_permissions: null,
        condition: null,
        namespace: null,
        inputs: {
          input1: {
            vars: { foo: ['foo error'], bar: null },
            streams: { stream1: { vars: { foo: null, bar: null } } },
          },
        },
      })
    ).toBe(true);
    expect(
      validationHasErrors({
        name: null,
        description: null,
        additional_datastreams_permissions: null,
        condition: null,
        namespace: null,
        inputs: {
          input1: {
            vars: { foo: null, bar: null },
            streams: { stream1: { vars: { foo: ['foo error'], bar: null } } },
          },
        },
      })
    ).toBe(true);
  });

  it('returns false for package policy validation results with no errors', () => {
    expect(
      validationHasErrors({
        name: null,
        description: null,
        namespace: null,
        additional_datastreams_permissions: null,
        condition: null,
        inputs: {
          input1: {
            vars: { foo: null, bar: null },
            streams: { stream1: { vars: { foo: null, bar: null } } },
          },
        },
      })
    ).toBe(false);
  });
});

describe('Fleet - validatePackagePolicyConfig', () => {
  describe('Text', () => {
    it('should return required error message for undefined variable', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'text',
          value: undefined,
        },
        {
          name: 'myvariable',
          type: 'text',
          multi: false,
          required: true,
        },
        'myvariable',
        parse
      );

      expect(res).toEqual(['myvariable is required']);
    });

    it('should accept empty string', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'text',
          value: '',
        },
        {
          name: 'myvariable',
          type: 'text',
          multi: false,
          required: true,
        },
        'myvariable',
        parse
      );

      expect(res).toBeNull();
    });
    it('should accept blank spaces', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'text',
          value: '  ',
        },
        {
          name: 'myvariable',
          type: 'text',
          multi: false,
          required: true,
        },
        'myvariable',
        parse
      );

      expect(res).toBeNull();
    });

    it('should accept string', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'text',
          value: 'some text',
        },
        {
          name: 'myvariable',
          type: 'text',
          multi: false,
          required: true,
        },
        'myvariable',
        parse
      );

      expect(res).toBeNull();
    });
  });
  describe('Multi Text', () => {
    it('should return required error message for empty string', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'text',
          value: [''],
        },
        {
          name: 'myvariable',
          type: 'text',
          multi: true,
          required: true,
        },
        'myvariable',
        parse
      );

      expect(res).toEqual(['myvariable is required']);
    });

    it('should return required error message for blank spaces', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'text',
          value: ['value1', '  '],
        },
        {
          name: 'myvariable',
          type: 'text',
          multi: true,
          required: true,
        },
        'myvariable',
        parse
      );

      expect(res).toEqual(['myvariable is required']);
    });

    it('should accept integer', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'text',
          value: [1],
        },
        {
          name: 'myvariable',
          type: 'text',
          multi: true,
          required: true,
        },
        'myvariable',
        parse
      );

      expect(res).toBeNull();
    });
  });

  describe('Integer', () => {
    it('should return an error message for invalid integer', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'integer',
          value: 'test',
        },
        {
          name: 'myvariable',
          type: 'integer',
        },
        'myvariable',
        parse
      );

      expect(res).toEqual(['Invalid integer']);
    });

    it('should accept valid integer', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'integer',
          value: '12',
        },
        {
          name: 'myvariable',
          type: 'integer',
        },
        'myvariable',
        parse
      );

      expect(res).toBeNull();
    });

    it('should return an error message for invalid multi integers', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'integer',
          value: ['test'],
        },
        {
          name: 'myvariable',
          type: 'integer',
          multi: true,
        },
        'myvariable',
        parse
      );

      expect(res).toEqual(['Invalid integer']);
    });

    it('should accept valid multi integer', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'integer',
          value: ['12'],
        },
        {
          name: 'myvariable',
          type: 'integer',
          multi: true,
        },
        'myvariable',
        parse
      );

      expect(res).toBeNull();
    });
  });

  describe('Select', () => {
    it('should return an error message if the value is not an option value', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'select',
          value: 'c',
        },
        {
          name: 'myvariable',
          type: 'select',
          options: [
            { value: 'a', text: 'A' },
            { value: 'b', text: 'B' },
          ],
        },
        'myvariable',
        parse
      );

      expect(res).toEqual(['Invalid value for select type']);
    });

    it('should return an error message if the value is an empty string', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'select',
          value: '',
        },
        {
          name: 'myvariable',
          type: 'select',
          options: [
            { value: 'a', text: 'A' },
            { value: 'b', text: 'B' },
          ],
        },
        'myvariable',
        parse
      );

      expect(res).toEqual(['Invalid value for select type']);
    });

    it('should accept a select with a valid value', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'select',
          value: 'b',
        },
        {
          name: 'myvariable',
          type: 'select',
          options: [
            { value: 'a', text: 'A' },
            { value: 'b', text: 'B' },
          ],
        },
        'myvariable',
        parse
      );

      expect(res).toBeNull();
    });

    it('should accept a select with undefined value', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'select',
          value: undefined,
        },
        {
          name: 'myvariable',
          type: 'select',
          options: [
            { value: 'a', text: 'A' },
            { value: 'b', text: 'B' },
          ],
        },
        'myvariable',
        parse
      );

      expect(res).toBeNull();
    });
    it('should accept a secret ref id instead of a text value for a secret field', () => {
      const res = validatePackagePolicyConfig(
        {
          value: { isSecretRef: true, id: 'secret1' },
        },
        {
          name: 'secret_variable',
          type: 'text',
          secret: true,
        },
        'secret_variable',
        parse
      );

      expect(res).toBeNull();
    });
    it('should accept secret ref ids instead of a text value for a secret field', () => {
      const res = validatePackagePolicyConfig(
        {
          value: { isSecretRef: true, ids: ['secret1', 'secret2'] },
        },
        {
          name: 'secret_variable',
          type: 'text',
          multi: true,
          secret: true,
        },
        'secret_variable',
        parse
      );

      expect(res).toBeNull();
    });
    it('secret refs should always have an id or ids', () => {
      const res = validatePackagePolicyConfig(
        {
          value: { isSecretRef: true },
        },
        {
          name: 'secret_variable',
          type: 'text',
          secret: true,
        },
        'secret_variable',
        parse
      );

      expect(res).toEqual(['Secret reference is invalid, id or ids must be provided']);
    });
    it('secret ref id should be a string', () => {
      const res = validatePackagePolicyConfig(
        {
          value: { isSecretRef: true, id: 123 },
        },
        {
          name: 'secret_variable',
          type: 'text',
          secret: true,
        },
        'secret_variable',
        parse
      );

      expect(res).toEqual(['Secret reference is invalid, id must be a string']);
    });
    it('secret ref ids should all be strings', () => {
      const res = validatePackagePolicyConfig(
        {
          value: { isSecretRef: true, ids: ['someid', 123] },
        },
        {
          name: 'secret_variable',
          type: 'text',
          multi: true,
          secret: true,
        },
        'secret_variable',
        parse
      );

      expect(res).toEqual(['Secret reference is invalid, ids must be an array of strings']);
    });

    it('should accept a scalar secret ref id for a yaml secret field', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'yaml',
          value: { isSecretRef: true, id: 'secret1' },
        },
        {
          name: 'ssl.key',
          type: 'yaml',
          secret: true,
        },
        'ssl.key',
        parse
      );

      expect(res).toBeNull();
    });

    it('should accept a structured secret ref with ids and yaml for a yaml secret field', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'yaml',
          value: {
            isSecretRef: true,
            ids: ['secret1', 'secret2'],
            yaml: '{"Authorization":"$co.elastic.secret{secret1}","X-Api-Key":"$co.elastic.secret{secret2}"}',
          },
        },
        {
          name: 'check.request.headers',
          type: 'yaml',
          secret: true,
        },
        'check.request.headers',
        parse
      );

      expect(res).toBeNull();
    });

    it('should reject a secret ref whose yaml field is not a string', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'yaml',
          value: { isSecretRef: true, ids: ['secret1'], yaml: { a: 1 } },
        },
        {
          name: 'check.request.headers',
          type: 'yaml',
          secret: true,
        },
        'check.request.headers',
        parse
      );

      expect(res).toEqual(['Secret reference is invalid, yaml must be a string']);
    });

    it('should reject a secret ref with invalid yaml syntax', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'yaml',
          value: { isSecretRef: true, ids: ['secret1'], yaml: 'invalid: [yaml' },
        },
        {
          name: 'check.request.headers',
          type: 'yaml',
          secret: true,
        },
        'check.request.headers',
        parse
      );

      expect(res).toEqual(['Invalid YAML format']);
    });

    it('should reject a secret ref whose yaml references an unlisted secret id', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'yaml',
          value: {
            isSecretRef: true,
            ids: ['secret1'],
            yaml: '{"Authorization":"$co.elastic.secret{other-secret}"}',
          },
        },
        {
          name: 'check.request.headers',
          type: 'yaml',
          secret: true,
        },
        'check.request.headers',
        parse
      );

      expect(res).toEqual([
        'Secret reference is invalid, yaml references a secret id not listed in id or ids',
      ]);
    });

    it('should reject a secret ref whose yaml encodes an unlisted secret id via YAML escapes', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'yaml',
          value: {
            isSecretRef: true,
            ids: ['secret1'],
            yaml: '{"Authorization":"\\u0024co.elastic.secret{other-secret}"}',
          },
        },
        {
          name: 'check.request.headers',
          type: 'yaml',
          secret: true,
        },
        'check.request.headers',
        parse
      );

      expect(res).toEqual([
        'Secret reference is invalid, yaml references a secret id not listed in id or ids',
      ]);
    });

    it('should reject a secret ref whose yaml map key contains an unlisted secret id', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'yaml',
          value: {
            isSecretRef: true,
            ids: ['secret1'],
            yaml: '{"\\u0024co.elastic.secret{other-secret}":""}',
          },
        },
        {
          name: 'check.request.headers',
          type: 'yaml',
          secret: true,
        },
        'check.request.headers',
        parse
      );

      expect(res).toEqual([
        'Secret reference is invalid, yaml references a secret id not listed in id or ids',
      ]);
    });

    it('should reject a structured secret ref containing plaintext string leaves', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'yaml',
          value: {
            isSecretRef: true,
            ids: ['secret1'],
            yaml: '{"Authorization":"$co.elastic.secret{secret1}","X-Api-Key":"new-plaintext"}',
          },
        },
        {
          name: 'check.request.headers',
          type: 'yaml',
          secret: true,
        },
        'check.request.headers',
        parse
      );

      expect(res).toEqual([
        'Secret reference is invalid, yaml must not contain plaintext string values',
      ]);
    });

    it('should allow empty strings and non-string scalars alongside secret refs in structured yaml', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'yaml',
          value: {
            isSecretRef: true,
            ids: ['secret1'],
            yaml: '{"Authorization":"$co.elastic.secret{secret1}","X-Empty":"","X-Count":42,"flag":true}',
          },
        },
        {
          name: 'check.request.headers',
          type: 'yaml',
          secret: true,
        },
        'check.request.headers',
        parse
      );

      expect(res).toBeNull();
    });

    it('should reject a yaml secret field with more than 500 string leaves', () => {
      const manyHeaders = Object.fromEntries(
        Array.from({ length: 501 }, (_, i) => [`X-Key-${i}`, `val-${i}`])
      );
      const res = validatePackagePolicyConfig(
        {
          type: 'yaml',
          value: JSON.stringify(manyHeaders),
        },
        {
          name: 'check.request.headers',
          type: 'yaml',
          secret: true,
        },
        'check.request.headers',
        parse
      );

      expect(res).toEqual(['Exceeds maximum of 500 secret values']);
    });

    it('should reject a secret ref with yaml on a non-yaml or non-secret variable', () => {
      const nonSecretRes = validatePackagePolicyConfig(
        {
          type: 'text',
          value: {
            isSecretRef: true,
            ids: ['secret1'],
            yaml: '{"Authorization":"$co.elastic.secret{secret1}"}',
          },
        },
        {
          name: 'custom_text',
          type: 'text',
          secret: false,
        },
        'custom_text',
        parse
      );

      expect(nonSecretRes).toEqual([
        'Secret reference is invalid, yaml is only allowed for yaml secret variables',
      ]);

      const nonYamlSecretRes = validatePackagePolicyConfig(
        {
          type: 'text',
          value: {
            isSecretRef: true,
            ids: ['secret1'],
            yaml: '{"Authorization":"$co.elastic.secret{secret1}"}',
          },
        },
        {
          name: 'api_key',
          type: 'text',
          secret: true,
        },
        'api_key',
        parse
      );

      expect(nonYamlSecretRes).toEqual([
        'Secret reference is invalid, yaml is only allowed for yaml secret variables',
      ]);
    });

    it('should allow more than 500 ids on legacy non-yaml multivalue secret refs', () => {
      const manyIds = Array.from({ length: 501 }, (_, i) => `sec-${i}`);
      const res = validatePackagePolicyConfig(
        {
          type: 'text',
          value: { isSecretRef: true, ids: manyIds },
        },
        {
          name: 'tokens',
          type: 'text',
          multi: true,
          secret: true,
        },
        'tokens',
        parse
      );

      expect(res).toBeNull();
    });

    it('should reject a yaml secret ref whose yaml exceeds max serialized length', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'yaml',
          value: {
            isSecretRef: true,
            ids: ['secret1'],
            yaml: `{"${'k'.repeat(262145)}":"$co.elastic.secret{secret1}"}`,
          },
        },
        {
          name: 'check.request.headers',
          type: 'yaml',
          secret: true,
        },
        'check.request.headers',
        parse
      );

      expect(res).toEqual([
        'Secret reference is invalid, yaml exceeds maximum length of 262144 characters',
      ]);
    });

    it('should reject truthy non-boolean isSecretRef on yaml secret and non-secret variables', () => {
      const yamlSecretRes = validatePackagePolicyConfig(
        {
          type: 'yaml',
          value: {
            isSecretRef: 1,
            ids: ['secret1'],
            yaml: 'Authorization: "Bearer leaked-plaintext"\nX-Stolen: "$co.elastic.secret{victim}"\n',
          },
        },
        {
          name: 'check.request.headers',
          type: 'yaml',
          secret: true,
        },
        'check.request.headers',
        parse
      );

      expect(yamlSecretRes).not.toBeNull();

      const nonSecretRes = validatePackagePolicyConfig(
        {
          type: 'yaml',
          value: {
            isSecretRef: 1,
            ids: ['secret1'],
            yaml: 'Authorization: "$co.elastic.secret{victim}"\n',
          },
        },
        {
          name: 'custom_yaml',
          type: 'yaml',
          secret: false,
        },
        'custom_yaml',
        parse
      );

      expect(nonSecretRes).not.toBeNull();
    });

    it('should reject !!omap and !!set YAML tags inside structured secret ref yaml', () => {
      const omapRes = validatePackagePolicyConfig(
        {
          type: 'yaml',
          value: {
            isSecretRef: true,
            ids: ['secret1'],
            yaml: '!!omap\n- Authorization: "$co.elastic.secret{victim}"\n- X-Leak: "plaintext"\n',
          },
        },
        {
          name: 'check.request.headers',
          type: 'yaml',
          secret: true,
        },
        'check.request.headers',
        parse
      );

      expect(omapRes).not.toBeNull();

      const setRes = validatePackagePolicyConfig(
        {
          type: 'yaml',
          value: {
            isSecretRef: true,
            ids: ['secret1'],
            yaml: 'headers:\n  !!set\n  ? "Bearer plaintext"\n',
          },
        },
        {
          name: 'check.request.headers',
          type: 'yaml',
          secret: true,
        },
        'check.request.headers',
        parse
      );

      expect(setRes).not.toBeNull();
    });

    it('should reject structured secret ref yaml with unused listed secret ids', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'yaml',
          value: {
            isSecretRef: true,
            ids: ['secret1', 'unused-secret2'],
            yaml: 'Authorization: "$co.elastic.secret{secret1}"\n',
          },
        },
        {
          name: 'check.request.headers',
          type: 'yaml',
          secret: true,
        },
        'check.request.headers',
        parse
      );

      expect(res).not.toBeNull();
    });

    it('should reject structured secret ref yaml whose root is not a YAML map or array', () => {
      const nullRootRes = validatePackagePolicyConfig(
        {
          type: 'yaml',
          value: {
            isSecretRef: true,
            ids: ['secret1'],
            yaml: 'null',
          },
        },
        {
          name: 'check.request.headers',
          type: 'yaml',
          secret: true,
        },
        'check.request.headers',
        parse
      );

      expect(nullRootRes).not.toBeNull();

      const emptyRes = validatePackagePolicyConfig(
        {
          type: 'yaml',
          value: {
            isSecretRef: true,
            ids: ['secret1'],
            yaml: '',
          },
        },
        {
          name: 'check.request.headers',
          type: 'yaml',
          secret: true,
        },
        'check.request.headers',
        parse
      );

      expect(emptyRes).not.toBeNull();
    });

    it('should reject cyclic YAML aliases inside structured secret ref yaml', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'yaml',
          value: {
            isSecretRef: true,
            ids: ['secret1'],
            yaml: 'headers: &self\n  Authorization: "$co.elastic.secret{secret1}"\n  nested: *self\n',
          },
        },
        {
          name: 'check.request.headers',
          type: 'yaml',
          secret: true,
        },
        'check.request.headers',
        parse
      );

      expect(res).not.toBeNull();
    });
  });

  describe('Duration', () => {
    it('should validate a valid duration format', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'duration',
          value: '1h30m45s',
        },
        {
          name: 'timeout',
          type: 'duration',
        },
        'timeout',
        parse
      );

      expect(res).toEqual(null);
    });

    it('should validate a valid duration with milliseconds', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'duration',
          value: '2h15m30s500ms',
        },
        {
          name: 'timeout',
          type: 'duration',
        },
        'timeout',
        parse
      );

      expect(res).toEqual(null);
    });

    it('should validate a valid duration with a single unit', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'duration',
          value: '60s',
        },
        {
          name: 'timeout',
          type: 'duration',
        },
        'timeout',
        parse
      );

      expect(res).toEqual(null);
    });

    it('should return error for invalid duration format', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'duration',
          value: 'invalid',
        },
        {
          name: 'timeout',
          type: 'duration',
        },
        'timeout',
        parse
      );

      expect(res).toContain('Invalid duration format. Expected format like "1h30m45s"');
    });

    it('should validate duration with min_duration constraint (valid)', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'duration',
          value: '1h30m',
        },
        {
          name: 'timeout',
          type: 'duration',
          min_duration: '1h',
        },
        'timeout',
        parse
      );

      expect(res).toEqual(null);
    });

    it('should return error for duration below min_duration', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'duration',
          value: '30m',
        },
        {
          name: 'timeout',
          type: 'duration',
          min_duration: '1h',
        },
        'timeout',
        parse
      );

      expect(res).toContain('Duration is below the minimum allowed value of 1h');
    });

    it('should validate duration with max_duration constraint (valid)', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'duration',
          value: '1h30m',
        },
        {
          name: 'timeout',
          type: 'duration',
          max_duration: '2h',
        },
        'timeout',
        parse
      );

      expect(res).toEqual(null);
    });

    it('should return error for duration above max_duration', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'duration',
          value: '3h',
        },
        {
          name: 'timeout',
          type: 'duration',
          max_duration: '2h',
        },
        'timeout',
        parse
      );

      expect(res).toContain('Duration is above the maximum allowed value of 2h');
    });

    it('should validate duration with both min and max constraints (valid)', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'duration',
          value: '1h30m',
        },
        {
          name: 'timeout',
          type: 'duration',
          min_duration: '1h',
          max_duration: '2h',
        },
        'timeout',
        parse
      );

      expect(res).toEqual(null);
    });

    it('should return error for invalid min_duration specification', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'duration',
          value: '1h30m',
        },
        {
          name: 'timeout',
          type: 'duration',
          min_duration: 'invalid',
        },
        'timeout',
        parse
      );

      expect(res).toContain('Invalid min_duration specification');
    });

    it('should return error for invalid max_duration specification', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'duration',
          value: '1h30m',
        },
        {
          name: 'timeout',
          type: 'duration',
          max_duration: 'invalid',
        },
        'timeout',
        parse
      );

      expect(res).toContain('Invalid max_duration specification');
    });
  });

  describe('Dataset', () => {
    const datasetError = 'Dataset contains invalid characters';

    const validateDataset = (dataset: string) => {
      return validatePackagePolicyConfig(
        {
          type: 'text',
          value: { dataset, package: 'log' },
        },
        {
          name: 'data_stream.dataset',
          type: 'text',
        },
        'data_stream.dataset',
        parse,
        'input'
      );
    };

    it('should return an error message if the value has *', () => {
      const res = validateDataset('test*');

      expect(res).toEqual([datasetError]);
    });

    it('should return an error message if the value has uppercase letter', () => {
      const res = validateDataset('Test');

      expect(res).toEqual(['Dataset must be lowercase']);
    });

    it('should return an error message if the value has _ in the beginning', () => {
      const res = validateDataset('_test');

      expect(res).toEqual(['Dataset cannot start with an underscore or dot']);
    });

    it('should return an error message if the value has . in the beginning', () => {
      const res = validateDataset('.test');

      expect(res).toEqual(['Dataset cannot start with an underscore or dot']);
    });

    it('should not return an error message if the value is valid', () => {
      const res = validateDataset('fleet_server.test_dataset');

      expect(res).toEqual(null);
    });

    it('should not return an error message if the value is undefined', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'text',
          value: undefined,
        },
        {
          name: 'data_stream.dataset',
          type: 'text',
        },
        'data_stream.dataset',
        parse,
        'input'
      );

      expect(res).toEqual(null);
    });

    it('should return an error message for integration packages with invalid dataset', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'text',
          value: { dataset: 'Test', package: 'log' },
        },
        {
          name: 'data_stream.dataset',
          type: 'text',
        },
        'data_stream.dataset',
        parse,
        'integration'
      );

      expect(res).toEqual(['Dataset must be lowercase']);
    });

    describe('agent variable placeholders', () => {
      const validateRaw = (value: unknown, packageType: string) =>
        validatePackagePolicyConfig(
          { type: 'text', value } as any,
          { name: 'data_stream.dataset', type: 'text' },
          'data_stream.dataset',
          parse,
          packageType
        );

      it.each([
        '${env.LOGS_DATASET}',
        'logs-${env.LOGS_TARGET}',
        '${env.A}-x-${env.B}',
        '${kubernetes.namespace}',
        "${env.LOGS_DATASET|'default'}",
      ])('should skip validation for integration packages with placeholder %s', (dataset) => {
        expect(validateRaw(dataset, 'integration')).toEqual(null);
        expect(validateRaw({ dataset, package: 'kubernetes' }, 'integration')).toEqual(null);
      });

      it('should still validate integration datasets without a placeholder', () => {
        expect(validateRaw('Test', 'integration')).toEqual(['Dataset must be lowercase']);
        expect(validateRaw('logs-${env.x', 'integration')).toEqual([
          'Dataset contains invalid characters',
        ]);
      });

      it('should keep validating placeholders for input packages', () => {
        expect(validateRaw('${env.LOGS_DATASET}', 'input')).toEqual(['Dataset must be lowercase']);
      });
    });

    it('should return an error message for integration packages with hyphens in dataset', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'text',
          value: { dataset: 'gew-audit-logs', package: 'aws_logs' },
        },
        {
          name: 'data_stream.dataset',
          type: 'text',
        },
        'data_stream.dataset',
        parse,
        'integration'
      );

      expect(res).toEqual(['Dataset contains invalid characters']);
    });

    it('should not return an error message for integration packages with valid dataset', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'text',
          value: { dataset: 'aws_logs.audit', package: 'aws_logs' },
        },
        {
          name: 'data_stream.dataset',
          type: 'text',
        },
        'data_stream.dataset',
        parse,
        'integration'
      );

      expect(res).toEqual(null);
    });

    it('should not return an error message if the var is not dataset', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'text',
          value: { dataset: 'Test', package: 'log' },
        },
        {
          name: 'test_field',
          type: 'text',
        },
        'test_field',
        parse,
        'input'
      );

      expect(res).toEqual(null);
    });

    it('should return an error message if the string dataset value has special characters', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'text',
          value: 'test*',
        },
        {
          name: 'data_stream.dataset',
          type: 'text',
        },
        'data_stream.dataset',
        parse,
        'input'
      );

      expect(res).toEqual(['Dataset contains invalid characters']);
    });

    it('should return an error message if the dataset value has special characters', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'text',
          value: { dataset: 'test*', package: 'log' },
        },
        {
          name: 'data_stream.dataset',
          type: 'text',
        },
        'data_stream.dataset',
        parse,
        'input'
      );

      expect(res).toEqual(['Dataset contains invalid characters']);
    });
  });

  describe('Data stream type', () => {
    const validateDataStreamType = (type: string, packageType: string = 'input') => {
      return validatePackagePolicyConfig(
        {
          type: 'text',
          value: type,
        },
        {
          name: 'data_stream.type',
          type: 'text',
        },
        'data_stream.type',
        parse,
        packageType
      );
    };

    it('should return null for valid types', () => {
      expect(validateDataStreamType('logs')).toBeNull();
      expect(validateDataStreamType('metrics')).toBeNull();
      expect(validateDataStreamType('traces')).toBeNull();
      expect(validateDataStreamType('synthetics')).toBeNull();
      expect(validateDataStreamType('profiles')).toBeNull();
    });

    it('should return an error for the legacy profiling type', () => {
      const res = validateDataStreamType('profiling');
      expect(res).toEqual([
        'Data stream type must be one of: logs, metrics, traces, synthetics, profiles',
      ]);
    });

    it('should return an error for an unknown type', () => {
      const res = validateDataStreamType('bogus');
      expect(res).toEqual([
        'Data stream type must be one of: logs, metrics, traces, synthetics, profiles',
      ]);
    });

    it('should return null when value is undefined', () => {
      const res = validatePackagePolicyConfig(
        { type: 'text', value: undefined },
        { name: 'data_stream.type', type: 'text' },
        'data_stream.type',
        parse,
        'input'
      );
      expect(res).toBeNull();
    });

    it('should return null for non-input package type', () => {
      expect(validateDataStreamType('bogus', 'integration')).toBeNull();
    });
  });

  describe('additional_datastreams_permissions', () => {
    const basePolicy: NewPackagePolicy = {
      name: 'test-policy',
      namespace: 'default',
      enabled: true,
      policy_ids: [],
      inputs: [],
      vars: {},
    };
    const minimalPackage = {
      name: 'test-pkg',
      title: 'Test',
      version: '0.0.0',
      description: '',
      type: 'integration',
      categories: [],
      requirement: { kibana: { versions: '' }, elasticsearch: { versions: '' } },
      format_version: '',
      download: '',
      path: '',
      assets: { kibana: {} },
      status: installationStatuses.NotInstalled,
      data_streams: [],
      policy_templates: [],
    };

    it('accepts profiles-* as an additional datastreams permission', () => {
      const result = validatePackagePolicy(
        { ...basePolicy, additional_datastreams_permissions: ['profiles-generic.otel-default'] },
        minimalPackage as unknown as PackageInfo,
        deps
      );
      expect(result.additional_datastreams_permissions).toBeNull();
    });

    it('rejects profiling-* as an additional datastreams permission', () => {
      const result = validatePackagePolicy(
        { ...basePolicy, additional_datastreams_permissions: ['profiling-events-default'] },
        minimalPackage as unknown as PackageInfo,
        deps
      );
      expect(result.additional_datastreams_permissions).not.toBeNull();
      expect(result.additional_datastreams_permissions![0]).toContain('profiling-events-default');
    });
  });

  describe('URL validation', () => {
    it('should not return an error message for a valid URL', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'url',
          value: 'https://example.com',
        },
        {
          name: 'test_url',
          type: 'url',
        },
        'test_url',
        parse
      );

      expect(res).toEqual(null);
    });

    it('should not return an error message for a valid URL with port', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'url',
          value: 'https://example.com:8080',
        },
        {
          name: 'test_url',
          type: 'url',
        },
        'test_url',
        parse
      );

      expect(res).toEqual(null);
    });

    it('should not return an error message for a valid URL with userinfo', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'url',
          value: 'https://foo:bar@example.com',
        },
        {
          name: 'test_url',
          type: 'url',
        },
        'test_url',
        parse
      );

      expect(res).toEqual(null);
    });

    it('should not return an error message for a valid URL with path', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'url',
          value: 'phony://example.com/path',
        },
        {
          name: 'test_url',
          type: 'url',
        },
        'test_url',
        parse
      );

      expect(res).toEqual(null);
    });

    it('should not return an error message for a valid URL with query params', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'url',
          value: 'https://example.com/?foo=bar',
        },
        {
          name: 'test_url',
          type: 'url',
        },
        'test_url',
        parse
      );

      expect(res).toEqual(null);
    });

    it('should not return an error message for a valid URL with IPv4', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'url',
          value: 'https://192.0.2.1',
        },
        {
          name: 'test_url',
          type: 'url',
        },
        'test_url',
        parse
      );

      expect(res).toEqual(null);
    });

    it('should not return an error message for a valid URL with IPv6', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'url',
          value: 'https://[2001:db8::1]:443',
        },
        {
          name: 'test_url',
          type: 'url',
        },
        'test_url',
        parse
      );

      expect(res).toEqual(null);
    });

    it('should return an error message for an invalid URL', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'url',
          value: 'not-a-valid-url',
        },
        {
          name: 'test_url',
          type: 'url',
        },
        'test_url',
        parse
      );

      expect(res).toEqual([expect.stringContaining('Invalid URL format')]);
    });

    it('should not return an error message for a URL with allowed scheme', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'url',
          value: 'https://example.com',
        },
        {
          name: 'test_url',
          type: 'url',
          url_allowed_schemes: ['https', 'http'],
        },
        'test_url',
        parse
      );

      expect(res).toEqual(null);
    });

    it('should return an error message for a URL with disallowed scheme', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'url',
          value: 'ftp://example.com',
        },
        {
          name: 'test_url',
          type: 'url',
          url_allowed_schemes: ['https', 'http'],
        },
        'test_url',
        parse
      );

      expect(res).toEqual([expect.stringContaining('URL scheme "ftp" is not allowed')]);
    });

    it('should not validate empty URL values', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'url',
          value: '',
        },
        {
          name: 'test_url',
          type: 'url',
        },
        'test_url',
        parse
      );

      expect(res).toEqual(null);
    });

    it('should validate required URL values', () => {
      const res = validatePackagePolicyConfig(
        {
          type: 'url',
          value: undefined,
        },
        {
          name: 'test_url',
          type: 'url',
          required: true,
        },
        'test_url',
        parse
      );

      expect(res).toEqual([expect.stringContaining('is required')]);
    });
  });
});

describe('Fleet - parseDuration()', () => {
  it('correctly calculates nanoseconds for a valid duration string', () => {
    const result = parseDuration('1h30m45s500ms');

    const expectedNs =
      3_600_000_000_000 + // 1 hour
      1_800_000_000_000 + // 30 minutes
      45_000_000_000 + // 45 seconds
      500_000_000; // 500 milliseconds

    expect(result.isValid).toBe(true);
    expect(result.valueNs).toBe(expectedNs);
    expect(result.errors).toHaveLength(0);
  });

  it('produces an error when given an invalid duration', () => {
    // Test with an invalid duration format
    const result = parseDuration('invalid');

    expect(result.isValid).toBe(false);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain('Invalid duration format');
  });
});

describe('Fleet - validatePackagePolicy with var_groups', () => {
  const packageInfoWithVarGroups: PackageInfo = {
    name: 'test_package',
    version: '1.0.0',
    title: 'Test Package',
    description: 'Test package with var_groups',
    type: 'integration',
    format_version: '3.0.0',
    owner: { github: 'elastic/integrations', type: 'elastic' },
    categories: ['custom'],
    status: installationStatuses.NotInstalled,
    assets: { kibana: {} },
    data_streams: [],
    policy_templates: [],
    vars: [
      { name: 'api_key', type: 'password', title: 'API Key' },
      { name: 'api_url', type: 'text', title: 'API URL' },
      { name: 'client_id', type: 'text', title: 'Client ID' },
      { name: 'client_secret', type: 'password', title: 'Client Secret' },
      { name: 'proxy_url', type: 'text', title: 'Proxy URL' },
    ],
    var_groups: [
      {
        name: 'auth_method',
        title: 'Authentication',
        selector_title: 'Select method',
        required: true,
        options: [
          {
            name: 'api_key',
            title: 'API Key',
            vars: ['api_key', 'api_url'],
          },
          {
            name: 'oauth',
            title: 'OAuth',
            vars: ['client_id', 'client_secret'],
          },
        ],
      },
    ],
  } as unknown as PackageInfo;

  const basePackagePolicy: NewPackagePolicy = {
    name: 'test-policy',
    namespace: 'default',
    description: '',
    policy_ids: ['policy-1'],
    enabled: true,
    inputs: [],
    vars: {
      api_key: { type: 'password', value: '' },
      api_url: { type: 'text', value: '' },
      client_id: { type: 'text', value: '' },
      client_secret: { type: 'password', value: '' },
      proxy_url: { type: 'text', value: '' },
    },
    var_group_selections: { auth_method: 'api_key' },
  };

  it('should validate vars in selected var_group option as required when var_group.required is true', () => {
    const policyWithUndefinedApiKey = {
      ...basePackagePolicy,
      vars: {
        ...basePackagePolicy.vars,
        api_key: { type: 'password', value: undefined }, // Undefined - should be invalid
        api_url: { type: 'text', value: undefined }, // Undefined - should be invalid
      },
      var_group_selections: { auth_method: 'api_key' },
    };

    const result = validatePackagePolicy(policyWithUndefinedApiKey, packageInfoWithVarGroups, deps);

    // api_key and api_url should have validation errors because they're required by var_group
    expect(result.vars?.api_key).toEqual([expect.stringContaining('is required')]);
    expect(result.vars?.api_url).toEqual([expect.stringContaining('is required')]);
  });

  it('should allow empty strings for var_group required vars (same as regular required vars)', () => {
    const policyWithEmptyApiKey = {
      ...basePackagePolicy,
      vars: {
        ...basePackagePolicy.vars,
        api_key: { type: 'password', value: '' }, // Empty string is allowed
        api_url: { type: 'text', value: '' }, // Empty string is allowed
      },
      var_group_selections: { auth_method: 'api_key' },
    };

    const result = validatePackagePolicy(policyWithEmptyApiKey, packageInfoWithVarGroups, deps);

    // Empty strings are allowed for var_group required vars (same as regular required vars)
    expect(result.vars?.api_key).toBeNull();
    expect(result.vars?.api_url).toBeNull();
  });

  it('should not validate vars outside selected var_group option', () => {
    const policyWithApiKeySelected = {
      ...basePackagePolicy,
      vars: {
        ...basePackagePolicy.vars,
        api_key: { type: 'password', value: 'my-api-key' },
        api_url: { type: 'text', value: 'https://api.example.com' },
        client_id: { type: 'text', value: '' }, // Empty but not in selected option
        client_secret: { type: 'password', value: '' }, // Empty but not in selected option
      },
      var_group_selections: { auth_method: 'api_key' },
    };

    const result = validatePackagePolicy(policyWithApiKeySelected, packageInfoWithVarGroups, deps);

    // api_key and api_url have values, should be valid (null)
    expect(result.vars?.api_key).toBeNull();
    expect(result.vars?.api_url).toBeNull();
    // client_id and client_secret are not in selected option, should be skipped (null)
    expect(result.vars?.client_id).toBeNull();
    expect(result.vars?.client_secret).toBeNull();
  });

  it('should validate oauth vars when oauth option is selected', () => {
    const policyWithOAuthSelected = {
      ...basePackagePolicy,
      vars: {
        ...basePackagePolicy.vars,
        api_key: { type: 'password', value: '' }, // Not in selected option
        api_url: { type: 'text', value: '' }, // Not in selected option
        client_id: { type: 'text', value: undefined }, // In selected option - should be required
        client_secret: { type: 'password', value: undefined }, // In selected option - should be required
      },
      var_group_selections: { auth_method: 'oauth' },
    };

    const result = validatePackagePolicy(policyWithOAuthSelected, packageInfoWithVarGroups, deps);

    // api_key and api_url are not in selected option, should be skipped
    expect(result.vars?.api_key).toBeNull();
    expect(result.vars?.api_url).toBeNull();
    // client_id and client_secret are in selected option and undefined, should be invalid
    expect(result.vars?.client_id).toEqual([expect.stringContaining('is required')]);
    expect(result.vars?.client_secret).toEqual([expect.stringContaining('is required')]);
  });

  it('should always validate vars not controlled by any var_group', () => {
    const packageInfoWithRequiredNonGroupVar: PackageInfo = {
      ...packageInfoWithVarGroups,
      vars: [
        ...packageInfoWithVarGroups.vars!,
        { name: 'required_var', type: 'text', title: 'Required Var', required: true },
      ],
    } as unknown as PackageInfo;

    // Test with undefined value - should fail required validation
    const policyWithMissingRequiredVar = {
      ...basePackagePolicy,
      vars: {
        ...basePackagePolicy.vars,
        api_key: { type: 'password', value: 'my-key' },
        api_url: { type: 'text', value: 'https://api.example.com' },
        required_var: { type: 'text', value: undefined }, // Required by varDef, value is undefined
      },
      var_group_selections: { auth_method: 'api_key' },
    };

    const result = validatePackagePolicy(
      policyWithMissingRequiredVar,
      packageInfoWithRequiredNonGroupVar,
      deps
    );

    // required_var is not controlled by var_group but has required: true and undefined value
    expect(result.vars?.required_var).toEqual([expect.stringContaining('is required')]);
  });

  it('should allow empty strings for regular required vars (not required by var_group)', () => {
    const packageInfoWithRequiredNonGroupVar: PackageInfo = {
      ...packageInfoWithVarGroups,
      vars: [
        ...packageInfoWithVarGroups.vars!,
        { name: 'required_var', type: 'text', title: 'Required Var', required: true },
      ],
    } as unknown as PackageInfo;

    // Note: Empty strings are allowed for regular required vars in Fleet
    // Only undefined values trigger required validation error
    const policyWithEmptyRequiredVar = {
      ...basePackagePolicy,
      vars: {
        ...basePackagePolicy.vars,
        api_key: { type: 'password', value: 'my-key' },
        api_url: { type: 'text', value: 'https://api.example.com' },
        required_var: { type: 'text', value: '' }, // Required by varDef but empty string is OK
      },
      var_group_selections: { auth_method: 'api_key' },
    };

    const result = validatePackagePolicy(
      policyWithEmptyRequiredVar,
      packageInfoWithRequiredNonGroupVar,
      deps
    );

    // Empty strings are allowed for regular required vars
    expect(result.vars?.required_var).toBeNull();
  });

  it('should pass validation when all required var_group vars have values', () => {
    const validPolicy = {
      ...basePackagePolicy,
      vars: {
        ...basePackagePolicy.vars,
        api_key: { type: 'password', value: 'my-api-key' },
        api_url: { type: 'text', value: 'https://api.example.com' },
      },
      var_group_selections: { auth_method: 'api_key' },
    };

    const result = validatePackagePolicy(validPolicy, packageInfoWithVarGroups, deps);

    expect(result.vars?.api_key).toBeNull();
    expect(result.vars?.api_url).toBeNull();
    expect(validationHasErrors(result)).toBe(false);
  });

  it('should infer the OAuth option from populated vars when no package selection is stored', () => {
    // Same inference as the stream-level P2 case: a policy created before
    // var_groups existed (or via the simplified API) carries values for one
    // option but no stored selection — validation must follow the populated
    // vars instead of the first option.
    const policyWithoutSelections = {
      ...basePackagePolicy,
      vars: {
        ...basePackagePolicy.vars,
        api_key: { type: 'password', value: '' },
        api_url: { type: 'text', value: '' },
        client_id: { type: 'text', value: 'my-client-id' },
        client_secret: { type: 'password', value: 'my-client-secret' },
      },
      var_group_selections: undefined,
    };

    const result = validatePackagePolicy(policyWithoutSelections, packageInfoWithVarGroups, deps);

    expect(result.vars?.api_key).toBeNull();
    expect(result.vars?.api_url).toBeNull();
    expect(result.vars?.client_id).toBeNull();
    expect(result.vars?.client_secret).toBeNull();
    expect(validationHasErrors(result)).toBe(false);
  });

  it('should not invent a default option for a package-level var_group with no selection and no evidence', () => {
    // Before this PR a policy with var_groups and no stored
    // var_group_selections had all group-controlled vars skipped. The
    // first-visible fallback must not change that for package-level groups:
    // API-created policies (e.g. Cloud Security Posture) and upgrades of
    // pre-var_group policies saved fine with empty vars, and
    // updatePackageInputs validates during upgrade before doUpgrade infers
    // and persists selections, so an invented default could 400 them.
    // With no populated vars there is nothing to infer from, so nothing is
    // treated as required. The vars are undefined (not empty strings, which
    // pass required validation by design) so the invented default in the
    // previous round would have failed this policy.
    const policyWithoutSelections = {
      ...basePackagePolicy,
      vars: {
        api_key: { type: 'password', value: undefined },
        api_url: { type: 'text', value: undefined },
        client_id: { type: 'text', value: undefined },
        client_secret: { type: 'password', value: undefined },
        proxy_url: { type: 'text', value: '' },
      },
      var_group_selections: undefined,
    };

    const result = validatePackagePolicy(policyWithoutSelections, packageInfoWithVarGroups, deps);

    expect(result.vars?.api_key).toBeNull();
    expect(result.vars?.api_url).toBeNull();
    expect(result.vars?.client_id).toBeNull();
    expect(result.vars?.client_secret).toBeNull();
    expect(validationHasErrors(result)).toBe(false);
  });

  it('should treat a stored package-level selection naming no existing option as missing', () => {
    // A stored selection that names a removed/renamed option must not be
    // authoritative — otherwise controlled vars are skipped and
    // requiredness is bypassed. With no evidence to infer from, the group
    // is left unselected (same as no stored selection for package-level
    // groups).
    const policyWithStaleSelection = {
      ...basePackagePolicy,
      var_group_selections: { auth_method: 'saml' },
    };

    const result = validatePackagePolicy(policyWithStaleSelection, packageInfoWithVarGroups, deps);

    expect(result.vars?.api_key).toBeNull();
    expect(result.vars?.api_url).toBeNull();
    expect(result.vars?.client_id).toBeNull();
    expect(result.vars?.client_secret).toBeNull();
    expect(validationHasErrors(result)).toBe(false);
  });

  it('should infer the option from populated vars instead of trusting a stale stored selection', () => {
    // Same stale selection, but the populated vars identify the OAuth option:
    // the missing client_secret must then be required, not skipped.
    const policyWithStaleSelection = {
      ...basePackagePolicy,
      vars: {
        ...basePackagePolicy.vars,
        api_key: { type: 'password', value: '' },
        api_url: { type: 'text', value: '' },
        client_id: { type: 'text', value: 'my-client-id' },
        client_secret: { type: 'password', value: undefined },
      },
      var_group_selections: { auth_method: 'saml' },
    };

    const result = validatePackagePolicy(policyWithStaleSelection, packageInfoWithVarGroups, deps);

    expect(result.vars?.api_key).toBeNull();
    expect(result.vars?.api_url).toBeNull();
    expect(result.vars?.client_id).toBeNull();
    expect(result.vars?.client_secret).toEqual([expect.stringContaining('is required')]);
    expect(validationHasErrors(result)).toBe(true);
  });
});

describe('Fleet - validatePackagePolicy with stream-level var_groups', () => {
  // Mirrors the aws_mq@2.3.0 log-group selector (elastic/integrations#22304):
  // stream-level var_group `log_group_source`, required, first option Log Group ARN.
  const logGroupSourceGroup = {
    name: 'log_group_source',
    required: true,
    title: 'Log group',
    selector_title: 'Identify the log group by',
    options: [
      { name: 'log_group_arn', title: 'Log Group ARN', vars: ['log_group_arn'] },
      {
        name: 'log_group_name',
        title: 'Log Group Name',
        vars: ['log_group_name', 'region_name'],
      },
      {
        name: 'log_group_name_prefix',
        title: 'Log Group Name Prefix',
        vars: ['log_group_name_prefix', 'region_name'],
      },
    ],
  };

  const streamVarDefs = [
    { name: 'log_group_arn', type: 'text', title: 'Log Group ARN' },
    { name: 'log_group_name', type: 'text', title: 'Log Group Name' },
    {
      name: 'log_group_name_prefix',
      type: 'text',
      title: 'Log Group Name Prefix',
    },
    { name: 'region_name', type: 'text', title: 'Region Name' },
  ];

  const awsMqStream = {
    input: 'aws-cloudwatch',
    title: 'ActiveMQ general logs',
    enabled: true,
    vars: streamVarDefs,
    var_groups: [logGroupSourceGroup],
  };

  const packageInfoWithStreamVarGroups: PackageInfo = {
    name: 'aws_mq',
    version: '2.3.0',
    title: 'Amazon MQ',
    description: 'Test package with stream-level var_groups',
    type: 'integration',
    format_version: '3.6.0',
    owner: { github: 'elastic/integrations', type: 'elastic' },
    categories: ['aws'],
    status: installationStatuses.NotInstalled,
    assets: { kibana: {} },
    data_streams: [
      {
        dataset: 'aws_mq.activemq_general_logs',
        type: 'logs',
        streams: [awsMqStream],
      },
    ],
    policy_templates: [
      {
        name: 'aws_mq',
        title: 'Amazon MQ',
        inputs: [{ type: 'aws-cloudwatch', title: 'AWS CloudWatch', vars: [] }],
      },
    ],
    vars: [],
  } as unknown as PackageInfo;

  const emptyStreamVars = (): Record<string, { type: string; value: unknown }> => ({
    log_group_arn: { type: 'text', value: undefined },
    log_group_name: { type: 'text', value: undefined },
    log_group_name_prefix: { type: 'text', value: undefined },
    region_name: { type: 'text', value: undefined },
  });

  const makePolicy = (
    streamVars: Record<string, { type: string; value: unknown }>,
    streamSelections?: Record<string, string>,
    supportsAgentless?: boolean
  ): NewPackagePolicy =>
    ({
      name: 'aws-mq-1',
      namespace: 'default',
      description: '',
      policy_ids: ['policy-1'],
      enabled: true,
      ...(supportsAgentless !== undefined ? { supports_agentless: supportsAgentless } : {}),
      inputs: [
        {
          type: 'aws-cloudwatch',
          policy_template: 'aws_mq',
          enabled: true,
          streams: [
            {
              data_stream: { dataset: 'aws_mq.activemq_general_logs', type: 'logs' },
              enabled: true,
              vars: streamVars,
              ...(streamSelections ? { var_group_selections: streamSelections } : {}),
            },
          ],
        },
      ],
      vars: {},
    }) as unknown as NewPackagePolicy;

  const streamVarsOf = (result: ReturnType<typeof validatePackagePolicy>) =>
    result.inputs?.['aws-cloudwatch']?.streams?.['aws_mq.activemq_general_logs']?.vars;

  it('should require the default option var when no stream selection is stored', () => {
    // A fresh policy whose stream section was never expanded has no stored
    // var_group_selections, yet the form displays the default (Log Group
    // ARN) selection — validation must require the ARN instead of treating
    // nothing as required.
    const result = validatePackagePolicy(
      makePolicy(emptyStreamVars()),
      packageInfoWithStreamVarGroups,
      deps
    );

    expect(streamVarsOf(result)?.log_group_arn).toEqual([expect.stringContaining('is required')]);
    expect(validationHasErrors(result)).toBe(true);
  });

  it('should require the selected option var when the selection is stored', () => {
    const result = validatePackagePolicy(
      makePolicy(emptyStreamVars(), { log_group_source: 'log_group_arn' }),
      packageInfoWithStreamVarGroups,
      deps
    );

    expect(streamVarsOf(result)?.log_group_arn).toEqual([expect.stringContaining('is required')]);
    expect(validationHasErrors(result)).toBe(true);
  });

  it('should allow empty strings for stream var_group required vars (same as package-level)', () => {
    // Empty strings still pass required validation by design; the
    // switch-back case is fixed at the clear layer instead, by unsetting
    // deselected vars rather than empty-stringing them.
    const vars = emptyStreamVars();
    vars.log_group_arn = { type: 'text', value: '' };
    const result = validatePackagePolicy(
      makePolicy(vars, { log_group_source: 'log_group_arn' }),
      packageInfoWithStreamVarGroups,
      deps
    );

    expect(streamVarsOf(result)?.log_group_arn).toBeNull();
  });

  it('should require both vars of the Name option and skip the ARN var', () => {
    const result = validatePackagePolicy(
      makePolicy(emptyStreamVars(), { log_group_source: 'log_group_name' }),
      packageInfoWithStreamVarGroups,
      deps
    );

    const vars = streamVarsOf(result);
    expect(vars?.log_group_name).toEqual([expect.stringContaining('is required')]);
    expect(vars?.region_name).toEqual([expect.stringContaining('is required')]);
    expect(vars?.log_group_arn).toBeNull();
    expect(validationHasErrors(result)).toBe(true);
  });

  it('should pass validation when the selected option vars have values', () => {
    const vars = emptyStreamVars();
    vars.log_group_name = { type: 'text', value: 'my-group' };
    vars.region_name = { type: 'text', value: 'us-east-1' };
    const result = validatePackagePolicy(
      makePolicy(vars, { log_group_source: 'log_group_name' }),
      packageInfoWithStreamVarGroups,
      deps
    );

    expect(streamVarsOf(result)?.log_group_name).toBeNull();
    expect(streamVarsOf(result)?.region_name).toBeNull();
    expect(validationHasErrors(result)).toBe(false);
  });

  it('should not invent requiredness for a non-required var_group without selections', () => {
    const packageInfoWithOptionalGroup: PackageInfo = {
      ...packageInfoWithStreamVarGroups,
      data_streams: [
        {
          dataset: 'aws_mq.activemq_general_logs',
          type: 'logs',
          streams: [
            {
              ...awsMqStream,
              var_groups: [{ ...logGroupSourceGroup, required: false }],
            },
          ],
        },
      ],
    } as unknown as PackageInfo;

    const result = validatePackagePolicy(
      makePolicy(emptyStreamVars()),
      packageInfoWithOptionalGroup,
      deps
    );

    expect(streamVarsOf(result)?.log_group_arn).toBeNull();
    expect(validationHasErrors(result)).toBe(false);
  });

  it('should follow the first visible option when options[0] is hidden in default mode', () => {
    // The form defaults to the first *visible* option after
    // hide_in_deployment_modes filtering, so when options[0] (Log Group
    // ARN) is hidden in default mode, validation must require the Name
    // option's vars instead of the ARN.
    const groupWithHiddenFirstOption = {
      ...logGroupSourceGroup,
      options: [
        {
          name: 'log_group_arn',
          title: 'Log Group ARN',
          vars: ['log_group_arn'],
          hide_in_deployment_modes: ['default'],
        },
        {
          name: 'log_group_name',
          title: 'Log Group Name',
          vars: ['log_group_name', 'region_name'],
        },
        {
          name: 'log_group_name_prefix',
          title: 'Log Group Name Prefix',
          vars: ['log_group_name_prefix', 'region_name'],
        },
      ],
    };
    const packageInfoWithHiddenFirstOption: PackageInfo = {
      ...packageInfoWithStreamVarGroups,
      data_streams: [
        {
          dataset: 'aws_mq.activemq_general_logs',
          type: 'logs',
          streams: [
            {
              ...awsMqStream,
              var_groups: [groupWithHiddenFirstOption],
            },
          ],
        },
      ],
    } as unknown as PackageInfo;

    const result = validatePackagePolicy(
      makePolicy(emptyStreamVars()),
      packageInfoWithHiddenFirstOption,
      deps
    );

    const vars = streamVarsOf(result);
    expect(vars?.log_group_arn).toBeNull();
    expect(vars?.log_group_name).toEqual([expect.stringContaining('is required')]);
    expect(vars?.region_name).toEqual([expect.stringContaining('is required')]);
    expect(validationHasErrors(result)).toBe(true);
  });

  it('should keep options[0] as the default in agentless mode when it is only hidden in default mode', () => {
    const groupWithHiddenFirstOption = {
      ...logGroupSourceGroup,
      options: [
        {
          name: 'log_group_arn',
          title: 'Log Group ARN',
          vars: ['log_group_arn'],
          hide_in_deployment_modes: ['default'],
        },
        {
          name: 'log_group_name',
          title: 'Log Group Name',
          vars: ['log_group_name', 'region_name'],
        },
      ],
    };
    const packageInfoWithHiddenFirstOption: PackageInfo = {
      ...packageInfoWithStreamVarGroups,
      data_streams: [
        {
          dataset: 'aws_mq.activemq_general_logs',
          type: 'logs',
          streams: [
            {
              ...awsMqStream,
              var_groups: [groupWithHiddenFirstOption],
            },
          ],
        },
      ],
    } as unknown as PackageInfo;

    const result = validatePackagePolicy(
      makePolicy(emptyStreamVars(), undefined, true),
      packageInfoWithHiddenFirstOption,
      deps
    );

    const vars = streamVarsOf(result);
    expect(vars?.log_group_arn).toEqual([expect.stringContaining('is required')]);
    expect(vars?.log_group_name).toBeNull();
    expect(validationHasErrors(result)).toBe(true);
  });

  it('should infer the Name option from populated vars when no stream selection is stored', () => {
    // A valid simplified-API request carrying log_group_name + region_name
    // but no var_group_selections must not be rejected with "Log Group ARN
    // is required." — the populated vars identify the intended option.
    const vars = emptyStreamVars();
    vars.log_group_name = { type: 'text', value: 'my-group' };
    vars.region_name = { type: 'text', value: 'us-east-1' };
    const result = validatePackagePolicy(makePolicy(vars), packageInfoWithStreamVarGroups, deps);

    const out = streamVarsOf(result);
    expect(out?.log_group_arn).toBeNull();
    expect(out?.log_group_name).toBeNull();
    expect(out?.region_name).toBeNull();
    expect(validationHasErrors(result)).toBe(false);
  });

  it('should infer the Name option and require its missing vars when only some are populated', () => {
    const vars = emptyStreamVars();
    vars.log_group_name = { type: 'text', value: 'my-group' };
    const result = validatePackagePolicy(makePolicy(vars), packageInfoWithStreamVarGroups, deps);

    const out = streamVarsOf(result);
    expect(out?.log_group_arn).toBeNull();
    expect(out?.log_group_name).toBeNull();
    expect(out?.region_name).toEqual([expect.stringContaining('is required')]);
    expect(validationHasErrors(result)).toBe(true);
  });

  it('should infer the ARN option from a populated ARN var when no stream selection is stored', () => {
    const vars = emptyStreamVars();
    vars.log_group_arn = { type: 'text', value: 'arn:aws:logs:us-east-1:123:log-group:g' };
    const result = validatePackagePolicy(makePolicy(vars), packageInfoWithStreamVarGroups, deps);

    const out = streamVarsOf(result);
    expect(out?.log_group_arn).toBeNull();
    expect(out?.log_group_name).toBeNull();
    expect(out?.region_name).toBeNull();
    expect(validationHasErrors(result)).toBe(false);
  });

  it('should treat a stored stream selection naming no existing option as missing', () => {
    // A stored selection that names a removed/renamed option must not be
    // authoritative — otherwise controlled vars are skipped and
    // requiredness is bypassed. With empty vars there is nothing to infer
    // from, so the stream-level first-visible fallback applies and the ARN
    // (the default option) is required.
    const result = validatePackagePolicy(
      makePolicy(emptyStreamVars(), { log_group_source: 'not_a_real_option' }),
      packageInfoWithStreamVarGroups,
      deps
    );

    const out = streamVarsOf(result);
    expect(out?.log_group_arn).toEqual([expect.stringContaining('is required')]);
    expect(out?.log_group_name).toBeNull();
    expect(validationHasErrors(result)).toBe(true);
  });

  it('should infer the Name option from populated vars instead of trusting a stale stored selection', () => {
    const vars = emptyStreamVars();
    vars.log_group_name = { type: 'text', value: 'my-group' };
    vars.region_name = { type: 'text', value: 'us-east-1' };
    const result = validatePackagePolicy(
      makePolicy(vars, { log_group_source: 'not_a_real_option' }),
      packageInfoWithStreamVarGroups,
      deps
    );

    const out = streamVarsOf(result);
    expect(out?.log_group_arn).toBeNull();
    expect(out?.log_group_name).toBeNull();
    expect(out?.region_name).toBeNull();
    expect(validationHasErrors(result)).toBe(false);
  });

  it('should not infer an option hidden in the policy deployment mode', () => {
    // Inference must only consider options visible in the deployment mode,
    // like the form does. Here the Name option is hidden in default mode,
    // so its populated vars must not make validation check it — the
    // stream-level first-visible fallback (Log Group ARN) applies instead.
    const groupWithHiddenNameOption = {
      ...logGroupSourceGroup,
      options: [
        { name: 'log_group_arn', title: 'Log Group ARN', vars: ['log_group_arn'] },
        {
          name: 'log_group_name',
          title: 'Log Group Name',
          vars: ['log_group_name', 'region_name'],
          hide_in_deployment_modes: ['default'],
        },
        {
          name: 'log_group_name_prefix',
          title: 'Log Group Name Prefix',
          vars: ['log_group_name_prefix', 'region_name'],
        },
      ],
    };
    const packageInfoWithHiddenNameOption: PackageInfo = {
      ...packageInfoWithStreamVarGroups,
      data_streams: [
        {
          dataset: 'aws_mq.activemq_general_logs',
          type: 'logs',
          streams: [
            {
              ...awsMqStream,
              var_groups: [groupWithHiddenNameOption],
            },
          ],
        },
      ],
    } as unknown as PackageInfo;

    // Only log_group_name is populated (region_name is shared with the Prefix
    // option, so populating it would evidence Prefix too and mask the check).
    const vars = emptyStreamVars();
    vars.log_group_name = { type: 'text', value: 'my-group' };
    const result = validatePackagePolicy(makePolicy(vars), packageInfoWithHiddenNameOption, deps);

    const out = streamVarsOf(result);
    expect(out?.log_group_arn).toEqual([expect.stringContaining('is required')]);
    expect(out?.log_group_name).toBeNull();
    expect(out?.region_name).toBeNull();
    expect(validationHasErrors(result)).toBe(true);
  });
});
