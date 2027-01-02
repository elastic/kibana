/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { toEnvironments, toFramework, toPlatforms, toRelease } from './rows';
import type { EnvironmentRow } from './rows';

// A column every row has null for is dropped from the response, so rows can miss any value.
const environmentRows = (rows: Array<Partial<EnvironmentRow>>) => rows as EnvironmentRow[];

describe('toRelease', () => {
  it('keeps a release up to the length the KPI route accepts', () => {
    expect(toRelease('2.10.0')).toBe('2.10.0');
    expect(toRelease('x'.repeat(1024))).toBe('x'.repeat(1024));
    expect(toRelease(`${'x'.repeat(1023)}😀`)).toBe(`${'x'.repeat(1023)}😀`);
  });

  it('has no release when it is missing, empty or longer than the KPI route accepts', () => {
    expect(toRelease(undefined)).toBeNull();
    expect(toRelease(null)).toBeNull();
    expect(toRelease('')).toBeNull();
    expect(toRelease('x'.repeat(1025))).toBeNull();
  });
});

describe('toPlatforms', () => {
  it('sorts the mobile platforms of a VALUES column once each, a single value included', () => {
    expect(toPlatforms(['ios', 'android', 'ios', 'web'])).toEqual(['android', 'ios']);
    expect(toPlatforms('ios')).toEqual(['ios']);
    expect(toPlatforms(null)).toEqual([]);
  });
});

describe('toFramework', () => {
  it('finds React Native in a VALUES column, a single value included', () => {
    expect(toFramework('react-native')).toBe('react-native');
    expect(toFramework(['other', 'react-native'])).toBe('react-native');
  });

  it('has no framework for native apps and frameworks it does not know', () => {
    expect(toFramework(null)).toBeNull();
    expect(toFramework(undefined)).toBeNull();
    expect(toFramework('other')).toBeNull();
  });
});

describe('toEnvironments', () => {
  it('lists both environment fields, and "Not defined" when a row has neither', () => {
    expect(
      toEnvironments(
        environmentRows([
          { docs: 3, 'service.environment': 'production' },
          { docs: 2, 'resource.attributes.deployment.environment.name': 'staging' },
          { docs: 1 },
        ])
      )
    ).toEqual(['production', 'staging', 'ENVIRONMENT_NOT_DEFINED']);
  });

  it.each([
    ['an empty environment name', { 'resource.attributes.deployment.environment.name': '' }],
    ['an empty service environment', { 'service.environment': '' }],
    [
      'both empty',
      { 'service.environment': '', 'resource.attributes.deployment.environment.name': '' },
    ],
  ])(
    'lists no "Not defined" for %s, which the KPI filters treat as indexed, so it would match nothing',
    (_, fields) => {
      expect(toEnvironments(environmentRows([{ docs: 2, ...fields }]))).toEqual([]);
    }
  );

  it('lists "Not defined" for null fields, as the response sends a field no index maps', () => {
    expect(
      toEnvironments(
        environmentRows([
          {
            docs: 1,
            'service.environment': null,
            'resource.attributes.deployment.environment.name': null,
          },
        ])
      )
    ).toEqual(['ENVIRONMENT_NOT_DEFINED']);
  });

  it('lists "Not defined" for APM\'s sentinel, as the KPI filter matches it', () => {
    expect(
      toEnvironments(
        environmentRows([
          { docs: 3, 'service.environment': 'production' },
          { docs: 1, 'service.environment': 'ENVIRONMENT_NOT_DEFINED' },
        ])
      )
    ).toEqual(['production', 'ENVIRONMENT_NOT_DEFINED']);
  });

  it('leaves out a name longer than the environment filter accepts', () => {
    expect(
      toEnvironments(
        environmentRows([{ docs: 2, 'service.environment': 'x'.repeat(1025) }, { docs: 1 }])
      )
    ).toEqual(['ENVIRONMENT_NOT_DEFINED']);
  });

  it('keeps the 100 most used names, as the web sources do', () => {
    const rows = Array.from({ length: 150 }, (_, index) => ({
      docs: 150 - index,
      'service.environment': `env-${index}`,
    }));

    const environments = toEnvironments(environmentRows(rows));

    expect(environments).toHaveLength(100);
    expect(environments[0]).toBe('env-0');
  });
});
