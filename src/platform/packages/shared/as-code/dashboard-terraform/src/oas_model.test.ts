/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { OasSchema } from './oas_model';
import { Compiler } from './oas_model';

const compile = (schema: OasSchema, schemas: Record<string, OasSchema> = {}) =>
  new Compiler({ components: { schemas } }).compile(schema);

const obj = (properties: Record<string, OasSchema>, required: string[] = []): OasSchema => ({
  type: 'object',
  properties,
  required,
});
const str: OasSchema = { type: 'string' };
const num: OasSchema = { type: 'number' };

describe('Compiler', () => {
  it('turns a property the merged variants define with different primitive types into a JSON leaf', () => {
    expect(
      compile({ anyOf: [obj({ size: str }), obj({ size: num })], 'x-tf-union': { merge: true } })
    ).toEqual({
      k: 'object',
      props: [
        {
          apiName: 'size',
          tfName: 'size_json',
          node: { k: 'json' },
          required: false,
          flatten: false,
        },
      ],
    });
  });

  it('throws on a json_leaves path that matches no variant', () => {
    expect(() =>
      compile({
        title: 'Chart',
        anyOf: [obj({ metric: str }), obj({ metric: str })],
        'x-tf-union': { merge: true, json_leaves: { metrc: 'metric_json' } },
      })
    ).toThrow('json_leaves path "metrc" matches no property in Chart');
  });

  it('throws on an x-tf-union-override that is not on a mapped union', () => {
    expect(() =>
      compile(obj({ drilldowns: { ...str, 'x-tf-union-override': { key_template: 'x' } } }))
    ).toThrow('x-tf-union-override');
  });

  it('keeps the properties of an allOf wrapper around a union', () => {
    const node = compile({
      allOf: [
        {
          anyOf: [obj({ type: { enum: ['a'] }, a: str }), obj({ type: { enum: ['b'] }, b: str })],
          'x-tf-union': { discriminator: 'type' },
        },
      ],
      properties: { shared: str },
    });
    expect(node.k === 'keyed' && node.variants.map(({ content }) => content)).toEqual([
      expect.objectContaining({
        props: expect.arrayContaining([expect.objectContaining({ apiName: 'shared' })]),
      }),
      expect.objectContaining({
        props: expect.arrayContaining([expect.objectContaining({ apiName: 'shared' })]),
      }),
    ]);
  });

  it('compiles an unwrapped one-property object as that property', () => {
    expect(
      compile(
        obj({
          grid: { ...obj({ visible: { type: 'boolean' } }, ['visible']), 'x-tf-unwrap': true },
        })
      )
    ).toEqual({
      k: 'object',
      props: [
        {
          apiName: 'grid',
          tfName: 'grid',
          node: { k: 'prim', type: 'bool' },
          required: false,
          flatten: false,
          unwrap: 'visible',
        },
      ],
    });
  });

  it.each<[string, OasSchema]>([
    ['two properties', obj({ a: str, b: str }, ['a', 'b'])],
    ['an optional property', obj({ a: str })],
    ['no object', str],
    ['a flattened object', { ...obj({ a: str }, ['a']), 'x-tf-flatten': true }],
  ])('throws on x-tf-unwrap on %s', (_, schema) => {
    expect(() => compile(obj({ grid: { ...schema, 'x-tf-unwrap': true } }))).toThrow(
      'x-tf-unwrap at .grid'
    );
  });

  it('compiles a single-part allOf wrapper as its part', () => {
    expect(
      compile(obj({ mode: { allOf: [{ $ref: '#/components/schemas/Mode' }] } }), {
        Mode: { enum: ['a', 'b'] },
      })
    ).toEqual({
      k: 'object',
      props: [
        {
          apiName: 'mode',
          tfName: 'mode',
          node: { k: 'prim', type: 'string' },
          required: false,
          flatten: false,
        },
      ],
    });
  });

  it('collects the outside properties of every branch in content mode', () => {
    const node = compile({
      anyOf: [
        obj({ type: { enum: ['a'] }, config: obj({}), id: str }, ['type', 'config', 'id']),
        obj({ type: { enum: ['b'] }, config: obj({}), id: str, grid: str }, [
          'type',
          'config',
          'id',
        ]),
      ],
      'x-tf-union': { discriminator: 'type', content: 'config' },
    });
    expect(
      node.k === 'keyed' && node.outside.map(({ apiName, required }) => [apiName, required])
    ).toEqual([
      ['id', true],
      ['grid', false],
    ]);
  });

  it('carries x-tf-group, x-tf-default and x-tf-values into the model', () => {
    expect(
      compile(
        obj({
          fitting: { ...obj({ type: str }), 'x-tf-default': { type: 'none' } },
          points: {
            ...str,
            'x-tf-group': 'decorations',
            'x-tf-values': { hidden: 'never' },
          },
        })
      )
    ).toEqual({
      k: 'object',
      props: [
        expect.objectContaining({ apiName: 'fitting', default: { type: 'none' } }),
        expect.objectContaining({
          apiName: 'points',
          group: 'decorations',
          node: { k: 'prim', type: 'string', values: { hidden: 'never' } },
        }),
      ],
    });
  });

  it('names an attribute by x-tf-name', () => {
    const node = compile(obj({ position: { ...str, 'x-tf-name': 'alignment' } }));
    expect(node.k === 'object' && node.props.map(({ tfName }) => tfName)).toEqual(['alignment']);
  });

  it('merges a property that is a merged union in one variant and an object in another', () => {
    const grid = obj({ type: { enum: ['grid'] }, lines: num }, ['type']);
    const list = obj({ type: { enum: ['list'] } }, ['type']);
    const node = compile({
      anyOf: [
        obj({ layout: { anyOf: [grid, list], 'x-tf-union': { merge: true } } }),
        obj({ layout: grid }),
      ],
      'x-tf-union': { merge: true },
    });
    const layout = node.k === 'object' ? node.props[0].node : undefined;
    expect(layout?.k === 'object' && layout.props.map(({ tfName }) => tfName)).toEqual([
      'type',
      'lines',
    ]);
  });

  it.each<[string, OasSchema['x-tf-union'], string]>([
    [
      'a discriminator_attribute with the discriminator kept outside',
      {
        discriminator: 'type',
        discriminator_placement: 'outside',
        discriminator_attribute: { name: 'is_a', values: { a: true } },
      },
      'discriminator_attribute at',
    ],
    [
      'flatten_variants with an extra JSON-string variant',
      {
        discriminator: 'type',
        flatten_variants: true,
        extra_json_variant: { key: 'config_json', values: ['a'] },
      },
      'flatten_variants at',
    ],
  ])('throws on %s', (_, meta, message) => {
    expect(() =>
      compile({ anyOf: [obj({ type: { enum: ['a'] } }, ['type'])], 'x-tf-union': meta })
    ).toThrow(message);
  });
});
