/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loadFixture } from './__fixtures__/load_fixture';
import { parseDeclarativeConnectorSpec } from './parse_declarative_connector_spec';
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

  it('throws DeclarativeConnectorSpecError for the wrong schemaVersion', () => {
    const raw = loadFixture('abuseipdb-1.1.yaml').replace('schemaVersion: 1', 'schemaVersion: 2');

    expect(() => parseDeclarativeConnectorSpec(raw)).toThrow(DeclarativeConnectorSpecError);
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

    expect(parseDeclarativeConnectorSpec(raw).actions.ping.request.response).toEqual({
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

  describe('dropUnsupportedAuthTypes', () => {
    const requestYaml = `      method: GET
      url: https://example.com`;
    const withAuthTypes = (authTypesYaml: string): string =>
      minimalSpec(requestYaml).replace('    - none', authTypesYaml);
    const createLogger = () => ({ warn: jest.fn() });

    it('drops an unknown auth type next to a supported one and warns once', () => {
      const logger = createLogger();
      const parsed = parseDeclarativeConnectorSpec(withAuthTypes('    - basic\n    - not_a_type'), {
        dropUnsupportedAuthTypes: { logger },
      });

      expect(parsed.auth.types).toEqual([{ type: 'basic', defaults: {} }]);
      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('".test"'));
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('version 1.0'));
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('"not_a_type"'));
    });

    it.each(['ears', 'oauth_authorization_code', 'relay', 'not_a_type'])(
      'drops unsupported auth type %s and names it in the warning',
      (authTypeId) => {
        const logger = createLogger();
        const parsed = parseDeclarativeConnectorSpec(
          withAuthTypes(`    - none\n    - ${authTypeId}`),
          { dropUnsupportedAuthTypes: { logger } }
        );

        expect(parsed.auth.types).toEqual([{ type: 'none', defaults: {} }]);
        expect(logger.warn).toHaveBeenCalledTimes(1);
        expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining(`"${authTypeId}"`));
      }
    );

    it('keeps order and metadata of the remaining entries', () => {
      const logger = createLogger();
      const parsed = parseDeclarativeConnectorSpec(
        withAuthTypes(`    - not_a_type
    - type: bearer
      isRecommended: true
      defaults:
        foo: bar
      overrides:
        label: Token
    - none`),
        { dropUnsupportedAuthTypes: { logger } }
      );

      expect(parsed.auth.types).toEqual([
        {
          type: 'bearer',
          isRecommended: true,
          defaults: { foo: 'bar' },
          overrides: { label: 'Token' },
        },
        { type: 'none', defaults: {} },
      ]);
    });

    it('throws when no auth type is supported and warns for each dropped entry', () => {
      const logger = createLogger();
      const raw = withAuthTypes('    - not_a_type\n    - ears');

      expect(() =>
        parseDeclarativeConnectorSpec(raw, { dropUnsupportedAuthTypes: { logger } })
      ).toThrow(DeclarativeConnectorSpecError);
      expect(() =>
        parseDeclarativeConnectorSpec(raw, { dropUnsupportedAuthTypes: { logger } })
      ).toThrow(
        /Connector ".test" version 1\.0 has no auth type that this Kibana version supports/
      );
      expect(logger.warn).toHaveBeenCalledTimes(4);
    });

    it('does not warn when all auth types are supported', () => {
      const logger = createLogger();
      const parsed = parseDeclarativeConnectorSpec(withAuthTypes('    - basic\n    - bearer'), {
        dropUnsupportedAuthTypes: { logger },
      });

      expect(parsed.auth.types.map(({ type }) => type)).toEqual(['basic', 'bearer']);
      expect(logger.warn).not.toHaveBeenCalled();
    });
  });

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
});
