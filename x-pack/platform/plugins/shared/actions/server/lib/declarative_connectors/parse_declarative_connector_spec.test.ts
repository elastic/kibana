/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loadFixture } from './__fixtures__/load_fixture';
import { parseDeclarativeConnectorSpec } from './parse_declarative_connector_spec';
import { SUPPORTED_SCHEMA_VERSION } from './schema_version';
import type { DeclarativeRequest } from './types';
import { DeclarativeConnectorSpecError } from './types';

const minimalSpec = (requestYaml: string): string => `schemaVersion: 1
id: .test
version: 1.0
metadata:
  displayName: Test
  description: Test connector
  minimumLicense: basic
  supportedFeatureIds:
    - workflows
config:
  type: object
  additionalProperties: false
auth:
  types:
    - none
actions:
  ping:
    input:
      type: object
      additionalProperties: false
    request:
${requestYaml}
test:
  request:
    method: GET
    url: https://example.com/health
`;

describe('parseDeclarativeConnectorSpec', () => {
  it('parses the AbuseIPDB catalog contract', () => {
    const parsed = parseDeclarativeConnectorSpec(loadFixture('abuseipdb-1.1.yaml'));

    expect(parsed.id).toBe('.abuseipdb');
    expect(parsed.version).toBe('1.1');
    expect(Object.keys(parsed.actions).sort()).toEqual(['checkIp', 'reportIp']);
    expect(parsed.auth.types[0]).toEqual({
      type: 'api_key_header',
      defaults: { headerField: 'Key' },
      overrides: {
        meta: {
          Key: {
            label: 'API key',
            placeholder: 'local-poc-key',
          },
        },
      },
    });
    expect(parsed.config.properties?.baseUrl.meta?.validate?.allowedHosts).toBe(true);
    expect(parsed.test.request).toEqual(
      expect.objectContaining({
        method: 'GET',
        baseUrl: '{{ config.baseUrl }}',
        path: '/api/v2/check',
      })
    );
  });

  it('throws DeclarativeConnectorSpecError for invalid YAML', () => {
    expect(() => parseDeclarativeConnectorSpec('[')).toThrow(DeclarativeConnectorSpecError);
  });

  describe('schemaVersion', () => {
    const withSchemaVersion = (value: string): string =>
      loadFixture('abuseipdb-1.1.yaml').replace('schemaVersion: 1', `schemaVersion: ${value}`);

    it('parses the supported maximum', () => {
      expect(
        parseDeclarativeConnectorSpec(withSchemaVersion(String(SUPPORTED_SCHEMA_VERSION)))
          .schemaVersion
      ).toBe(SUPPORTED_SCHEMA_VERSION);
    });

    it('refuses a newer version, naming it and the supported maximum', () => {
      const future = SUPPORTED_SCHEMA_VERSION + 1;

      expect(() => parseDeclarativeConnectorSpec(withSchemaVersion(String(future)))).toThrow(
        `uses schemaVersion ${future}, but this Kibana supports up to schemaVersion ${SUPPORTED_SCHEMA_VERSION}`
      );
    });

    it.each(['0', '1.5', '"1"', 'null'])('rejects schemaVersion %s as invalid', (value) => {
      expect(() => parseDeclarativeConnectorSpec(withSchemaVersion(value))).toThrow(
        DeclarativeConnectorSpecError
      );
    });
  });

  describe('version', () => {
    const pingRequest = `      method: GET
      url: https://example.com/ping`;
    const withVersion = (version: string): string =>
      minimalSpec(pingRequest).replace('version: 1.0', `version: ${version}`);

    it.each([
      ['1.1', '1.1'],
      ['1.0', '1.0'],
      ['1.10', '1.10'],
      ['2.3 # comment', '2.3'],
      ['"1.1"', '1.1'],
      ["'1.10'", '1.10'],
    ])('reads version %s as "%s" exactly as written', (version, expected) => {
      expect(parseDeclarativeConnectorSpec(withVersion(version)).version).toBe(expected);
    });

    it('reads an aliased unquoted version as written', () => {
      const raw = `${minimalSpec(`${pingRequest}
      query:
        v: &v 1.10`).replace('version: 1.0\n', '')}version: *v\n`;

      expect(parseDeclarativeConnectorSpec(raw).version).toBe('1.10');
    });

    it.each(['1.1.0', '"1.1.0"', '1', '0.1', '01.1', '1.01', '1.x', 'v1.1', '[1.1]', '""'])(
      'rejects version %s and names the expected format',
      (version) => {
        expect(() => parseDeclarativeConnectorSpec(withVersion(version))).toThrow(
          new DeclarativeConnectorSpecError(
            'Declarative connector definition is invalid: version: Expected a "major.minor" version such as "1.1".'
          )
        );
      }
    );
  });

  it('rejects unsupported feature IDs', () => {
    const raw = minimalSpec(`      method: GET
      url: https://example.com/ping`).replace('- workflows', '- alerting');

    expect(() => parseDeclarativeConnectorSpec(raw)).toThrow(DeclarativeConnectorSpecError);
    expect(() => parseDeclarativeConnectorSpec(raw)).toThrow(/supportedFeatureIds/);
  });

  it('throws when a request sets both url and baseUrl', () => {
    const raw = minimalSpec(`      method: GET
      url: https://example.com
      baseUrl: https://example.com
      path: /ping`);

    expect(() => parseDeclarativeConnectorSpec(raw)).toThrow(DeclarativeConnectorSpecError);
    expect(() => parseDeclarativeConnectorSpec(raw)).toThrow(/url or baseUrl/);
  });

  it.each([
    [
      'url and baseUrl without path',
      '      url: https://example.com\n      baseUrl: https://example.com',
    ],
    ['url and path without baseUrl', '      url: https://example.com\n      path: /ping'],
    ['baseUrl without path', '      baseUrl: https://example.com'],
    ['path without baseUrl', '      path: /ping'],
  ])('rejects a request with %s', (_name, urlFields) => {
    const raw = minimalSpec(`      method: GET\n${urlFields}`);

    expect(() => parseDeclarativeConnectorSpec(raw)).toThrow(
      /Provide either url or baseUrl with path/
    );
  });

  it('accepts a request with only baseUrl and path', () => {
    const raw = minimalSpec(`      method: GET
      baseUrl: https://example.com
      path: /ping`);

    expect(() => parseDeclarativeConnectorSpec(raw)).not.toThrow();
  });

  it('parses a raw Link response header mapping', () => {
    const raw = minimalSpec(`      method: GET
      url: https://example.com/users
      response:
        outputKey: users
        linkHeader:
          outputKey: link`);

    expect(
      (parseDeclarativeConnectorSpec(raw).actions.ping.request as DeclarativeRequest).response
    ).toEqual({
      outputKey: 'users',
      linkHeader: { outputKey: 'link' },
    });
  });

  it.each(['retry', 'pagination'])('rejects removed request option %s', (option) => {
    const raw = minimalSpec(`      method: GET
      url: https://example.com/users
      ${option}: {}`);

    expect(() => parseDeclarativeConnectorSpec(raw)).toThrow(DeclarativeConnectorSpecError);
  });

  it('rejects removed rateLimitHeaders response mapping', () => {
    const raw = minimalSpec(`      method: GET
      url: https://example.com/users
      response:
        rateLimitHeaders:
          remaining: x-rate-limit-remaining`);

    expect(() => parseDeclarativeConnectorSpec(raw)).toThrow(DeclarativeConnectorSpecError);
  });

  describe('JSON schema validation', () => {
    const specWithInput = (inputYaml: string): string =>
      minimalSpec(`      method: GET
      url: https://example.com/ping`).replace(
        `    input:
      type: object
      additionalProperties: false
`,
        `    input:\n${inputYaml}\n`
      );

    it.each([
      [
        'required name without a property',
        `      type: object
      required: [missing]
      properties:
        other:
          type: string`,
        /Required field "missing" has no property definition/,
      ],
      [
        'required name with no properties at all',
        `      type: object
      required: [missing]`,
        /Required field "missing" has no property definition/,
      ],
      [
        'properties on a string',
        `      type: string
      properties:
        a:
          type: string`,
        /"properties" is only supported for object schemas/,
      ],
      [
        'required on a string',
        `      type: string
      required: [a]`,
        /"required" is only supported for object schemas/,
      ],
      [
        'items on an object',
        `      type: object
      items:
        type: string`,
        /"items" is only supported for array schemas/,
      ],
      [
        'format on a number',
        `      type: number
      format: uri`,
        /"format" is only supported for string schemas/,
      ],
      [
        'minLength on a number',
        `      type: number
      minLength: 1`,
        /"minLength" is only supported for string schemas/,
      ],
      [
        'maxLength on an integer',
        `      type: integer
      maxLength: 1`,
        /"maxLength" is only supported for string schemas/,
      ],
      [
        'minimum on a string',
        `      type: string
      minimum: 1`,
        /"minimum" is only supported for number or integer schemas/,
      ],
      [
        'maximum on a string',
        `      type: string
      maximum: 1`,
        /"maximum" is only supported for number or integer schemas/,
      ],
      [
        'additionalProperties on a string',
        `      type: string
      additionalProperties: false`,
        /"additionalProperties" is only supported for object schemas/,
      ],
      [
        'string default on a number',
        `      type: number
      default: abc`,
        /Default value must match type "number"/,
      ],
      [
        'non-integer default on an integer',
        `      type: integer
      default: 1.5`,
        /Default value must match type "integer"/,
      ],
      [
        'number default on a string',
        `      type: string
      default: 1`,
        /Default value must match type "string"/,
      ],
      [
        'string enum entry on a number',
        `      type: number
      enum: [1, abc]`,
        /Enum value must match type "number"/,
      ],
      [
        'non-integer enum entry on an integer',
        `      type: integer
      enum: [1, 1.5]`,
        /Enum value must match type "integer"/,
      ],
      [
        'number enum entry on a string',
        `      type: string
      enum: [a, 2]`,
        /Enum value must match type "string"/,
      ],
      [
        'invalid keyword inside nested properties',
        `      type: object
      properties:
        name:
          type: string
          minimum: 1`,
        /properties\.name\.minimum: "minimum" is only supported/,
      ],
      [
        'undefined required inside nested properties',
        `      type: object
      properties:
        child:
          type: object
          required: [missing]`,
        /properties\.child\.required: Required field "missing"/,
      ],
      [
        'wrong default type inside nested properties',
        `      type: object
      properties:
        count:
          type: integer
          default: abc`,
        /properties\.count\.default: Default value must match type "integer"/,
      ],
      [
        'invalid keyword inside items',
        `      type: array
      items:
        type: object
        items:
          type: string`,
        /items\.items: "items" is only supported for array schemas/,
      ],
      [
        'wrong enum type inside items',
        `      type: array
      items:
        type: string
        enum: [a, 2]`,
        /items\.enum\.1: Enum value must match type "string"/,
      ],
      [
        'wrong default type inside items',
        `      type: array
      items:
        type: boolean
        default: yes-please`,
        /items\.default: Default value must match type "boolean"/,
      ],
    ])('rejects %s', (_name, inputYaml, message) => {
      const raw = specWithInput(inputYaml);

      expect(() => parseDeclarativeConnectorSpec(raw)).toThrow(DeclarativeConnectorSpecError);
      expect(() => parseDeclarativeConnectorSpec(raw)).toThrow(message);
    });
  });

  it.each(['ears', 'oauth_authorization_code', 'relay', 'not_a_type'])(
    'rejects unsupported auth type %s',
    (authTypeId) => {
      const raw = minimalSpec(`      method: GET
      url: https://example.com`).replace('    - none', `    - ${authTypeId}`);

      expect(() => parseDeclarativeConnectorSpec(raw)).toThrow(DeclarativeConnectorSpecError);
      expect(() => parseDeclarativeConnectorSpec(raw)).toThrow(new RegExp(authTypeId));
    }
  );

  it.each(['basic', 'bearer', 'none'])('accepts shared auth type %s', (authTypeId) => {
    const raw = minimalSpec(`      method: GET
      url: https://example.com`).replace('    - none', `    - ${authTypeId}`);
    const parsed = parseDeclarativeConnectorSpec(raw);

    expect(parsed.auth.types[0]).toEqual({ type: authTypeId, defaults: {} });
  });

  it('rejects auth without types', () => {
    const raw = minimalSpec(`      method: GET
      url: https://example.com`).replace(
      `auth:
  types:
    - none`,
      `auth:
  type: none`
    );

    expect(() => parseDeclarativeConnectorSpec(raw)).toThrow(DeclarativeConnectorSpecError);
    expect(() => parseDeclarativeConnectorSpec(raw)).toThrow(/auth/);
  });

  it('rejects okta because auth.prefix is not supported', () => {
    expect(() => parseDeclarativeConnectorSpec(loadFixture('okta-1.0.yaml'))).toThrow(
      /auth\.prefix is not supported/
    );
  });

  it('rejects a secrets template and names the action', () => {
    const raw = minimalSpec(`      method: GET
      url: https://example.com
      headers:
        Authorization: "Bearer {{ secrets.apiKey }}"`);

    expect(() => parseDeclarativeConnectorSpec(raw)).toThrow(/Action "ping"/);
    expect(() => parseDeclarativeConnectorSpec(raw)).toThrow(/secrets\.apiKey/);
  });

  it('rejects an unsafe template path segment', () => {
    const raw = minimalSpec(`      method: GET
      url: "https://example.com/{{ input.__proto__.x }}"`);

    expect(() => parseDeclarativeConnectorSpec(raw)).toThrow(/__proto__/);
    expect(() => parseDeclarativeConnectorSpec(raw)).toThrow(/Action "ping"/);
  });

  it('rejects a template root other than input or config', () => {
    const raw = minimalSpec(`      method: GET
      url: "https://example.com/{{ foo.bar }}"`);

    expect(() => parseDeclarativeConnectorSpec(raw)).toThrow(/foo\.bar/);
    expect(() => parseDeclarativeConnectorSpec(raw)).toThrow(/Action "ping"/);
  });

  it.each([
    '{{ input.name',
    'input.name }}',
    '{{ input.name }',
    '{{ secrets.api-key }}',
    '{{{ input.name }}}',
  ])('rejects malformed template markers in request values: %s', (value) => {
    const raw = minimalSpec(`      method: GET
      url: "https://example.com/${value}"`);

    expect(() => parseDeclarativeConnectorSpec(raw)).toThrow(/malformed template placeholder/);
  });

  it('rejects template markers in nested request object keys', () => {
    const raw = minimalSpec(`      method: POST
      url: https://example.com
      body:
        "{{ input.name }}": value`);

    expect(() => parseDeclarativeConnectorSpec(raw)).toThrow(
      /request keys cannot contain template markers/
    );
  });

  it('rejects template markers in query keys', () => {
    const raw = minimalSpec(`      method: GET
      url: https://example.com
      query:
        "{{ secrets.apiKey }}": value`);

    expect(() => parseDeclarativeConnectorSpec(raw)).toThrow(
      /request keys cannot contain template markers/
    );
  });

  describe('conditional values', () => {
    const bodySpec = (bodyYaml: string) =>
      minimalSpec(`      method: POST
      url: https://example.com
      body:
${bodyYaml}`);

    it('parses the Jira, Kubernetes and Sentry conditional examples', () => {
      const parsed = parseDeclarativeConnectorSpec(loadFixture('conditional-values-1.0.yaml'));

      expect((parsed.actions.createPod.request as DeclarativeRequest).query).toEqual({
        dryRun: { $when: 'input.dryRun', value: 'All' },
      });
      expect((parsed.actions.resolveIssue.request as DeclarativeRequest).body).toEqual({
        status: {
          $switch: 'input.inNextRelease',
          cases: { true: 'resolvedInNextRelease' },
          default: 'resolved',
        },
      });
      expect(
        (
          (parsed.actions.updateIssue.request as DeclarativeRequest).body as {
            fields: { description: unknown };
          }
        ).fields.description
      ).toEqual(expect.objectContaining({ $ifSet: 'input.description' }));
    });

    it('accepts conditionals nested in arrays and in other conditionals', () => {
      expect(() =>
        parseDeclarativeConnectorSpec(
          bodySpec(`        list:
          - $when: input.a
            value:
              $ifSet: config.b
              value: x`)
        )
      ).not.toThrow();
    });

    it('keeps unrelated $-prefixed keys as plain data', () => {
      expect(() =>
        parseDeclarativeConnectorSpec(bodySpec('        $filter: name eq 1'))
      ).not.toThrow();
    });

    it.each([
      [
        'an unknown $ key beside a directive',
        '        a:\n          $when: input.a\n          $unless: input.b\n          value: 1',
        /does not support the key "\$unless"/,
      ],
      ['a missing value', '        a:\n          $ifSet: input.a', /\$ifSet requires a "value"/],
      ['a missing cases', '        a:\n          $switch: input.a', /non-empty "cases"/],
      [
        'a response condition',
        '        a:\n          $when: response.ok\n          value: 1',
        /Conditions cannot read the response/,
      ],
      [
        'a template as the condition',
        '        a:\n          $ifSet: "{{ input.a }}"\n          value: 1',
        /must name an input or config path/,
      ],
      [
        'two directives',
        '        a:\n          $when: input.a\n          $ifSet: input.b\n          value: 1',
        /only one of/,
      ],
    ])('rejects %s', (_name, bodyYaml, message) => {
      expect(() => parseDeclarativeConnectorSpec(bodySpec(bodyYaml.replace(/\\n/g, '\n')))).toThrow(
        message
      );
    });

    it('still validates templates inside conditional branches', () => {
      expect(() =>
        parseDeclarativeConnectorSpec(
          bodySpec(
            '        a:\n          $when: input.a\n          value: "{{ secrets.key }}"'.replace(
              /\\n/g,
              '\n'
            )
          )
        )
      ).toThrow(/may only read from input or config/);
    });
  });

  it('accepts paginate on a GET and refuses it on other methods', () => {
    const paged = (method: string): string =>
      minimalSpec(`      method: ${method}
      url: https://example.com/items
      response:
        dataPath: value
        paginate:
          nextLink: '@odata.nextLink'
          maxPages: 10`);

    expect(() => parseDeclarativeConnectorSpec(paged('GET'))).not.toThrow();
    expect(() => parseDeclarativeConnectorSpec(paged('POST'))).toThrow(
      '"paginate" is only supported for GET requests.'
    );
  });

  describe('input constraints', () => {
    const request = `      method: GET
      url: https://example.com/items`;
    const withInput = (input: string): string =>
      minimalSpec(request).replace(
        '      type: object\n      additionalProperties: false\n    request',
        () => `${input}\n    request`
      );

    it('accepts pattern, item counts and oneOf', () => {
      const spec = withInput(`      type: object
      properties:
        path: { type: string, pattern: '^/' }
        ids: { type: array, items: { type: string }, minItems: 1, maxItems: 5 }
      oneOf:
        - required: [path]
        - required: [ids]`);
      expect(parseDeclarativeConnectorSpec(spec).actions.ping.input).toMatchObject({
        properties: { path: { pattern: '^/' }, ids: { minItems: 1, maxItems: 5 } },
        oneOf: [{ required: ['path'] }, { required: ['ids'] }],
      });
    });

    it.each([
      ["{ type: string, pattern: '(?=a)' }", 'Not a valid RE2 pattern'],
      ["{ type: integer, pattern: 'a' }", 'pattern'],
      ['{ type: string, minItems: 1 }', 'minItems'],
      ['{ type: array, items: { type: string }, minItems: 3, maxItems: 1 }', 'higher than'],
      ['{ type: object, oneOf: [{ required: [a] }, { required: [b] }] }', 'no property definition'],
      ['{ type: object, oneOf: [{ required: [a] }, { type: object }] }', 'oneOf'],
    ])('refuses %s', (property, message) => {
      const spec = withInput(`      type: object
      properties:
        value: ${property}`);
      expect(() => parseDeclarativeConnectorSpec(spec)).toThrow(message);
    });

    it('refuses oneOf on the connector config', () => {
      const spec = minimalSpec(request).replace(
        'config:\n  type: object\n',
        `config:
  type: object
  properties: { a: { type: string }, b: { type: string } }
  oneOf: [{ required: [a] }, { required: [b] }]
`
      );
      expect(() => parseDeclarativeConnectorSpec(spec)).toThrow('config does not support "oneOf"');
    });
  });

  it('refuses a request whose origin comes from an input or free text', () => {
    const spec = (url: string): string =>
      minimalSpec(`      method: GET
      url: '${url}'`).replace(
        'config:\n  type: object\n',
        `config:
  type: object
  properties:
    region: { type: string, enum: [us-east-1, eu-west-1] }
    host: { type: string }
`
      );
    expect(() =>
      parseDeclarativeConnectorSpec(spec('https://logs.{{ config.region }}.amazonaws.com/'))
    ).not.toThrow();
    for (const url of ['https://{{ config.host }}/', 'https://{{ input.host }}/']) {
      expect(() => parseDeclarativeConnectorSpec(spec(url))).toThrow('The origin must be fixed');
    }
  });
});
