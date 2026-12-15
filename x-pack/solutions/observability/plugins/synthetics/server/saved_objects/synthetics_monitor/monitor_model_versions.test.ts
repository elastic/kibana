/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { encryptedSavedObjectsMock } from '@kbn/encrypted-saved-objects-plugin/server/mocks';
import { fullHttpMonitor } from '../../../common/runtime_types/test_helpers/monitor_fixtures';
import { getLegacySyntheticsMonitorSavedObjectType } from './legacy_synthetics_monitor';
import { getSyntheticsMonitorConfigSavedObjectType } from './synthetics_monitor_config';

const multiSpaceType = getSyntheticsMonitorConfigSavedObjectType();
const legacyType = getLegacySyntheticsMonitorSavedObjectType(
  encryptedSavedObjectsMock.createSetup()
);

// The SavedObjectsModelVersionMap type has no string index, so describe only what is read here.
type ModelVersions = Record<
  string,
  { changes: unknown[]; schemas?: { create?: unknown; forwardCompatibility?: unknown } }
>;

// Both schemas are config-schema object types, so they expose `validate`.
const validate = (schema: unknown, value: unknown) =>
  (schema as { validate: (attrs: unknown) => unknown }).validate(value);

describe.each([
  ['synthetics-monitor-multi-space', multiSpaceType, '1'],
  ['synthetics-monitor (legacy)', legacyType, '3'],
])('%s model version schemas', (_name, type, version) => {
  const { schemas, changes } = (type.modelVersions as unknown as ModelVersions)[version];

  it('declares schemas without changing documents', () => {
    expect(changes).toEqual([]);
    expect(schemas?.create).toBeDefined();
    expect(schemas?.forwardCompatibility).toBeDefined();
  });

  it('rejects an unknown attribute on create', () => {
    const { processors: _processors, ...monitor } = fullHttpMonitor();
    expect(() => validate(schemas?.create, { ...monitor, schedule_interval_seconds: 10 })).toThrow(
      /schedule_interval_seconds/
    );
  });

  it('strips an unknown attribute when a newer document is read', () => {
    const { processors: _processors, ...monitor } = fullHttpMonitor();

    expect(
      validate(schemas?.forwardCompatibility, { ...monitor, schedule_interval_seconds: 10 })
    ).toEqual(monitor);
  });
});

describe.each([
  ['synthetics-monitor-multi-space', multiSpaceType, '2', '3'],
  ['synthetics-monitor (legacy)', legacyType, '4', '5'],
])('%s processors model version', (_name, type, previousVersion, currentVersion) => {
  const modelVersions = type.modelVersions as unknown as ModelVersions;
  const previousSchemas = modelVersions[previousVersion].schemas;
  const currentSchemas = modelVersions[currentVersion].schemas;

  it('stores processors and drops them on a rollback', () => {
    const processors = [{ add_fields: { target: 'host', fields: { environment: 'test' } } }];
    expect(validate(currentSchemas?.create, { processors })).toEqual({ processors });
    expect(() => validate(previousSchemas?.create, { processors })).toThrow(/processors/);
    expect(validate(previousSchemas?.forwardCompatibility, { processors })).toEqual({});
  });
});
