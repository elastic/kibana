/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ObjectType } from '@kbn/config-schema';
import { settingsAttributesSchema, settingsSavedObjectType } from './settings';

const objectSchema = (value: unknown): ObjectType => {
  if (!(value instanceof ObjectType)) {
    throw new Error('Expected a @kbn/config-schema object schema');
  }
  return value;
};

const create = (): ObjectType => {
  const { modelVersions } = settingsSavedObjectType;
  const versions = typeof modelVersions === 'function' ? modelVersions() : modelVersions;
  return objectSchema(versions?.[1]?.schemas?.create);
};

describe('settingsSavedObjectType', () => {
  it('is a type of each space that the saved objects API does not expose', () => {
    expect(settingsSavedObjectType).toEqual(
      expect.objectContaining({
        name: 'digital-experience-settings',
        hiddenFromHttpApis: true,
        namespaceType: 'single',
      })
    );
  });

  it.each([
    { useAllRemoteClusters: false, selectedRemoteClusters: [] },
    { useAllRemoteClusters: true, selectedRemoteClusters: [] },
    { useAllRemoteClusters: false, selectedRemoteClusters: ['eu-west', 'us_east.1', '0-cluster'] },
  ])('creates %j', (attributes) => {
    expect(create().validate(attributes)).toEqual(attributes);
    expect(settingsAttributesSchema.validate(attributes)).toEqual(attributes);
  });

  it.each([
    '*',
    'eu*',
    '-eu-west',
    'eu-west:logs',
    'eu west',
    'eu,west',
    '.hidden',
    '',
    'a'.repeat(257),
  ])('refuses the cluster name %j, when creating and when reading', (name) => {
    const attributes = { useAllRemoteClusters: false, selectedRemoteClusters: [name] };

    expect(() => create().validate(attributes)).toThrow();
    expect(() => settingsAttributesSchema.validate(attributes)).toThrow();
  });
});
