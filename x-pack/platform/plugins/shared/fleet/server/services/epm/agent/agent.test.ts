/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import { securityMock } from '@kbn/security-plugin/server/mocks';

import type { Logger } from '@kbn/core/server';

import { appContextService } from '../..';

import { compileTemplate, mergeCompiledTemplates } from './agent';

jest.mock('../../app_context');

const mockedAppContextService = appContextService as jest.Mocked<typeof appContextService>;
mockedAppContextService.getSecuritySetup.mockImplementation(() => ({
  ...securityMock.createSetup(),
}));

let mockedLogger: jest.Mocked<Logger>;

function getMockedMetaVariable() {
  return {
    package: {
      name: 'test-package',
      title: 'Test Package',
      version: '1.0.0',
    },
    stream: {
      id: 'stream-id',
      data_stream: {
        dataset: 'dataset.name',
        type: 'logs',
      },
    },
    input: {
      id: 'input-id',
    },
    agent: {
      version: '9.3.0',
    },
  };
}

describe('compileTemplate', () => {
  beforeEach(() => {
    mockedLogger = loggerMock.create();
    mockedAppContextService.getLogger.mockReturnValue(mockedLogger);
  });

  it('should work', () => {
    const streamTemplate = `
input: log
paths:
{{#each paths}}
  - {{this}}
{{/each}}
exclude_files: [".gz$"]
processors:
  - add_locale: ~
password: {{password}}
{{#if password}}
hidden_password: {{password}}
{{/if}}
{{#if optional_field}}
optional_field: {{optional_field}}
{{/if}}
foo: {{bar}}
some_text_field: {{should_be_text}}
multi_text_field:
{{#each multi_text}}
  - !!str {{this}}
{{/each}}
      `;
    const vars = {
      paths: { value: ['/usr/local/var/log/nginx/access.log'] },
      password: { type: 'password', value: '' },
      optional_field: { type: 'text', value: undefined },
      bar: { type: 'text', value: 'bar' },
      should_be_text: { type: 'text', value: 'textvalue' },
      multi_text: { type: 'text', value: ['1234', 'foo', 'bar'] },
    };

    const output = compileTemplate(vars, getMockedMetaVariable(), streamTemplate);
    expect(output).toEqual({
      input: 'log',
      paths: ['/usr/local/var/log/nginx/access.log'],
      exclude_files: ['.gz$'],
      processors: [{ add_locale: null }],
      password: '',
      foo: 'bar',
      some_text_field: 'textvalue',
      multi_text_field: ['1234', 'foo', 'bar'],
    });
  });

  it('should preserve date-like text values as strings instead of coercing to a Date', () => {
    // https://github.com/elastic/kibana/issues/273220
    const streamTemplate = `api_version: {{api_version}}\n`;
    const vars = {
      api_version: { type: 'text', value: '2024-03-02' },
    };
    const output = compileTemplate(vars, getMockedMetaVariable(), streamTemplate);
    expect(output).toEqual({ api_version: '2024-03-02' });
  });

  it('should support yaml values', () => {
    const streamTemplate = `
input: redis/metrics
metricsets: ["key"]
test: null
password: {{password}}
{{custom}}
custom: {{ custom }}
{{#if key.patterns}}
key.patterns: {{key.patterns}}
{{/if}}
{{#if emptyfield}}
emptyfield: {{emptyfield}}
{{/if}}
{{#if nullfield}}
nullfield: {{nullfield}}
{{/if}}
{{ testEmpty }}
      `;
    const vars = {
      'key.patterns': {
        type: 'yaml',
        value: `
        - limit: 20
          pattern: '*'
        `,
      },
      custom: {
        type: 'yaml',
        value: `
foo: bar
        `,
      },
      password: { type: 'password', value: '' },
      emptyfield: { type: 'yaml', value: '' },
      nullfield: { type: 'yaml' },
    };

    const output = compileTemplate(vars, getMockedMetaVariable(), streamTemplate);
    expect(output).toEqual({
      input: 'redis/metrics',
      metricsets: ['key'],
      test: null,
      'key.patterns': [
        {
          limit: 20,
          pattern: '*',
        },
      ],
      password: '',
      foo: 'bar',
      custom: { foo: 'bar' },
    });
  });

  describe('contains blocks', () => {
    const streamTemplate = `
input: log
paths:
{{#each paths}}
  - {{this}}
{{/each}}
exclude_files: [".gz$"]
tags:
{{#each tags}}
  - {{this}}
{{/each}}
{{#contains "forwarded" tags}}
publisher_pipeline.disable_host: true
{{/contains}}
processors:
  - add_locale: ~
password: {{password}}
{{#if password}}
hidden_password: {{password}}
{{/if}}
      `;
    const streamTemplateWithString = `
{{#if (contains ".pcap" file)}}
pcap: true
{{else}}
pcap: false
{{/if}}
      `;

    it('should support when a value is not contained in the array', () => {
      const vars = {
        paths: { value: ['/usr/local/var/log/nginx/access.log'] },
        password: { type: 'password', value: '' },
        tags: { value: ['foo', 'bar', 'forwarded'] },
      };

      const output = compileTemplate(vars, getMockedMetaVariable(), streamTemplate);
      expect(output).toEqual({
        input: 'log',
        paths: ['/usr/local/var/log/nginx/access.log'],
        exclude_files: ['.gz$'],
        processors: [{ add_locale: null }],
        password: '',
        'publisher_pipeline.disable_host': true,
        tags: ['foo', 'bar', 'forwarded'],
      });
    });

    it('should support when a value is contained in the array', () => {
      const vars = {
        paths: { value: ['/usr/local/var/log/nginx/access.log'] },
        password: { type: 'password', value: '' },
        tags: { value: ['foo', 'bar'] },
      };

      const output = compileTemplate(vars, getMockedMetaVariable(), streamTemplate);
      expect(output).toEqual({
        input: 'log',
        paths: ['/usr/local/var/log/nginx/access.log'],
        exclude_files: ['.gz$'],
        processors: [{ add_locale: null }],
        password: '',
        tags: ['foo', 'bar'],
      });
    });

    it('should support strings', () => {
      const vars = {
        file: { value: 'foo.pcap' },
      };

      const output = compileTemplate(vars, getMockedMetaVariable(), streamTemplateWithString);
      expect(output).toEqual({
        pcap: true,
      });
    });

    it('should support strings with no match', () => {
      const vars = {
        file: { value: 'file' },
      };

      const output = compileTemplate(vars, getMockedMetaVariable(), streamTemplateWithString);
      expect(output).toEqual({
        pcap: false,
      });
    });
  });

  describe('escape_string helper', () => {
    const streamTemplate = `
input: log
password: {{escape_string password}}
      `;

    const streamTemplateWithNewlinesAndEscapes = `
input: log
text_var: {{escape_string text_var}}
      `;

    it('should wrap in single quotes and escape any single quotes in the string', () => {
      const vars = {
        password: { type: 'password', value: "ab'c'" },
      };

      const output = compileTemplate(vars, getMockedMetaVariable(), streamTemplate);
      expect(output).toEqual({
        input: 'log',
        password: "ab'c'",
      });
    });

    it('should preserve double quotes inside escape_string values without corrupting surrounding YAML', () => {
      // Regression: https://github.com/elastic/kibana/issues/279388
      // escape_string wraps single-line values in YAML single quotes: 'user"name'
      // The newline-collapse regex was incorrectly treating the `"` inside the
      // single-quoted scalar as a double-quote delimiter, matching across lines
      // and collapsing subsequent YAML keys onto one line.
      const template = `
username: {{escape_string username}}
password: {{escape_string password}}
interval: 24h
`;
      const vars = {
        username: { type: 'text', value: 'user"name' },
        password: { type: 'password', value: 'p@ss"word' },
      };
      const output = compileTemplate(vars, getMockedMetaVariable(), template);
      expect(output).toEqual({
        username: 'user"name',
        password: 'p@ss"word',
        interval: '24h',
      });
    });

    it('should respect new lines and literal escapes', () => {
      const vars = {
        text_var: {
          type: 'text',
          value: `This is a text with
New lines and\\n escaped values.`,
        },
      };

      const output = compileTemplate(
        vars,
        getMockedMetaVariable(),
        streamTemplateWithNewlinesAndEscapes
      );
      expect(output).toEqual({
        input: 'log',
        text_var: `This is a text with
New lines and\\n escaped values.`,
      });
    });
  });

  describe('escape_multiline_string helper', () => {
    it('should escape new lines', () => {
      const streamTemplate = `
      input: log
      multiline_text: "{{escape_multiline_string multiline_text}}"
            `;

      const vars = {
        multiline_text: {
          type: 'textarea',
          value: `This is a text with
New lines and\n escaped values.`,
        },
      };

      const output = compileTemplate(vars, getMockedMetaVariable(), streamTemplate);
      expect(output).toEqual({
        input: 'log',
        multiline_text: `This is a text with
New lines and
escaped values.`,
      });
    });

    it('should escape single quotes', () => {
      const streamTemplate = `
      input: log
      multiline_text: "{{escape_multiline_string multiline_text}}"
            `;

      const vars = {
        multiline_text: {
          type: 'textarea',
          value: `This is a multiline text with
'escaped values.'`,
        },
      };

      const output = compileTemplate(vars, getMockedMetaVariable(), streamTemplate);
      expect(output).toEqual({
        input: 'log',
        multiline_text: `This is a multiline text with
''escaped values.''`,
      });
    });

    it('should allow concatenation of multiline strings', () => {
      const streamTemplate = `
input: log
multiline_text: "{{escape_multiline_string multiline_text}}{{escape_multiline_string "
This is a concatenated text
with new lines"}}"
      `;

      const vars = {
        multiline_text: {
          type: 'textarea',
          value: `This is a text with
New lines and\nescaped values.`,
        },
      };

      const output = compileTemplate(vars, getMockedMetaVariable(), streamTemplate);
      expect(output).toEqual({
        input: 'log',
        multiline_text: `This is a text with
New lines and
escaped values.
This is a concatenated text
with new lines`,
      });
    });
  });

  describe('to_json helper', () => {
    const streamTemplate = `
input: log
json_var: {{to_json json_var}}
      `;

    const streamTemplateWithNewYaml = `
input: log
yaml_var: {{to_json yaml_var}}
      `;

    it('should parse a json string into a json object', () => {
      const vars = {
        json_var: { type: 'text', value: `{"foo":["bar","bazz"]}` },
      };

      const output = compileTemplate(vars, getMockedMetaVariable(), streamTemplate);
      expect(output).toEqual({
        input: 'log',
        json_var: {
          foo: ['bar', 'bazz'],
        },
      });
    });

    it('should parse a yaml string into a json object', () => {
      const vars = {
        yaml_var: {
          type: 'yaml',
          value: `foo:
  bar:
    - a
    - b`,
        },
      };

      const output = compileTemplate(vars, getMockedMetaVariable(), streamTemplateWithNewYaml);
      expect(output).toEqual({
        input: 'log',
        yaml_var: {
          foo: {
            bar: ['a', 'b'],
          },
        },
      });
    });
  });

  it('should support optional yaml values at root level', () => {
    const streamTemplate = `
input: logs
{{custom}}
    `;
    const vars = {
      custom: {
        type: 'yaml',
        value: null,
      },
    };

    const output = compileTemplate(vars, getMockedMetaVariable(), streamTemplate);
    expect(output).toEqual({
      input: 'logs',
    });
  });

  const rerouteConfigVars = {
    reroute_config: {
      type: 'yaml',
      value: `
- if:
    and:
      - not.has_fields: _conf.dataset
      - regexp.message: "devid=\\"?FG"
  then:
    - add_fields:
        target: ''
        fields:
          _conf.dataset: "fortinet_fortigate.log"
- if:
    and:
      - not.has_fields: _conf.dataset
      - regexp.message: " CheckPoint [0-9]+ - "
  then:
    - add_fields:
        target: ''
        fields:
          _conf.dataset: "checkpoint.firewall"
          _conf.tz_offset: "UTC"
      `,
    },
  };

  it('should handle deeply nested yaml values without producing compact mappings', () => {
    const streamTemplate = `
input: udp
host: "0.0.0.0:9515"
reroute_config: {{reroute_config}}
    `;

    const output = compileTemplate(rerouteConfigVars, getMockedMetaVariable(), streamTemplate);
    expect(output).toEqual({
      input: 'udp',
      host: '0.0.0.0:9515',
      reroute_config: [
        {
          if: {
            and: [{ 'not.has_fields': '_conf.dataset' }, { 'regexp.message': 'devid="?FG' }],
          },
          then: [
            {
              add_fields: {
                target: '',
                fields: { '_conf.dataset': 'fortinet_fortigate.log' },
              },
            },
          ],
        },
        {
          if: {
            and: [
              { 'not.has_fields': '_conf.dataset' },
              { 'regexp.message': ' CheckPoint [0-9]+ - ' },
            ],
          },
          then: [
            {
              add_fields: {
                target: '',
                fields: {
                  '_conf.dataset': 'checkpoint.firewall',
                  '_conf.tz_offset': 'UTC',
                },
              },
            },
          ],
        },
      ],
    });
  });

  it('should handle root-level yaml variables with values containing double quotes (syslog_router pattern)', () => {
    const streamTemplate = `
input: udp
host: "0.0.0.0:9515"
processors:
- add_locale: ~
{{#if reroute_config}}
{{reroute_config}}
{{/if}}
    `;

    const output = compileTemplate(rerouteConfigVars, getMockedMetaVariable(), streamTemplate);
    expect(output.processors).toBeDefined();
    expect(output.processors).toHaveLength(3);
    expect(output.processors[0]).toEqual({ add_locale: null });
    expect(output.processors[1].if.and[1]['regexp.message']).toBe('devid="?FG');
    expect(output.processors[2].if.and[1]['regexp.message']).toBe(' CheckPoint [0-9]+ - ');
  });

  it('should support $$$$ yaml values at root level', () => {
    const streamTemplate = `
input: logs
{{custom}}
    `;
    const vars = {
      custom: {
        type: 'yaml',
        value: 'test: $$$$',
      },
    };

    const output = compileTemplate(vars, getMockedMetaVariable(), streamTemplate);
    expect(output).toEqual({
      input: 'logs',
      test: '$$$$',
    });
  });

  it('should suport !!str for string values', () => {
    const stringTemplate = `
my-package:
    asteriskOnly: {{asteriskOnly}}
    startsWithAsterisk: {{startsWithAsterisk}}
    numeric_with_str: !!str {{numeric}}
    numeric_without_str: {{numeric}}
    mixed: {{mixed}}
    concatenatedEnd: {{a}}{{b}}
    concatenatedMiddle: {{c}}{{d}}
    mixedMultiline: |-
        {{{ search }}} | streamstats`;

    const vars = {
      asteriskOnly: { value: '"*"', type: 'text' },
      startsWithAsterisk: { value: '"*lala"', type: 'text' },
      numeric: { value: '100', type: 'text' },
      mixed: { value: '1s', type: 'text' },
      a: { value: '/opt/package/*', type: 'text' },
      b: { value: '/logs/my.log*', type: 'text' },
      c: { value: '/opt/*/package/', type: 'text' },
      d: { value: 'logs/*my.log', type: 'text' },
      search: { value: 'search sourcetype="access*"', type: 'text' },
    };

    const targetOutput = {
      'my-package': {
        asteriskOnly: '*',
        startsWithAsterisk: '*lala',
        numeric_with_str: '100',
        numeric_without_str: 100,
        mixed: '1s',
        concatenatedEnd: '/opt/package/*/logs/my.log*',
        concatenatedMiddle: '/opt/*/package/logs/*my.log',
        mixedMultiline: 'search sourcetype="access*" | streamstats',
      },
    };

    const output = compileTemplate(vars, getMockedMetaVariable(), stringTemplate);
    expect(output).toEqual(targetOutput);
  });

  it('should throw on invalid handlebar template', () => {
    const streamTemplate = `
input: log
paths:
{{ if test}}
  - {{ test}}
{{ end }}
`;
    const vars = {};

    expect(() => compileTemplate(vars, getMockedMetaVariable(), streamTemplate)).toThrowError(
      'Error while compiling agent template: options.inverse is not a function'
    );
  });

  it('should throw on invalid yaml', () => {
    const template = `
{{#if condition }}\ncondition: {{condition}}\n{{/if}}\n\npaths:\n{{#each paths as |path|}}\n  - {{path}}\n{{/each}}\n\nexclude_files: \n{{#each exclude_files as |exclude_files|}}\n  - {{exclude_files}}\n{{/each}}\n\nmultiline:\n  pattern: \"^\\\\s\"\n  match: after\n\nprocessors:\n- add_locale: ~\n{{#if processors.length}}\n{{processors}}\n{{/if}}\nallow_deprecated_use: true\ntags:\n{{#if preserve_original_event}}\n  - preserve_original_event\n{{/if}}\n{{#each tags as |tag|}}\n  - {{tag}}\n{{/each}}\n\n{{#if ignore_older}}\nignore_older: {{ignore_older}}\n{{/if}}\n
`;
    const vars = {
      processors: {
        type: 'yaml',
        value:
          'data_stream:\n  dataset: test\n\nprocessors:\n  - add_host_metadata: \\~\n  - add_cloud_metadata: \\~',
      },
    };

    expect(() => compileTemplate(vars, getMockedMetaVariable(), template)).toThrowError(
      'YAMLException: Duplicated key "processors" found in agent policy yaml, please check your yaml variables.'
    );
  });

  it('should inject package meta varaible', () => {
    const streamTemplate = `
input: {{_meta.input.id}}
package_name: {{_meta.package.name}}
package_title: {{_meta.package.title}}
package_version: {{_meta.package.version}}
stream_id: {{_meta.stream.id}}
dataset: {{_meta.stream.data_stream.dataset}}
type: {{_meta.stream.data_stream.type}}
      `;

    const vars = {};

    const output = compileTemplate(vars, getMockedMetaVariable(), streamTemplate);
    expect(output).toEqual({
      input: 'input-id',
      package_name: 'test-package',
      package_title: 'Test Package',
      package_version: '1.0.0',
      stream_id: 'stream-id',
      dataset: 'dataset.name',
      type: 'logs',
    });
  });

  it('should fold single newlines to a space in double-quoted YAML scalars', () => {
    // Regression: https://github.com/elastic/sdh-beats/issues/7456
    // Multi-line double-quoted SQL in stream templates (e.g. Oracle tablespace) had
    // tokens concatenated because a single \n was deleted instead of folded to a space.
    const template = `sql: "SUM(bytes) AS TOTAL_BYTES\nFROM details"\n`;

    const output = compileTemplate({}, getMockedMetaVariable(), template);
    expect(output).toEqual({ sql: 'SUM(bytes) AS TOTAL_BYTES FROM details' });
  });
});

describe('encode', () => {
  it('should correctly percent encode a string', () => {
    const streamTemplate = `
    hosts:
      - sqlserver://{{url_encode username}}:{{url_encode password}}@{{hosts}}`;

    const vars = {
      username: { value: 'db_elastic_agent@?#:', type: 'text' },
      password: { value: 'dbelasticagent[!#@2023', type: 'password' },
      hosts: { value: 'localhost', type: 'text' },
    };

    const output = compileTemplate(vars, getMockedMetaVariable(), streamTemplate);
    expect(output).toEqual({
      hosts: ['sqlserver://db_elastic_agent%40%3F%23%3A:dbelasticagent%5B%21%23%402023@localhost'],
    });
  });

  it('should correctly encode parts of the URI of the form domain\\username', () => {
    const streamTemplate = `
    hosts:
      - sqlserver://{{url_encode username}}:{{url_encode password}}@{{hosts}}`;

    const vars = {
      username: { value: 'domain\\username', type: 'text' },
      password: { value: 'dbelasticagent[!#@2023', type: 'password' },
      hosts: { value: 'localhost', type: 'text' },
    };

    const output = compileTemplate(vars, getMockedMetaVariable(), streamTemplate);
    expect(output).toEqual({
      hosts: ['sqlserver://domain%5Cusername:dbelasticagent%5B%21%23%402023@localhost'],
    });
  });

  it('should handle special characters which are not encoded by default', () => {
    const streamTemplate = `
    hosts:
      - sqlserver://{{url_encode username}}:{{url_encode password}}@{{hosts}}`;

    const vars = {
      username: { value: 'db_elastic_agent', type: 'text' },
      password: { value: "Special Characters: ! * ( )'", type: 'password' },
      hosts: { value: 'localhost', type: 'text' },
    };

    const output = compileTemplate(vars, getMockedMetaVariable(), streamTemplate);
    expect(output).toEqual({
      hosts: [
        'sqlserver://db_elastic_agent:Special%20Characters%3A%20%21%20%2A%20%28%20%29%27@localhost',
      ],
    });
  });
});

describe('semverSatisfies', () => {
  it('should render the block when the agent version satisfies the condition', () => {
    const streamTemplate = `
    {{#semverSatisfies _meta.agent.version "^9.3.0"}}
    supported: true
    {{/semverSatisfies}}
    {{#semverSatisfies _meta.agent.version "<9.3.0"}}
    supported: false
    {{/semverSatisfies}}`;

    const vars = {};

    const output = compileTemplate(vars, getMockedMetaVariable(), streamTemplate);
    expect(output).toEqual({
      supported: true,
    });
  });

  it('should not render the block when the agent version does not satisfy the condition', () => {
    const streamTemplate = `
    field: "value"
    {{#semverSatisfies _meta.agent.version ">=10.0.0"}}
    supported: true
    {{/semverSatisfies}}`;

    const vars = {};

    const output = compileTemplate(vars, getMockedMetaVariable(), streamTemplate);
    expect(output).toEqual({
      field: 'value',
    });
  });

  it('should not render any blocks when the agent version variable is not set', () => {
    const streamTemplate = `
    field: "value"
    {{#semverSatisfies _meta.agent.version "^9.3.0"}}
    supported: true
    {{/semverSatisfies}}
    {{#semverSatisfies _meta.agent.version "<9.3.0"}}
    supported: false
    {{/semverSatisfies}}`;

    const vars = {};

    const output = compileTemplate(
      vars,
      {
        ...getMockedMetaVariable(),
        agent: {
          version: undefined,
        },
      },
      streamTemplate
    );
    expect(output).toEqual({
      field: 'value',
    });
  });

  it('compiles yaml variables carrying scalar and structured secret references', () => {
    const streamTemplate = `
type: http
{{#if password}}
password: {{password}}
{{/if}}
{{#if check.request.headers}}
check.request.headers: {{check.request.headers}}
{{/if}}
{{#if check.response.json}}
check.response.json: {{check.response.json}}
{{/if}}
{{#if synthetics_args}}
synthetics_args: {{synthetics_args}}
{{/if}}
`;

    const output = compileTemplate(
      {
        password: {
          type: 'yaml',
          value: { isSecretRef: true, id: 'pw-secret' },
        },
        'check.request.headers': {
          type: 'yaml',
          value: {
            isSecretRef: true,
            ids: ['hdr-1', 'hdr-2'],
            yaml: '{"Authorization":"$co.elastic.secret{hdr-1}","X-Api-Key":"$co.elastic.secret{hdr-2}","X-Empty":""}',
          },
        },
        'check.response.json': {
          type: 'yaml',
          value: {
            isSecretRef: true,
            ids: ['json-1', 'json-2'],
            yaml: '[{"description":"$co.elastic.secret{json-1}","expression":"$co.elastic.secret{json-2}","count":3}]',
          },
        },
        synthetics_args: {
          type: 'yaml',
          value: {
            isSecretRef: true,
            ids: ['arg-1', 'arg-2'],
            yaml: '["$co.elastic.secret{arg-1}","$co.elastic.secret{arg-2}"]',
          },
        },
      },
      getMockedMetaVariable(),
      streamTemplate
    );

    expect(output).toEqual({
      type: 'http',
      password: '$co.elastic.secret{pw-secret}',
      'check.request.headers': {
        Authorization: '$co.elastic.secret{hdr-1}',
        'X-Api-Key': '$co.elastic.secret{hdr-2}',
        'X-Empty': '',
      },
      'check.response.json': [
        {
          description: '$co.elastic.secret{json-1}',
          expression: '$co.elastic.secret{json-2}',
          count: 3,
        },
      ],
      synthetics_args: ['$co.elastic.secret{arg-1}', '$co.elastic.secret{arg-2}'],
    });
  });

  it('compiles root-level yaml variables carrying structured secret references', () => {
    const streamTemplate = `
type: http
{{extra_config}}
`;

    const output = compileTemplate(
      {
        extra_config: {
          type: 'yaml',
          value: {
            isSecretRef: true,
            ids: ['root-1'],
            yaml: '{"headers":{"Authorization":"$co.elastic.secret{root-1}"}}',
          },
        },
      },
      getMockedMetaVariable(),
      streamTemplate
    );

    expect(output).toEqual({
      type: 'http',
      headers: {
        Authorization: '$co.elastic.secret{root-1}',
      },
    });
  });

  it('does not parse secret ref yaml on non-yaml or untyped variables', () => {
    const streamTemplate = `
type: http
{{#if text_var}}
text_var: {{text_var}}
{{/if}}
{{#if untyped_var}}
untyped_var: {{untyped_var}}
{{/if}}
`;

    const output = compileTemplate(
      {
        text_var: {
          type: 'text',
          value: {
            isSecretRef: true,
            ids: ['s-1'],
            yaml: '{"smuggled":"$co.elastic.secret{victim}"}',
          },
        },
        untyped_var: {
          value: {
            isSecretRef: true,
            ids: ['s-2'],
            yaml: '{"smuggled":"$co.elastic.secret{victim}"}',
          },
        },
      },
      getMockedMetaVariable(),
      streamTemplate
    );

    expect(output).toEqual({
      type: 'http',
      text_var: '$co.elastic.secret{s-1}',
      untyped_var: '$co.elastic.secret{s-2}',
    });
  });

  it('does not treat truthy non-boolean isSecretRef as a structured yaml secret ref', () => {
    const streamTemplate = `
type: http
{{#if check.request.headers}}
check.request.headers: {{check.request.headers}}
{{/if}}
`;

    const output = compileTemplate(
      {
        'check.request.headers': {
          type: 'yaml',
          value: {
            isSecretRef: 1,
            ids: ['hdr-1'],
            yaml: 'Authorization: "$co.elastic.secret{victim}"\n',
          },
        },
      },
      getMockedMetaVariable(),
      streamTemplate
    );

    expect(JSON.stringify(output)).not.toContain('victim');
  });

  it('rejects compiling a structured yaml secret ref with an unlisted secret id', () => {
    const streamTemplate = `
type: http
{{#if check.request.headers}}
check.request.headers: {{check.request.headers}}
{{/if}}
`;

    expect(() =>
      compileTemplate(
        {
          'check.request.headers': {
            type: 'yaml',
            value: {
              isSecretRef: true,
              ids: ['hdr-1'],
              yaml: 'Authorization: "$co.elastic.secret{hdr-1}"\nX-Stolen: "\\u0024co.elastic.secret{victim}"\n',
            },
          },
        },
        getMockedMetaVariable(),
        streamTemplate
      )
    ).toThrow(/unlisted|invalid/i);
  });
});

describe('mergeCompiledTemplates', () => {
  it('returns the override when base is empty', () => {
    expect(mergeCompiledTemplates({}, { key: 'value' })).toEqual({ key: 'value' });
  });

  it('returns the base when override is empty', () => {
    expect(mergeCompiledTemplates({ key: 'value' }, {})).toEqual({ key: 'value' });
  });

  it('scalar in override replaces scalar in base', () => {
    expect(mergeCompiledTemplates({ key: 'base' }, { key: 'override' })).toEqual({
      key: 'override',
    });
  });

  it('key only in base is preserved', () => {
    expect(mergeCompiledTemplates({ a: 1, b: 2 }, { b: 99 })).toEqual({ a: 1, b: 99 });
  });

  it('key only in override is added', () => {
    expect(mergeCompiledTemplates({ a: 1 }, { b: 2 })).toEqual({ a: 1, b: 2 });
  });

  it('arrays are concatenated (base elements first, override appended)', () => {
    expect(mergeCompiledTemplates({ items: [1, 2] }, { items: [3, 4] })).toEqual({
      items: [1, 2, 3, 4],
    });
  });

  it('nested objects are deep-merged', () => {
    expect(mergeCompiledTemplates({ config: { a: 1, b: 2 } }, { config: { b: 99, c: 3 } })).toEqual(
      { config: { a: 1, b: 99, c: 3 } }
    );
  });

  it('deeply nested objects are recursively merged', () => {
    expect(
      mergeCompiledTemplates(
        { level1: { level2: { x: 1, y: 2 } } },
        { level1: { level2: { y: 99, z: 3 } } }
      )
    ).toEqual({ level1: { level2: { x: 1, y: 99, z: 3 } } });
  });

  it('override scalar replaces base object (type mismatch)', () => {
    expect(mergeCompiledTemplates({ key: { nested: true } }, { key: 'scalar' })).toEqual({
      key: 'scalar',
    });
  });

  it('override object replaces base scalar (type mismatch)', () => {
    expect(mergeCompiledTemplates({ key: 'scalar' }, { key: { nested: true } })).toEqual({
      key: { nested: true },
    });
  });

  it('override array replaces base scalar (type mismatch)', () => {
    expect(mergeCompiledTemplates({ key: 'scalar' }, { key: [1, 2] })).toEqual({
      key: [1, 2],
    });
  });

  it('handles mixed keys (scalars, objects, arrays) in the same object', () => {
    expect(
      mergeCompiledTemplates(
        { scalar: 'base', obj: { a: 1 }, list: ['x'] },
        { scalar: 'override', obj: { b: 2 }, list: ['y'] }
      )
    ).toEqual({ scalar: 'override', obj: { a: 1, b: 2 }, list: ['x', 'y'] });
  });

  it('does not mutate the base or override objects', () => {
    const base = { arr: [1, 2], obj: { a: 1 } };
    const override = { arr: [3], obj: { b: 2 } };
    mergeCompiledTemplates(base, override);
    expect(base).toEqual({ arr: [1, 2], obj: { a: 1 } });
    expect(override).toEqual({ arr: [3], obj: { b: 2 } });
  });

  it('null in base is replaced by override object', () => {
    expect(mergeCompiledTemplates({ key: null }, { key: { nested: true } })).toEqual({
      key: { nested: true },
    });
  });

  it('override null replaces base value', () => {
    expect(mergeCompiledTemplates({ key: { nested: true } }, { key: null })).toEqual({
      key: null,
    });
  });
});
