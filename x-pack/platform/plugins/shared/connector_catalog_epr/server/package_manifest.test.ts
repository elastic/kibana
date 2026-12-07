/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { assertSupportsKibanaVersion, toPackageKibanaVersion } from './package_manifest';

const manifestWithRange = (range: string) =>
  `name: pkg\nversion: 1.0.0\nconditions:\n  kibana:\n    version: "${range}"\n`;

const check =
  (manifestYaml: string, kibanaVersion = '9.6.0') =>
  () =>
    assertSupportsKibanaVersion({ manifestYaml, kibanaVersion, packageLabel: 'pkg-1.0.0' });

describe('assertSupportsKibanaVersion', () => {
  it.each(['^9.5.0', '>=9.5.0 <10.0.0', '^9.5.0 || ^10.0.0'])(
    'accepts a Kibana version in %s',
    (range) => {
      expect(check(manifestWithRange(range))).not.toThrow();
    }
  );

  it('accepts a snapshot build of a supported version', () => {
    expect(check(manifestWithRange('^9.6.0'), '9.6.0-SNAPSHOT')).not.toThrow();
  });

  it('rejects a Kibana version outside the range', () => {
    expect(check(manifestWithRange('^9.7.0'))).toThrow(
      'pkg-1.0.0 supports Kibana ^9.7.0, not 9.6.0'
    );
  });

  it.each([
    ['no conditions', 'name: pkg\nversion: 1.0.0\n'],
    ['no Kibana condition', 'name: pkg\nconditions:\n  elastic:\n    subscription: basic\n'],
    ['an invalid range', manifestWithRange('nine')],
  ])('rejects a manifest with %s', (_, manifestYaml) => {
    expect(check(manifestYaml)).toThrow(
      'pkg-1.0.0 has no valid Kibana version range in conditions.kibana.version'
    );
  });
});

describe('toPackageKibanaVersion', () => {
  it('drops a build suffix', () => {
    expect(toPackageKibanaVersion('9.7.0-SNAPSHOT')).toBe('9.7.0');
    expect(toPackageKibanaVersion('9.7.0')).toBe('9.7.0');
  });
});
