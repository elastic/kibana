/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loadFixture } from './__fixtures__/load_fixture';
import { parseDeclarativeConnectorSpec } from './parse_declarative_connector_spec';
import type { DeclarativeRequestVariant } from './types';
import { DeclarativeConnectorSpecError } from './types';

const specWith = (
  requestYaml: string,
  inputProperties = 'a: { type: string }\n        b: { type: string }'
): string => `schemaVersion: 1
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
  properties:
    mode: { type: string }
auth:
  types:
    - none
actions:
  ping:
    input:
      type: object
      additionalProperties: false
      properties:
        ${inputProperties}
    request:
${requestYaml}
test:
  request:
    method: GET
    url: https://example.com/health
`;

const parseError = (yaml: string): string => {
  try {
    parseDeclarativeConnectorSpec(yaml);
  } catch (error) {
    expect(error).toBeInstanceOf(DeclarativeConnectorSpecError);
    return (error as Error).message;
  }
  throw new Error('Expected the spec to be refused');
};

describe('parseDeclarativeConnectorSpec request variants', () => {
  it('parses the example fixture', () => {
    const { actions } = parseDeclarativeConnectorSpec(loadFixture('request-variants-1.0.yaml'));

    expect(Object.keys(actions)).toEqual([
      'listHosts',
      'getPulses',
      'saveIssue',
      'getApplications',
      'upsertRecord',
    ]);
    const hosts = actions.listHosts.request as DeclarativeRequestVariant[];
    expect(hosts).toEqual([
      {
        when: { set: ['input.inventoryId'] },
        method: 'GET',
        baseUrl: '{{ config.baseUrl }}',
        path: '/api/v2/inventories/{{ input.inventoryId }}/hosts/',
      },
      { method: 'GET', baseUrl: '{{ config.baseUrl }}', path: '/api/v2/hosts/' },
    ]);
    const issue = actions.saveIssue.request as DeclarativeRequestVariant[];
    expect(issue.map((variant) => variant.method)).toEqual(['PUT', 'POST']);
  });

  it('still parses a single request', () => {
    const { actions } = parseDeclarativeConnectorSpec(
      specWith('      method: GET\n      url: https://example.com/x')
    );
    expect(actions.ping.request).toEqual({ method: 'GET', url: 'https://example.com/x' });
  });

  it('accepts a list of one request without when', () => {
    const { actions } = parseDeclarativeConnectorSpec(
      specWith('      - method: GET\n        url: https://example.com/x')
    );
    expect(actions.ping.request).toEqual([{ method: 'GET', url: 'https://example.com/x' }]);
  });

  it('accepts conditions on config', () => {
    expect(() =>
      parseDeclarativeConnectorSpec(
        specWith(
          [
            '      - when: { set: [config.mode] }',
            '        method: GET',
            '        url: https://example.com/a',
            '      - method: GET',
            '        url: https://example.com/b',
          ].join('\n')
        )
      )
    ).not.toThrow();
  });

  it('refuses a last variant that has a when', () => {
    expect(
      parseError(
        specWith(
          '      - when: { set: [input.a] }\n        method: GET\n        url: https://example.com/x'
        )
      )
    ).toContain('The last request must have no "when"');
  });

  it('refuses a default variant that is not last', () => {
    expect(
      parseError(
        specWith(
          [
            '      - method: GET',
            '        url: https://example.com/x',
            '      - when: { set: [input.a] }',
            '        method: GET',
            '        url: https://example.com/y',
            '      - method: GET',
            '        url: https://example.com/z',
          ].join('\n')
        )
      )
    ).toContain('Request 0 has no "when"');
  });

  it('refuses an empty list', () => {
    expect(parseError(specWith('      []'))).toContain('at least one request');
  });

  it.each([
    ['an unknown operator', '{ equals: [input.a] }'],
    ['an empty when', '{}'],
    ['a root other than input or config', '{ set: [env.HOME] }'],
    ['a set that is not a list', '{ set: input.a }'],
  ])('refuses %s in a when', (_name, when) => {
    const message = parseError(
      specWith(
        [
          `      - when: ${when}`,
          '        method: GET',
          '        url: https://example.com/x',
          '      - method: GET',
          '        url: https://example.com/y',
        ].join('\n')
      )
    );
    expect(message).toContain('actions.ping.request');
  });

  it('refuses a when on an input the action does not declare', () => {
    expect(
      parseError(
        specWith(
          [
            '      - when: { set: [input.typo] }',
            '        method: GET',
            '        url: https://example.com/x',
            '      - method: GET',
            '        url: https://example.com/y',
          ].join('\n')
        )
      )
    ).toBe(
      'Action "ping" request 0 has a "when" on "input.typo", which the action input does not declare.'
    );
  });

  it('refuses a when on config the connector does not declare', () => {
    expect(
      parseError(
        specWith(
          [
            '      - when: { unset: [config.nope] }',
            '        method: GET',
            '        url: https://example.com/x',
            '      - method: GET',
            '        url: https://example.com/y',
          ].join('\n')
        )
      )
    ).toContain('connector config does not declare');
  });

  it('refuses a variant with an unknown key', () => {
    expect(
      parseError(
        specWith('      - method: GET\n        url: https://example.com/x\n        then: next')
      )
    ).toContain('actions.ping.request');
  });

  it('refuses a variant with both url and path', () => {
    expect(
      parseError(
        specWith('      - method: GET\n        url: https://example.com/x\n        path: /x')
      )
    ).toContain('Provide either url or baseUrl with path.');
  });

  it('checks the templates of every variant', () => {
    expect(
      parseError(
        specWith(
          [
            '      - when: { set: [input.a] }',
            '        method: GET',
            '        url: https://example.com/{{ env.SECRET }}',
            '      - method: GET',
            '        url: https://example.com/y',
          ].join('\n')
        )
      )
    ).toContain(
      'Action "ping.request[0]" template "{{ env.SECRET }}" may only read from input or config'
    );
  });

  it('does not accept variants for the test request', () => {
    const yaml = specWith('      method: GET\n      url: https://example.com/x').replace(
      'test:\n  request:\n    method: GET\n    url: https://example.com/health',
      'test:\n  request:\n    - method: GET\n      url: https://example.com/health'
    );
    expect(() => parseDeclarativeConnectorSpec(yaml)).toThrow(DeclarativeConnectorSpecError);
  });
});
