/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  APPLICATION_SETTINGS_SO_TYPE,
  applicationSettingsId,
  applicationSettingsSavedObjectType,
} from './application_settings';

interface Schema {
  validate: (value: unknown) => unknown;
}

interface ModelVersion {
  changes: unknown[];
  schemas: { create: Schema; forwardCompatibility: Schema };
}

// The type gives its model versions as a map, never as a provider function.
const modelVersions = applicationSettingsSavedObjectType.modelVersions as unknown as Record<
  number,
  ModelVersion
>;

describe('the application settings saved object type', () => {
  it('is registered per space, shareable later, hidden from the saved objects HTTP APIs and unmapped', () => {
    expect(applicationSettingsSavedObjectType).toMatchObject({
      name: APPLICATION_SETTINGS_SO_TYPE,
      namespaceType: 'multiple-isolated',
      hidden: false,
      hiddenFromHttpApis: true,
      mappings: { dynamic: false, properties: {} },
    });
    expect(APPLICATION_SETTINGS_SO_TYPE).toBe('digital-experience-application-settings');
  });

  it('has a single model version', () => {
    expect(Object.keys(modelVersions)).toEqual(['1']);
    expect(modelVersions[1].changes).toEqual([]);
  });

  it('accepts a service name and a threshold within bounds', () => {
    for (const apdexThresholdMs of [100, 2000, 60000]) {
      const attributes = { serviceName: 'shop-web', apdexThresholdMs };
      expect(modelVersions[1].schemas.create.validate(attributes)).toEqual(attributes);
    }
  });

  it.each([
    ['no service name', { apdexThresholdMs: 3000 }],
    ['an empty service name', { serviceName: '', apdexThresholdMs: 3000 }],
    ['a service name too long', { serviceName: 'x'.repeat(1025), apdexThresholdMs: 3000 }],
    ['no threshold', { serviceName: 'shop-web' }],
    ['a threshold below the minimum', { serviceName: 'shop-web', apdexThresholdMs: 99 }],
    ['a threshold above the maximum', { serviceName: 'shop-web', apdexThresholdMs: 60001 }],
    ['a threshold that is not whole', { serviceName: 'shop-web', apdexThresholdMs: 2500.5 }],
    ['a threshold that is not a number', { serviceName: 'shop-web', apdexThresholdMs: 'fast' }],
  ])('rejects %s', (_, attributes) => {
    expect(() => modelVersions[1].schemas.create.validate(attributes)).toThrow();
    expect(() => modelVersions[1].schemas.forwardCompatibility.validate(attributes)).toThrow();
  });

  it('ignores what a newer version added on read, but not on create', () => {
    const attributes = { serviceName: 'shop-web', apdexThresholdMs: 2000, future: true };
    expect(modelVersions[1].schemas.forwardCompatibility.validate(attributes)).toEqual({
      serviceName: 'shop-web',
      apdexThresholdMs: 2000,
    });
    expect(() => modelVersions[1].schemas.create.validate(attributes)).toThrow();
  });
});

describe('applicationSettingsId', () => {
  it('is the same uuid for the same service name and space, and differs per service name', () => {
    expect(applicationSettingsId('shop-web', 'marketing')).toBe(
      applicationSettingsId('shop-web', 'marketing')
    );
    expect(applicationSettingsId('shop-web', undefined)).not.toBe(
      applicationSettingsId('shop-api', undefined)
    );
    expect(applicationSettingsId('shop-web', undefined)).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    );
  });

  it('differs per space, as core does not prefix the ids of multi-namespace types', () => {
    expect(applicationSettingsId('shop-web', 'marketing')).not.toBe(
      applicationSettingsId('shop-web', undefined)
    );
  });

  it('is the same for the default space by name or by `undefined`', () => {
    expect(applicationSettingsId('shop-web', 'default')).toBe(
      applicationSettingsId('shop-web', undefined)
    );
  });
});
