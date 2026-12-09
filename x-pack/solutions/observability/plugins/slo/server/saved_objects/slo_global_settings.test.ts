/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  ModelVersionIdentifier,
  SavedObjectsModelVersion,
} from '@kbn/core-saved-objects-server';
import { sloGlobalSettings } from './slo_global_settings';

const getModelVersion = (version: ModelVersionIdentifier): SavedObjectsModelVersion => {
  const { modelVersions } = sloGlobalSettings;
  const modelVersion = typeof modelVersions === 'function' ? undefined : modelVersions?.[version];
  if (!modelVersion) {
    throw new Error(`Expected model version ${version} to be defined`);
  }
  return modelVersion;
};

const getModelVersion1 = (): SavedObjectsModelVersion => getModelVersion('1');

const sliRetention = { enabled: true, periodDays: 365, updatedAt: '2026-11-24T00:00:00.000Z' };
const sliIndexRounding = { rounding: 'weekly', updatedAt: '2026-12-03T00:00:00.000Z' };
const internal = {
  automaticRounding: 'M',
  roundingSchedule: [
    { from: null, rounding: 'legacy' },
    { from: '2027-01-01T00:00:00.000Z', rounding: 'M' },
  ],
};

describe('slo-global-settings saved object type', () => {
  it('is a hidden, namespace-agnostic type that cannot be imported or exported', () => {
    expect(sloGlobalSettings.name).toBe('slo-global-settings');
    expect(sloGlobalSettings.hidden).toBe(true);
    expect(sloGlobalSettings.namespaceType).toBe('agnostic');
    expect(sloGlobalSettings.management?.importableAndExportable).toBe(false);
  });

  describe('model version 1', () => {
    // `update` validates the merged document of update and upsert calls, the path the repository takes.
    describe.each(['create', 'update'] as const)('%s schema', (schemaName) => {
      const validate = (attributes: object) => {
        const schemaToValidate = getModelVersion1().schemas?.[schemaName];
        if (!schemaToValidate) {
          throw new Error(`Expected the ${schemaName} schema to be defined`);
        }
        return schemaToValidate.validate(attributes);
      };

      it('accepts an empty object', () => {
        expect(() => validate({})).not.toThrow();
      });

      it('accepts a full sliRetention block', () => {
        expect(() => validate({ sliRetention })).not.toThrow();
      });

      it('rejects a non-integer periodDays', () => {
        expect(() => validate({ sliRetention: { ...sliRetention, periodDays: 200.5 } })).toThrow();
      });

      it('rejects a block without updatedAt', () => {
        expect(() => validate({ sliRetention: { enabled: true, periodDays: 365 } })).toThrow();
      });

      it('rejects an unknown root key', () => {
        expect(() => validate({ unknown: true })).toThrow();
      });
    });

    describe('forwardCompatibility schema', () => {
      it('drops unknown root keys', () => {
        const forwardCompatibility = getModelVersion1().schemas?.forwardCompatibility;
        const attributes = { sliRetention, unknown: true };
        const converted =
          typeof forwardCompatibility === 'function'
            ? forwardCompatibility(attributes)
            : forwardCompatibility?.validate(attributes);

        expect(converted).toEqual({ sliRetention });
      });
    });
  });

  describe('model version 2', () => {
    describe.each(['create', 'update'] as const)('%s schema', (schemaName) => {
      const validate = (attributes: object) => {
        const schemaToValidate = getModelVersion('2').schemas?.[schemaName];
        if (!schemaToValidate) {
          throw new Error(`Expected the ${schemaName} schema to be defined`);
        }
        return schemaToValidate.validate(attributes);
      };

      it('accepts every block', () => {
        expect(() => validate({ sliRetention, sliIndexRounding, internal })).not.toThrow();
      });

      it('accepts an internal block without a schedule', () => {
        expect(() => validate({ internal: {} })).not.toThrow();
      });

      it('rejects an unknown requested rounding', () => {
        expect(() =>
          validate({ sliIndexRounding: { ...sliIndexRounding, rounding: 'hourly' } })
        ).toThrow();
      });

      it('accepts a null rounding that was reset to the default', () => {
        expect(() => validate({ sliIndexRounding: null })).not.toThrow();
      });

      it('rejects the removed automatic rounding', () => {
        expect(() =>
          validate({ sliIndexRounding: { ...sliIndexRounding, rounding: 'automatic' } })
        ).toThrow();
      });

      it('rejects a rounding block without updatedAt', () => {
        expect(() => validate({ sliIndexRounding: { rounding: 'weekly' } })).toThrow();
      });

      it('rejects an unknown schedule rounding', () => {
        expect(() =>
          validate({ internal: { roundingSchedule: [{ from: null, rounding: 'y' }] } })
        ).toThrow();
      });

      it('rejects an empty schedule', () => {
        expect(() => validate({ internal: { roundingSchedule: [] } })).toThrow();
      });
    });

    describe('forwardCompatibility schema', () => {
      it('drops unknown root keys and keeps the internal block', () => {
        const forwardCompatibility = getModelVersion('2').schemas?.forwardCompatibility;
        const attributes = { sliRetention, sliIndexRounding, internal, unknown: true };
        const converted =
          typeof forwardCompatibility === 'function'
            ? forwardCompatibility(attributes)
            : forwardCompatibility?.validate(attributes);

        expect(converted).toEqual({ sliRetention, sliIndexRounding, internal });
      });
    });
  });
});
