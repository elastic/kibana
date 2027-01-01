/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  BulkInstallPackagesFromRegistryRequestSchema,
  GetInfoRequestSchema,
  InstallationInfoSchema,
  PackageInfoSchema,
  UpdatePackageRequestSchema,
} from './epm';

describe('UpdatePackageRequestSchema', () => {
  it('accepts a namespace_customization_settings entry with an ilm_policy', () => {
    UpdatePackageRequestSchema.body.validate({
      namespace_customization_settings: { production: { ilm_policy: 'my-policy' } },
    });
  });

  it('accepts an empty settings object for a namespace (clears managed settings)', () => {
    UpdatePackageRequestSchema.body.validate({
      namespace_customization_settings: { production: {} },
    });
  });

  it('rejects an empty string ilm_policy', () => {
    expect(() =>
      UpdatePackageRequestSchema.body.validate({
        namespace_customization_settings: { production: { ilm_policy: '' } },
      })
    ).toThrow();
  });

  it('accepts a namespace_customization_enabled_for entry within the length limit', () => {
    UpdatePackageRequestSchema.body.validate({
      namespace_customization_enabled_for: ['production'],
    });
  });

  it('rejects a namespace_customization_enabled_for entry longer than 100 characters', () => {
    expect(() =>
      UpdatePackageRequestSchema.body.validate({
        namespace_customization_enabled_for: ['a'.repeat(101)],
      })
    ).toThrow();
  });

  it.each([true, false])('accepts logsdb_columnar: %s', (logsdbColumnar) => {
    expect(UpdatePackageRequestSchema.body.validate({ logsdb_columnar: logsdbColumnar })).toEqual(
      expect.objectContaining({ logsdb_columnar: logsdbColumnar })
    );
  });

  it('rejects a non-boolean logsdb_columnar', () => {
    expect(() => UpdatePackageRequestSchema.body.validate({ logsdb_columnar: 'opt_in' })).toThrow();
  });
});

describe('reporting mode string fields', () => {
  // These fields use the string helpers' warn() mode: overlong input is recorded in the
  // kibana.schema.string_length_violation.length histogram instead of being rejected.
  it('accepts an overlong pkgName', () => {
    expect(() =>
      GetInfoRequestSchema.params.validate({ pkgName: 'a'.repeat(1000), pkgVersion: '1.0.0' })
    ).not.toThrow();
  });

  it('accepts overlong package names in a bulk install', () => {
    expect(() =>
      BulkInstallPackagesFromRegistryRequestSchema.body.validate({
        packages: ['a'.repeat(1000), { name: 'b'.repeat(1000), version: '1.0.0' }],
      })
    ).not.toThrow();
  });
});

describe('Kibana asset references installed in an additional space', () => {
  const assetReferences = (count: number) =>
    Array.from({ length: count }, (_, i) => ({ id: `asset-${i}`, type: 'dashboard' }));
  // cloud_security_posture 3.1.2 installs 322 Kibana assets in every space it is added to.
  const installationInfo = (assetsInAdditionalSpace: number) => ({
    type: 'epm-packages',
    name: 'cloud_security_posture',
    version: '3.1.2',
    install_status: 'installed',
    install_source: 'registry',
    verification_status: 'unknown',
    installed_kibana: assetReferences(322),
    installed_es: [],
    additional_spaces_installed_kibana: {
      'test-space-1': assetReferences(assetsInAdditionalSpace),
    },
  });
  const packageInfoInstallationInfo = PackageInfoSchema.getPropSchemas().installationInfo;

  it.each([
    ['installation info', (value: unknown) => InstallationInfoSchema.validate(value)],
    [
      'package info installation info',
      (value: unknown) => packageInfoInstallationInfo.validate(value),
    ],
  ])('%s accepts as many as the default space allows', (_name, validate) => {
    expect(() => validate(installationInfo(322))).not.toThrow();
    expect(() => validate(installationInfo(10000))).not.toThrow();
    expect(() => validate(installationInfo(10001))).toThrow(/cannot be greater than \[10000\]/);
  });
});
