/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Fs from 'fs';
import { assetPath } from '../../kubernetes/manifests';
import { loadFieldsFile, parseFieldsSpec, parseInlineField, withInlineFields } from './spec';

const parse = (content: string) => parseFieldsSpec(content, 'fields.yaml');

describe('parseFieldsSpec', () => {
  it('reads fields, cases and the service of a standalone file', () => {
    const spec = parse(`
base: none
service: { name: auth, index: logs-auth-default }
body: 'login from {{client.ip}}'
fields:
  - { name: client.ip, type: ip }
  - name: status
    values: [200, { value: 503, weight: 0.1 }, null]
  - { name: team, scope: resource, value: identity }
cases:
  - { name: slow, weight: 0.2, when: { status: [200, 503] }, set: { slow: true }, level: warn }
`);

    expect(spec).toMatchObject({
      base: 'none',
      service: { name: 'auth' },
      fields: [{ name: 'client.ip' }, { name: 'status' }, { name: 'team', scope: 'resource' }],
      cases: [{ name: 'slow', weight: 0.2, level: 'warn' }],
    });
  });

  it('reads an empty file as no fields and no cases', () => {
    expect(parse('')).toEqual({ fields: [], cases: [] });
  });

  it.each([
    ['fields: [{ name: a }]', 'needs a `type`, a `value` or `values`'],
    ['fields: [{ name: a, type: geo }]', 'fields.0.type'],
    ['fields: [{ name: a, type: ip, colour: red }]', 'colour'],
    ['fields: [{ name: a, type: ip }, { name: a, value: 1 }]', '"a" is defined twice'],
    ['fields: [{ name: a, type: ip, presence: 2 }]', 'fields.0.presence'],
    [
      'fields: [{ name: a, scope: resource, value: 1, signals: [logs] }]',
      'a resource field is reported with every signal',
    ],
    [
      'cases: [{ name: a, weight: 0.6 }, { name: b, weight: 0.6 }]',
      'the weights add up to 1.2, more than 1',
    ],
    ['cases: [{ name: a, weight: 0.1 }, { name: a, weight: 0.1 }]', '"a" is defined twice'],
    ['cases: [{ name: a, weight: 0 }]', 'cases.0.weight'],
    [
      'fields: [{ name: team, scope: resource, value: x }]\ncases: [{ name: a, weight: 0.1, set: { team: y } }]',
      '"a" sets "team", a resource field',
    ],
    ['service: { index: events }', 'must start with logs-, metrics- or traces-'],
    ['fields: [', 'is not valid YAML or JSON'],
  ])('rejects %j', (content, message) => {
    expect(() => parse(content)).toThrow(message);
  });
});

describe('the example fields files', () => {
  it.each(Fs.readdirSync(assetPath('fields')))('%s is valid', (file) => {
    expect(loadFieldsFile(assetPath('fields', file)).fields.length).toBeGreaterThan(0);
  });
});

describe('loadFieldsFile', () => {
  it('names a file that does not exist', () => {
    expect(() => loadFieldsFile('/nowhere/fields.yaml')).toThrow(
      'Fields file /nowhere/fields.yaml does not exist.'
    );
  });
});

describe('parseInlineField', () => {
  it.each([
    ['tenant=acme', { name: 'tenant', value: 'acme' }],
    ['http.status=503', { name: 'http.status', value: 503 }],
    ['beta=true', { name: 'beta', value: true }],
    ['gone=null', { name: 'gone', value: null }],
    ['tags=["a","b"]', { name: 'tags', value: ['a', 'b'] }],
    ['query=a=b', { name: 'query', value: 'a=b' }],
    ['empty=', { name: 'empty', value: '' }],
  ])('reads %s', (assignment, field) => {
    expect(parseInlineField(assignment)).toEqual(field);
  });

  it.each(['tenant', '=acme'])('rejects %s', (assignment) => {
    expect(() => parseInlineField(assignment)).toThrow('expected name=value');
  });
});

describe('withInlineFields', () => {
  it('adds constants to a file, replacing a field of the same name', () => {
    const spec = parse('fields: [{ name: a, type: ip }, { name: b, type: uuid }]');

    expect(withInlineFields(spec, [{ name: 'a', value: 1 }])?.fields).toEqual([
      { name: 'b', type: 'uuid' },
      { name: 'a', value: 1 },
    ]);
  });

  it('makes a spec of constants alone, and nothing of nothing', () => {
    expect(withInlineFields(undefined, [{ name: 'a', value: 1 }])).toEqual({
      fields: [{ name: 'a', value: 1 }],
      cases: [],
    });
    expect(withInlineFields(undefined, [])).toBeUndefined();
  });
});
