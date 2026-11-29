/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  assertValidModelVersion,
  assertValidVirtualVersion,
  compareVirtualVersions,
  getVirtualVersionsFromMappingMeta,
  getVirtualVersionsFromMappings,
  initialModelVersion,
  modelVersionToVirtualVersion,
  modelVersionVirtualMajor,
} from './model_version';

describe('model_version utils', () => {
  it('exposes virtual model version constants', () => {
    expect(modelVersionVirtualMajor).toBe(10);
    expect(initialModelVersion).toBe('10.0.0');
  });

  describe('modelVersionToVirtualVersion & assertValidModelVersion', () => {
    it('converts valid integer model versions to virtual semver strings', () => {
      expect(assertValidModelVersion(0)).toBe(0);
      expect(assertValidModelVersion('7')).toBe(7);
      expect(modelVersionToVirtualVersion(5)).toBe('10.5.0');
      expect(modelVersionToVirtualVersion('3')).toBe('10.3.0');
    });

    it('throws on non-integer or negative model versions', () => {
      expect(() => assertValidModelVersion('abc')).toThrow('Model version must be an integer');
      expect(() => assertValidModelVersion('1.5')).toThrow('Model version must be an integer');
      expect(() => assertValidModelVersion(-1)).toThrow('Model version cannot be negative');
    });
  });

  describe('assertValidVirtualVersion', () => {
    it('returns valid semver strings and throws on invalid values', () => {
      expect(assertValidVirtualVersion('10.2.0')).toBe('10.2.0');
      expect(assertValidVirtualVersion('8.8.0')).toBe('8.8.0');
      expect(() => assertValidVirtualVersion('not-semver')).toThrow(
        'Virtual versions must be valid semver versions'
      );
    });
  });

  describe('compareVirtualVersions', () => {
    it('returns equal when all non-deleted types match', () => {
      expect(
        compareVirtualVersions({
          appVersions: { a: '10.1.0', b: '10.2.0' },
          indexVersions: { a: '10.1.0', b: '10.2.0', removed: '10.5.0' },
          deletedTypes: ['removed'],
        })
      ).toEqual({
        status: 'equal',
        details: { greater: [], lesser: [], equal: ['a', 'b'] },
      });
    });

    it('returns greater when app has newer or newly added types', () => {
      expect(
        compareVirtualVersions({
          appVersions: { a: '10.2.0', b: '10.0.0' },
          indexVersions: { a: '10.1.0' },
          deletedTypes: [],
        })
      ).toEqual({
        status: 'greater',
        details: { greater: ['a', 'b'], lesser: [], equal: [] },
      });
    });

    it('returns lesser when index has newer types', () => {
      expect(
        compareVirtualVersions({
          appVersions: { a: '10.1.0' },
          indexVersions: { a: '10.2.0' },
          deletedTypes: [],
        })
      ).toEqual({
        status: 'lesser',
        details: { greater: [], lesser: ['a'], equal: [] },
      });
    });

    it('returns conflict when some types are newer and others are older', () => {
      expect(
        compareVirtualVersions({
          appVersions: { a: '10.3.0', b: '10.1.0' },
          indexVersions: { a: '10.2.0', b: '10.2.0' },
          deletedTypes: [],
        })
      ).toEqual({
        status: 'conflict',
        details: { greater: ['a'], lesser: ['b'], equal: [] },
      });
    });
  });

  describe('getVirtualVersionsFromMappings & getVirtualVersionsFromMappingMeta', () => {
    it('returns undefined when _meta or requested source is missing', () => {
      expect(
        getVirtualVersionsFromMappings({
          mappings: { properties: {} },
          source: 'mappingVersions',
        })
      ).toBeUndefined();

      expect(
        getVirtualVersionsFromMappingMeta({
          meta: { mappingVersions: { a: '10.1.0' } },
          source: 'docVersions',
        })
      ).toBeUndefined();
    });

    it('filters by knownTypes and clamps versions below minimumVirtualVersion', () => {
      expect(
        getVirtualVersionsFromMappings({
          mappings: {
            properties: {},
            _meta: {
              docVersions: {
                oldType: '8.7.0',
                currentType: '10.2.0',
                unknownType: '10.5.0',
              },
            },
          },
          source: 'docVersions',
          knownTypes: ['oldType', 'currentType'],
          minimumVirtualVersion: '10.0.0',
        })
      ).toEqual({
        oldType: '10.0.0',
        currentType: '10.2.0',
      });
    });
  });
});
