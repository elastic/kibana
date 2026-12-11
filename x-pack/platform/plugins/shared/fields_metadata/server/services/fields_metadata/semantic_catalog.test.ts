/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { resolve } from 'path';
import { SemanticCatalog } from './semantic_catalog';

describe('SemanticCatalog', () => {
  const example = resolve(__dirname, '../../../examples/checkout_registry.json');

  it('keeps definitions and provenance from each registry without merging them', () => {
    const catalog = new SemanticCatalog([{ id: 'checkout', path: example }]);
    const definitions = catalog.find(['service.name', 'service.name']).definitions;
    expect(definitions.map(({ registryId }) => registryId)).toEqual(
      expect.arrayContaining(['ecs', 'otel', 'checkout'])
    );
    expect(definitions.filter(({ registryId }) => registryId === 'checkout')).toHaveLength(2);
    expect(
      definitions.find(({ registryId }) => registryId === 'ecs')?.definition.annotations
    ).toHaveProperty('elastic.ecs.otel');
    expect(definitions.find(({ registryId }) => registryId === 'checkout')?.usages).toContainEqual({
      kind: 'entities',
      name: 'checkout',
      role: 'description',
      requirementLevel: 'recommended',
    });
    expect(catalog.find(['checkout.id']).definitions[0].usages).toContainEqual({
      kind: 'entities',
      name: 'checkout',
      role: 'identity',
    });
  });

  it('retains deprecated attributes and metric instrument metadata', () => {
    const catalog = new SemanticCatalog();
    const deprecated = catalog
      .find(['android.state'])
      .definitions.find(({ registryId }) => registryId === 'otel');
    expect(deprecated?.definition.deprecated).toMatchObject({ renamed_to: 'android.app.state' });
    const metric = catalog
      .find(['aspnetcore.authentication.authenticate.duration'])
      .definitions.find(({ kind }) => kind === 'metric');
    expect(metric?.definition).toMatchObject({ instrument: 'histogram', unit: 's' });
  });

  it('rejects duplicate ids and invalid registry files', () => {
    expect(() => new SemanticCatalog([{ id: 'ecs', path: example }])).toThrow(
      'Duplicate semantic registry id'
    );
    expect(() => new SemanticCatalog([{ id: 'bad', path: '/not/a/registry' }])).toThrow(
      'Failed to load semantic registry "bad"'
    );
    const invalid = resolve(__dirname, 'fixtures/invalid_registry.json');
    expect(() => new SemanticCatalog([{ id: 'invalid', path: invalid }])).toThrow(
      'Failed to load semantic registry "invalid"'
    );
  });
});
