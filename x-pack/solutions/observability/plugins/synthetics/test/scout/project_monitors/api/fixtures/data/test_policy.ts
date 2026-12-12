/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import expect from 'expect';
import { omit, sortBy } from 'lodash';
import type { PackagePolicy, PackagePolicyConfigRecord } from '@kbn/fleet-plugin/common';
import { DEFAULT_SYNTHETICS_VERSION } from '../../../../common/services/synthetics_private_location_api_service';
import { commonVars } from './test_project_monitor_policy';

interface PolicyProps {
  name?: string;
  id: string;
  configId?: string;
  projectId?: string;
  location: { name?: string; id?: string };
  namespace?: string;
  isTLSEnabled?: boolean;
  proxyUrl?: string;
  params?: Record<string, any>;
  isBrowser?: boolean;
  spaceId?: string;
  kibanaUrl?: string;
}

export const getTestSyntheticsPolicy = (props: PolicyProps): PackagePolicy => {
  const { namespace, spaceId } = props;
  return {
    id: '2bfd7da0-22ed-11ed-8c6b-09a2d21dfbc3-27337270-22ed-11ed-8c6b-09a2d21dfbc3-default',
    version: 'WzE2MjYsMV0=',
    name: 'test-monitor-name-Test private location 0-default',
    namespace: namespace ?? 'testnamespace',
    spaceIds: [spaceId ?? 'default'],
    package: {
      name: 'synthetics',
      title: 'Elastic Synthetics',
      version: DEFAULT_SYNTHETICS_VERSION,
    },
    enabled: true,
    policy_id: '5347cd10-0368-11ed-8df7-a7424c6f5167',
    policy_ids: ['5347cd10-0368-11ed-8df7-a7424c6f5167'],
    inputs: [
      getHttpInput(props),
      {
        type: 'synthetics/tcp',
        policy_template: 'synthetics',
        enabled: false,
        streams: [
          {
            enabled: false,
            data_stream: {
              type: 'synthetics',
              dataset: 'tcp',
            },
            vars: {
              __ui: { type: 'yaml' },
              enabled: { value: true, type: 'bool' },
              type: { value: 'tcp', type: 'text' },
              name: { type: 'text' },
              schedule: { value: '"@every 3m"', type: 'text' },
              hosts: { type: 'text' },
              'service.name': { type: 'text' },
              timeout: { type: 'text' },
              proxy_url: { type: 'text' },
              processors: { type: 'yaml' },
              proxy_use_local_resolver: { value: false, type: 'bool' },
              tags: { type: 'yaml' },
              'check.send': { type: 'text' },
              'check.receive': { type: 'text' },
              'ssl.certificate_authorities': { type: 'yaml' },
              'ssl.certificate': { type: 'yaml' },
              'ssl.key': { type: 'yaml' },
              'ssl.key_passphrase': { type: 'text' },
              'ssl.verification_mode': { type: 'text' },
              'ssl.supported_protocols': { type: 'yaml' },
              location_name: { value: 'Fleet managed', type: 'text' },
              id: { type: 'text' },
              origin: { type: 'text' },
              ipv4: { type: 'bool', value: true },
              ipv6: { type: 'bool', value: true },
              mode: { type: 'text' },
            },
            id: 'synthetics/tcp-tcp-2bfd7da0-22ed-11ed-8c6b-09a2d21dfbc3-27337270-22ed-11ed-8c6b-09a2d21dfbc3-default',
          },
        ],
      },
      {
        type: 'synthetics/icmp',
        policy_template: 'synthetics',
        enabled: false,
        streams: [
          {
            enabled: false,
            data_stream: {
              type: 'synthetics',
              dataset: 'icmp',
            },
            vars: {
              __ui: { type: 'yaml' },
              enabled: { value: true, type: 'bool' },
              type: { value: 'icmp', type: 'text' },
              name: { type: 'text' },
              schedule: { value: '"@every 3m"', type: 'text' },
              wait: { value: '1s', type: 'text' },
              hosts: { type: 'text' },
              'service.name': { type: 'text' },
              timeout: { type: 'text' },
              tags: { type: 'yaml' },
              location_name: { value: 'Fleet managed', type: 'text' },
              id: { type: 'text' },
              origin: { type: 'text' },
              ipv4: { type: 'bool', value: true },
              ipv6: { type: 'bool', value: true },
              mode: { type: 'text' },
            },
            id: 'synthetics/icmp-icmp-2bfd7da0-22ed-11ed-8c6b-09a2d21dfbc3-27337270-22ed-11ed-8c6b-09a2d21dfbc3-default',
          },
        ],
      },
      getBrowserInput(props),
    ],
    is_managed: true,
    revision: 1,
    created_at: '2022-08-23T14:09:17.176Z',
    created_by: 'system',
    updated_at: '2022-08-23T14:09:17.176Z',
    updated_by: 'system',
  };
};

export const getHttpInput = ({
  projectId,
  id,
  location,
  proxyUrl,
  isTLSEnabled,
  isBrowser,
  spaceId,
  kibanaUrl,
  name = 'check if title is present-Test private location 0',
}: PolicyProps) => {
  const enabled = !isBrowser;
  const baseVars: PackagePolicyConfigRecord = {
    __ui: { type: 'yaml' },
    enabled: { value: true, type: 'bool' },
    type: { value: 'http', type: 'text' },
    name: { type: 'text' },
    schedule: { value: '"@every 3m"', type: 'text' },
    urls: { type: 'text' },
    'service.name': { type: 'text' },
    timeout: { type: 'text' },
    max_redirects: { type: 'integer' },
    proxy_url: { type: 'text' },
    processors: { type: 'yaml' },
    proxy_headers: { type: 'yaml' },
    tags: { type: 'yaml' },
    username: { type: 'text' },
    password: { type: 'password' },
    // synthetics package 1.12.0+ (elastic/integrations#21116)
    kerberos: { type: 'text' },
    ntlm: { type: 'text' },
    'response.include_headers': { type: 'bool' },
    'response.include_body': { type: 'text' },
    'response.include_body_max_bytes': { type: 'text' },
    'check.request.method': { type: 'text' },
    'check.request.headers': { type: 'yaml' },
    'check.request.body': { type: 'yaml' },
    'check.response.status': { type: 'yaml' },
    'check.response.headers': { type: 'yaml' },
    'check.response.body.positive': { type: 'yaml' },
    'check.response.body.negative': { type: 'yaml' },
    'check.response.json': { type: 'yaml' },
    'ssl.certificate_authorities': { type: 'yaml' },
    'ssl.certificate': { type: 'yaml' },
    'ssl.key': { type: 'yaml' },
    'ssl.key_passphrase': { type: 'text' },
    'ssl.verification_mode': { type: 'text' },
    'ssl.supported_protocols': { type: 'yaml' },
    location_id: { value: 'fleet_managed', type: 'text' },
    location_name: { value: 'Fleet managed', type: 'text' },
    ...commonVars,
    id: { type: 'text' },
    origin: { type: 'text' },
    ipv4: { type: 'bool', value: true },
    ipv6: { type: 'bool', value: true },
    mode: { type: 'text' },
  };

  const enabledVars = {
    __ui: {
      value: `{"is_tls_enabled":${isTLSEnabled || false}}`,
      type: 'yaml',
    },
    enabled: { value: true, type: 'bool' },
    type: { value: 'http', type: 'text' },
    name: { value: JSON.stringify(name), type: 'text' },
    schedule: { value: '"@every 5m"', type: 'text' },
    urls: { value: '"https://nextjs-test-synthetics.vercel.app/api/users"', type: 'text' },
    'service.name': { value: null, type: 'text' },
    timeout: { value: '180s', type: 'text' },
    max_redirects: { value: '3', type: 'integer' },
    processors: {
      type: 'yaml',
      value: JSON.stringify([
        {
          add_fields: {
            fields: {
              'monitor.fleet_managed': true,
              config_id: id,
              ...(projectId
                ? { 'monitor.project.name': projectId, 'monitor.project.id': projectId }
                : {}),
              'monitor.interval': 300,
              meta: { space_id: spaceId ?? 'default' },
              ...(kibanaUrl ? { kibanaUrl } : {}),
            },
            target: '',
          },
        },
      ]),
    },
    proxy_url: { value: proxyUrl ?? '"http://proxy.com"', type: 'text' },
    proxy_headers: { value: null, type: 'yaml' },
    tags: { value: '["tag1","tag2"]', type: 'yaml' },
    username: { value: '"test-username"', type: 'text' },
    password: { value: '"test"', type: 'password' },
    // synthetics package 1.12.0+ (elastic/integrations#21116)
    kerberos: { value: null, type: 'text' },
    ntlm: { value: null, type: 'text' },
    'response.include_headers': { value: true, type: 'bool' },
    'response.include_body': { value: 'never', type: 'text' },
    'response.include_body_max_bytes': { value: '1024', type: 'text' },
    'check.request.method': { value: '', type: 'text' },
    'check.request.headers': {
      value: '{"sampleHeader":"sampleHeaderValue"}',
      type: 'yaml',
    },
    'check.request.body': { value: '"testValue"', type: 'yaml' },
    'check.response.status': { value: '["200","201"]', type: 'yaml' },
    'check.response.headers': { value: null, type: 'yaml' },
    'check.response.body.positive': { value: null, type: 'yaml' },
    'check.response.body.negative': { value: null, type: 'yaml' },
    'check.response.json': { value: null, type: 'yaml' },
    'ssl.certificate_authorities': {
      value: isTLSEnabled ? '"t.string"' : null,
      type: 'yaml',
    },
    'ssl.certificate': { value: isTLSEnabled ? '"t.string"' : null, type: 'yaml' },
    'ssl.key': { value: isTLSEnabled ? '"t.string"' : null, type: 'yaml' },
    'ssl.key_passphrase': { value: isTLSEnabled ? 't.string' : null, type: 'text' },
    'ssl.verification_mode': { value: isTLSEnabled ? 'certificate' : null, type: 'text' },
    'ssl.supported_protocols': {
      value: isTLSEnabled ? '["TLSv1.1","TLSv1.2"]' : null,
      type: 'yaml',
    },
    location_id: {
      type: 'text',
      value: location.id ?? 'aaa3c150-f94d-11ed-9895-d36d5472fafd',
    },
    location_name: {
      value: JSON.stringify(location.name) ?? '"Test private location 0"',
      type: 'text',
    },
    ...commonVars,
    id: { value: JSON.stringify(id), type: 'text' },
    origin: { value: projectId ? 'project' : 'ui', type: 'text' },
    ipv4: { type: 'bool', value: true },
    ipv6: { type: 'bool', value: true },
    mode: { type: 'text', value: 'any' },
  };

  const compiledHttpStream = {
    __ui: {
      is_tls_enabled: isTLSEnabled || false,
    },
    type: 'http',
    name,
    id,
    origin: projectId ? 'project' : 'ui',
    enabled: true,
    urls: 'https://nextjs-test-synthetics.vercel.app/api/users',
    schedule: '@every 5m',
    timeout: '180s',
    max_redirects: 3,
    max_attempts: 2,
    proxy_url: proxyUrl ?? 'http://proxy.com',
    tags: ['tag1', 'tag2'],
    username: 'test-username',
    password: 'test',
    'run_from.geo.name': location?.name ?? 'Test private location 0',
    'run_from.id': location?.id ?? 'Test private location 0',
    'response.include_headers': true,
    'response.include_body': 'never',
    'response.include_body_max_bytes': 1024,
    'check.request.method': null,
    'check.request.headers': { sampleHeader: 'sampleHeaderValue' },
    'check.request.body': 'testValue',
    'check.response.status': ['200', '201'],
    ipv4: true,
    ipv6: true,
    mode: 'any',
    ...(isTLSEnabled
      ? {
          'ssl.certificate': 't.string',
          'ssl.certificate_authorities': 't.string',
          'ssl.key': 't.string',
          'ssl.key_passphrase': 't.string',
          'ssl.verification_mode': 'certificate',
          'ssl.supported_protocols': ['TLSv1.1', 'TLSv1.2'],
        }
      : {}),
    processors: [
      {
        add_fields: {
          fields: {
            'monitor.fleet_managed': true,
            config_id: id,
            ...(projectId
              ? { 'monitor.project.name': projectId, 'monitor.project.id': projectId }
              : {}),
            'monitor.interval': 300,
            meta: {
              space_id: spaceId ?? 'default',
            },
            ...(kibanaUrl ? { kibanaUrl } : {}),
          },
          target: '',
        },
      },
    ],
    maintenance_windows: null,
  };

  return {
    type: 'synthetics/http',
    policy_template: 'synthetics',
    enabled,
    streams: [
      {
        enabled,
        data_stream: {
          type: 'synthetics',
          dataset: 'http',
          ...(enabled
            ? {
                elasticsearch: {
                  privileges: {
                    indices: ['auto_configure', 'create_doc', 'read'],
                  },
                },
              }
            : {}),
        },
        vars: enabled ? enabledVars : baseVars,
        id: 'synthetics/http-http-2bfd7da0-22ed-11ed-8c6b-09a2d21dfbc3-27337270-22ed-11ed-8c6b-09a2d21dfbc3-default',
        ...(enabled ? { compiled_stream: compiledHttpStream } : {}),
      },
    ],
  };
};

export const getBrowserInput = ({ id, params, isBrowser }: PolicyProps) => {
  const compiledBrowser = isBrowser
    ? {
        __ui: {
          script_source: { is_generated_script: false, file_name: '' },
          is_tls_enabled: false,
        },
        type: 'browser',
        name: 'Test HTTP Monitor 03',
        id,
        origin: 'ui',
        'run_from.id': 'Test private location 0',
        'run_from.geo.name': 'Test private location 0',
        enabled: true,
        schedule: '@every 3m',
        timeout: '30s',
        throttling: { download: 5, upload: 3, latency: 20 },
        tags: ['cookie-test', 'browser'],
        'source.inline.script':
          'step("Visit /users api route", async () => {\\n  const response = await page.goto(\'https://nextjs-test-synthetics.vercel.app/api/users\');\\n  expect(response.status()).toEqual(200);\\n});',
        ...(params ? { params } : {}),
        screenshots: 'on',
        processors: [
          {
            add_fields: {
              target: '',
              fields: {
                'monitor.fleet_managed': true,
                config_id: id,
              },
            },
          },
        ],
      }
    : {
        __ui: null,
        type: 'browser',
        name: null,
        enabled: true,
        schedule: '@every 3m',
        'run_from.id': 'Fleet managed',
        'run_from.geo.name': 'Fleet managed',
        timeout: null,
        throttling: null,
        processors: [{ add_fields: { target: '', fields: { 'monitor.fleet_managed': true } } }],
      };

  const browserVars = isBrowser
    ? {
        __ui: {
          value:
            '{"script_source":{"is_generated_script":false,"file_name":""},"is_tls_enabled":false}',
          type: 'yaml',
        },
        enabled: { value: true, type: 'bool' },
        type: { value: 'browser', type: 'text' },
        name: { value: 'Test HTTP Monitor 03', type: 'text' },
        schedule: { value: '"@every 3m"', type: 'text' },
        'service.name': { value: '', type: 'text' },
        timeout: { value: '30s', type: 'text' },
        tags: { value: '["cookie-test","browser"]', type: 'yaml' },
        'source.zip_url.url': { type: 'text' },
        'source.zip_url.username': { type: 'text' },
        'source.zip_url.folder': { type: 'text' },
        'source.zip_url.password': { type: 'password' },
        'source.inline.script': {
          value:
            '"step(\\"Visit /users api route\\", async () => {\\\\n  const response = await page.goto(\'https://nextjs-test-synthetics.vercel.app/api/users\');\\\\n  expect(response.status()).toEqual(200);\\\\n});"',
          type: 'yaml',
        },
        'source.project.content': { value: '', type: 'text' },
        params: { value: params ? JSON.stringify(params) : '', type: 'yaml' },
        playwright_options: { value: '', type: 'yaml' },
        screenshots: { value: 'on', type: 'text' },
        synthetics_args: { value: null, type: 'text' },
        ignore_https_errors: { value: false, type: 'bool' },
        certificate_error_spki_allowlist: { value: null, type: 'yaml' },
        'throttling.config': {
          value: JSON.stringify({ download: 5, upload: 3, latency: 20 }),
          type: 'text',
        },
        'filter_journeys.tags': { value: null, type: 'yaml' },
        'filter_journeys.match': { value: null, type: 'text' },
        'source.zip_url.ssl.certificate_authorities': { type: 'yaml' },
        'source.zip_url.ssl.certificate': { type: 'yaml' },
        'source.zip_url.ssl.key': { type: 'yaml' },
        'source.zip_url.ssl.key_passphrase': { type: 'text' },
        'source.zip_url.ssl.verification_mode': { type: 'text' },
        'source.zip_url.ssl.supported_protocols': { type: 'yaml' },
        'source.zip_url.proxy_url': { type: 'text' },
        location_id: {
          type: 'text',
          value: 'fleet_managed',
        },
        location_name: { value: 'Test private location 0', type: 'text' },
        id: { value: id, type: 'text' },
        origin: { value: 'ui', type: 'text' },
      }
    : {
        __ui: { type: 'yaml' },
        enabled: { value: true, type: 'bool' },
        type: { value: 'browser', type: 'text' },
        name: { type: 'text' },
        schedule: { value: '"@every 3m"', type: 'text' },
        'service.name': { type: 'text' },
        timeout: { type: 'text' },
        tags: { type: 'yaml' },
        'source.zip_url.url': { type: 'text' },
        'source.zip_url.username': { type: 'text' },
        'source.zip_url.folder': { type: 'text' },
        'source.zip_url.password': { type: 'password' },
        'source.inline.script': { type: 'yaml' },
        'source.project.content': { type: 'text' },
        params: { type: 'yaml' },
        playwright_options: { type: 'yaml' },
        screenshots: { type: 'text' },
        synthetics_args: { type: 'text' },
        ignore_https_errors: { type: 'bool' },
        certificate_error_spki_allowlist: { type: 'yaml' },
        'throttling.config': { type: 'text' },
        'filter_journeys.tags': { type: 'yaml' },
        'filter_journeys.match': { type: 'text' },
        'source.zip_url.ssl.certificate_authorities': { type: 'yaml' },
        'source.zip_url.ssl.certificate': { type: 'yaml' },
        'source.zip_url.ssl.key': { type: 'yaml' },
        'source.zip_url.ssl.key_passphrase': { type: 'text' },
        'source.zip_url.ssl.verification_mode': { type: 'text' },
        'source.zip_url.ssl.supported_protocols': { type: 'yaml' },
        'source.zip_url.proxy_url': { type: 'text' },
        location_name: { value: 'Fleet managed', type: 'text' },
        location_id: { value: 'Fleet managed', type: 'text' },
        id: { type: 'text' },
        origin: { type: 'text' },
      };

  return {
    type: 'synthetics/browser',
    policy_template: 'synthetics',
    enabled: Boolean(isBrowser),
    streams: [
      {
        enabled: true,
        data_stream: getDataStream('browser'),
        vars: browserVars,
        id: 'synthetics/browser-browser-2bfd7da0-22ed-11ed-8c6b-09a2d21dfbc3-27337270-22ed-11ed-8c6b-09a2d21dfbc3-default',
        compiled_stream: compiledBrowser,
      },
      {
        enabled: true,
        data_stream: getDataStream('browser.network'),
        id: 'synthetics/browser-browser.network-2bfd7da0-22ed-11ed-8c6b-09a2d21dfbc3-27337270-22ed-11ed-8c6b-09a2d21dfbc3-default',
        compiled_stream: {
          processors: [{ add_fields: { target: '', fields: { 'monitor.fleet_managed': true } } }],
        },
      },
      {
        enabled: true,
        data_stream: getDataStream('browser.screenshot'),
        id: 'synthetics/browser-browser.screenshot-2bfd7da0-22ed-11ed-8c6b-09a2d21dfbc3-27337270-22ed-11ed-8c6b-09a2d21dfbc3-default',
        compiled_stream: {
          processors: [{ add_fields: { target: '', fields: { 'monitor.fleet_managed': true } } }],
        },
      },
    ],
  };
};

export const getDataStream = (dataset: string) => ({
  dataset,
  type: 'synthetics',
  elasticsearch: {
    privileges: {
      indices: ['auto_configure', 'create_doc', 'read'],
    },
  },
});

export const omitIds = (policy: PackagePolicy) => {
  policy.inputs = sortBy(policy.inputs, 'type');

  policy.inputs.forEach((input) => {
    input.id = '';
    input.streams = sortBy(input.streams, 'data_stream.dataset');
    input.streams.forEach((stream) => {
      stream.id = '';
    });
  });

  return omit(policy, ignoreTestFields);
};

// Fields the `synthetics` Fleet package's agent-stream templates only emit in
// `compiled_stream` when they hold a non-default (truthy) value, guarded with
// `{{#if}}`. Older package versions always emitted them (as their falsy
// default), so drop them wherever they're falsy on both sides being compared -
// that way `comparePolicies` doesn't depend on which package version rendered
// the policy.
const OMITTED_WHEN_FALSY_FIELDS = [
  '__ui',
  'timeout',
  'max_redirects',
  'response.include_body',
  'check.request.method',
  'proxy_use_local_resolver',
  'wait',
];

// `secret_stores` was added in synthetics package 1.13.0 (elastic/integrations#20440).
// Present (usually empty) on 1.13.0+ package templates and absent on older ones — drop empty
// values so golden fixtures work against either package version.
const OPTIONAL_EMPTY_PACKAGE_VARS = ['secret_stores'] as const;

// Synthetics 1.14.0 (elastic/integrations#22804) switched these vars to `type: yaml` and
// marked sensitive monitor vars `secret: true`. Normalize both so golden fixtures stay green
// across 1.13.0 and 1.14.0+.
const YAML_UPGRADED_PACKAGE_VARS = new Set(['username', 'password', 'check.send', 'check.receive']);

const SECRET_PACKAGE_VARS = new Set([
  'username',
  'password',
  'kerberos',
  'ntlm',
  'check.request.body',
  'check.response.json',
  'check.send',
  'check.receive',
  'ssl.key',
  'ssl.key_passphrase',
  'source.inline.script',
  'source.project.content',
]);

interface FleetSecretRef {
  isSecretRef: true;
  id?: string;
  ids?: string[];
  yaml?: string;
}

const SECRET_PLACEHOLDER_RE = /^\$co\.elastic\.secret\{([^}]+)\}$/;

const isFleetSecretRef = (value: unknown): value is FleetSecretRef =>
  value != null &&
  typeof value === 'object' &&
  (value as { isSecretRef?: unknown }).isSecretRef === true;

const assertStructuredSecretCompiledValue = (
  actual: unknown,
  expected: unknown,
  allowedIds: ReadonlySet<string>
): void => {
  if (typeof expected === 'string' && expected.length > 0) {
    expect(typeof actual).toBe('string');
    const match = SECRET_PLACEHOLDER_RE.exec(actual as string);
    expect(match).not.toBeNull();
    expect(allowedIds.has(match?.[1] ?? '')).toBe(true);
    return;
  }
  if (Array.isArray(expected)) {
    expect(Array.isArray(actual)).toBe(true);
    expect(actual as unknown[]).toHaveLength(expected.length);
    expected.forEach((item, idx) => {
      assertStructuredSecretCompiledValue((actual as unknown[])[idx], item, allowedIds);
    });
    return;
  }
  if (expected != null && typeof expected === 'object') {
    expect(actual != null && typeof actual === 'object' && !Array.isArray(actual)).toBe(true);
    const actualObj = actual as Record<string, unknown>;
    const expectedObj = expected as Record<string, unknown>;
    expect(Object.keys(actualObj).sort()).toStrictEqual(Object.keys(expectedObj).sort());
    Object.keys(expectedObj).forEach((k) => {
      assertStructuredSecretCompiledValue(actualObj[k], expectedObj[k], allowedIds);
    });
    return;
  }
  expect(actual).toStrictEqual(expected);
};

const isEmptyPackageVar = (entry: unknown): boolean => {
  if (entry == null || typeof entry !== 'object') {
    return true;
  }
  const value = (entry as { value?: unknown }).value;
  return value == null || value === '';
};

const normalizeCompiledStreamDefaults = (compiledStream: Record<string, unknown>) => {
  // `enabled` is guarded with `{{#unless}}`: omitted only when true (the
  // Heartbeat default); a disabled monitor still emits an explicit `false`.
  if (!('enabled' in compiledStream)) {
    compiledStream.enabled = true;
  }
  for (const field of OMITTED_WHEN_FALSY_FIELDS) {
    if (field in compiledStream && !compiledStream[field]) {
      delete compiledStream[field];
    }
  }
};

const normalizeOptionalPackageVars = (vars: Record<string, unknown> | undefined) => {
  if (!vars) {
    return;
  }
  for (const key of OPTIONAL_EMPTY_PACKAGE_VARS) {
    if (!(key in vars) || isEmptyPackageVar(vars[key])) {
      delete vars[key];
    }
  }
  for (const key of YAML_UPGRADED_PACKAGE_VARS) {
    const entry = vars[key];
    if (entry != null && typeof entry === 'object' && 'type' in entry) {
      (entry as { type: string }).type = 'yaml';
    }
  }
};

const normalizeSecretVarsForStreamPair = (
  actualStream: {
    vars?: Record<string, { value?: unknown; type?: string }>;
    compiled_stream?: Record<string, unknown>;
  },
  expectedStream: {
    vars?: Record<string, { value?: unknown; type?: string }>;
    compiled_stream?: Record<string, unknown>;
  },
  collectedSecretIds: Set<string>
): void => {
  const actualVars = actualStream.vars;
  const expectedVars = expectedStream.vars;
  if (!actualVars || !expectedVars) {
    return;
  }

  for (const key of SECRET_PACKAGE_VARS) {
    const actualEntry = actualVars[key];
    if (!actualEntry || !isFleetSecretRef(actualEntry.value)) {
      continue;
    }

    const expectedEntry = expectedVars[key];
    expect(expectedEntry).toBeDefined();
    expect(isEmptyPackageVar(expectedEntry)).toBe(false);
    if (!expectedEntry) {
      continue;
    }

    const ref = actualEntry.value;
    const actualCompiled = actualStream.compiled_stream;
    const expectedCompiled = expectedStream.compiled_stream;

    if (typeof ref.id === 'string' && ref.id.length > 0) {
      collectedSecretIds.add(ref.id);
      if (actualCompiled && expectedCompiled && key in actualCompiled && key in expectedCompiled) {
        expect(actualCompiled[key]).toBe(`$co.elastic.secret{${ref.id}}`);
        actualCompiled[key] = '<secret-ref>';
        expectedCompiled[key] = '<secret-ref>';
      }
    } else if (Array.isArray(ref.ids) && ref.ids.length > 0 && typeof ref.yaml === 'string') {
      ref.ids.forEach((id) => {
        expect(typeof id).toBe('string');
        expect(id.length).toBeGreaterThan(0);
        collectedSecretIds.add(id);
      });
      if (actualCompiled && expectedCompiled && key in actualCompiled && key in expectedCompiled) {
        assertStructuredSecretCompiledValue(
          actualCompiled[key],
          expectedCompiled[key],
          new Set(ref.ids)
        );
        actualCompiled[key] = '<structured-secret-ref>';
        expectedCompiled[key] = '<structured-secret-ref>';
      }
    } else {
      throw new Error(`Unexpected Fleet secret ref shape for var "${key}": ${JSON.stringify(ref)}`);
    }

    actualEntry.value = '<secret-ref>';
    expectedEntry.value = '<secret-ref>';
  }
};

export const comparePolicies = (aPolicy: PackagePolicy | undefined, bPolicy: PackagePolicy) => {
  if (!aPolicy) {
    throw new Error('comparePolicies: expected a defined package policy but received undefined');
  }
  const a = omitIds(aPolicy);
  const b = omitIds(bPolicy);

  // The Synthetics app persists only the single active (enabled) input and drops the disabled ones,
  // while the expected fixture still describes the full package template. Compare the actual inputs
  // against just the fixture's enabled input(s) so the stripped policy is validated end-to-end.
  const actualInputs = a.inputs ?? [];
  const expectedInputs = sortBy(
    (b.inputs ?? []).filter((input) => input.enabled),
    'type'
  );

  [...actualInputs, ...expectedInputs].forEach((input) => {
    input.streams?.forEach((stream) => {
      if (stream.compiled_stream) {
        normalizeCompiledStreamDefaults(stream.compiled_stream as Record<string, unknown>);
      }
      normalizeOptionalPackageVars(stream.vars as Record<string, unknown> | undefined);
    });
  });

  const collectedSecretIds = new Set<string>();
  actualInputs.forEach((actualInput, inputIdx) => {
    const expectedInput = expectedInputs[inputIdx];
    if (!expectedInput || actualInput.type !== expectedInput.type) {
      return;
    }
    actualInput.streams?.forEach((actualStream, streamIdx) => {
      const expectedStream = expectedInput.streams?.[streamIdx];
      if (
        !expectedStream ||
        actualStream.data_stream?.dataset !== expectedStream.data_stream?.dataset
      ) {
        return;
      }
      normalizeSecretVarsForStreamPair(
        actualStream as {
          vars?: Record<string, { value?: unknown; type?: string }>;
          compiled_stream?: Record<string, unknown>;
        },
        expectedStream as {
          vars?: Record<string, { value?: unknown; type?: string }>;
          compiled_stream?: Record<string, unknown>;
        },
        collectedSecretIds
      );
    });
  });

  expect(actualInputs).toStrictEqual(expectedInputs);

  // delete inputs to compare rest of policy
  delete a.inputs;
  delete b.inputs;

  // delete package  to compare rest of policy
  delete a.package;
  delete b.package;

  if (collectedSecretIds.size > 0) {
    const actualSecretIds = (a.secret_references ?? []).map((ref) => ref.id).sort();
    expect(actualSecretIds).toStrictEqual([...collectedSecretIds].sort());
    delete a.secret_references;
    delete b.secret_references;
  }

  expect(a).toStrictEqual(b);
};

export const ignoreTestFields = [
  'id',
  'name',
  'created_at',
  'created_by',
  'updated_at',
  'updated_by',
  'policy_id',
  'policy_ids',
  'version',
  'revision',
];
