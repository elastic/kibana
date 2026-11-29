/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  checkIndexCurrentAlgorithm,
  getAliases,
  getBaseMappings,
  getCurrentIndex,
  getUpdatedRootFields,
} from './zdt_utils';

describe('zdt_utils', () => {
  describe('getBaseMappings & getUpdatedRootFields', () => {
    it('returns no updated root fields when index mappings match base mappings', () => {
      const base = getBaseMappings();
      expect(getUpdatedRootFields(base)).toEqual([]);
    });

    it('detects missing or modified root field mappings', () => {
      const { type, ...restProperties } = getBaseMappings().properties;
      expect(
        getUpdatedRootFields({
          properties: {
            ...restProperties,
            managed: { type: 'keyword' },
          },
        })
      ).toEqual(['type', 'managed']);
    });

    it('compares against a caller-supplied baseMappings object when provided', () => {
      const base = getBaseMappings();
      const customBase = {
        ...base,
        properties: {
          ...base.properties,
          manifestOnlyField: { type: 'keyword' as const },
        },
      };
      expect(getUpdatedRootFields(base, customBase)).toEqual(['manifestOnlyField']);
    });
  });

  describe('checkIndexCurrentAlgorithm', () => {
    it('classifies all five algorithm metadata states', () => {
      expect(checkIndexCurrentAlgorithm({ properties: {} })).toBe('unknown');
      expect(checkIndexCurrentAlgorithm({ properties: {}, _meta: {} })).toBe('unknown');
      expect(
        checkIndexCurrentAlgorithm({
          properties: {},
          _meta: { mappingVersions: { a: '10.0.0' }, docVersions: { a: '10.0.0' } },
        })
      ).toBe('zdt');
      expect(
        checkIndexCurrentAlgorithm({
          properties: {},
          _meta: { mappingVersions: { a: '10.0.0' } },
        })
      ).toBe('v2-partially-migrated');
      expect(
        checkIndexCurrentAlgorithm({
          properties: {},
          _meta: {
            migrationMappingPropertyHashes: { a: 'hash' },
            indexTypesMap: { '.kibana': ['a'] },
          },
        })
      ).toBe('v2-compatible');
      expect(
        checkIndexCurrentAlgorithm({
          properties: {},
          _meta: { migrationMappingPropertyHashes: { a: 'hash' } },
        })
      ).toBe('v2-incompatible');
    });
  });

  describe('getCurrentIndex', () => {
    it('prefers the active alias target when present in indices', () => {
      expect(
        getCurrentIndex({
          indices: ['.kibana_1', '.kibana_2'],
          aliases: { '.kibana': '.kibana_1' },
          indexPrefix: '.kibana',
        })
      ).toBe('.kibana_1');
    });

    it('falls back to the highest numeric suffix when alias is missing or stale', () => {
      expect(
        getCurrentIndex({
          indices: ['.kibana_1', '.kibana_12', '.kibana_3', '.kibana_other'],
          aliases: { '.kibana': '.kibana_missing' },
          indexPrefix: '.kibana',
        })
      ).toBe('.kibana_12');

      expect(
        getCurrentIndex({
          indices: ['.kibana_other'],
          aliases: {},
          indexPrefix: '.kibana',
        })
      ).toBeUndefined();
    });
  });

  describe('getAliases', () => {
    it('returns ok=true with alias-to-index map when aliases are unique', () => {
      expect(
        getAliases({
          '.kibana_8.0.0_001': { aliases: { '.kibana': {}, '.kibana_8.0.0': {} } },
          '.kibana_7.17.0_001': { aliases: { '.kibana_7.17.0': {} } },
        })
      ).toEqual({
        ok: true,
        aliases: {
          '.kibana': '.kibana_8.0.0_001',
          '.kibana_8.0.0': '.kibana_8.0.0_001',
          '.kibana_7.17.0': '.kibana_7.17.0_001',
        },
      });
    });

    it('returns ok=false with multiple_indices_per_alias on collision', () => {
      expect(
        getAliases({
          '.kibana_8.0.0_001': { aliases: { '.kibana': {} } },
          '.kibana_7.17.0_001': { aliases: { '.kibana': {} } },
        })
      ).toEqual({
        ok: false,
        error: {
          type: 'multiple_indices_per_alias',
          alias: '.kibana',
          indices: ['.kibana_8.0.0_001', '.kibana_7.17.0_001'],
        },
      });
    });

    it('handles Object.prototype property names without false collisions or prototype mutation', () => {
      const uniqueResult = getAliases({
        '.kibana_1': { aliases: { toString: {}, constructor: {} } },
      });
      expect(uniqueResult.ok).toBe(true);
      if (uniqueResult.ok) {
        expect(uniqueResult.aliases.toString).toBe('.kibana_1');
        expect(uniqueResult.aliases.constructor).toBe('.kibana_1');
      }

      const collisionResult = getAliases({
        '.kibana_1': { aliases: { toString: {} } },
        '.kibana_2': { aliases: { toString: {} } },
      });
      expect(collisionResult).toEqual({
        ok: false,
        error: {
          type: 'multiple_indices_per_alias',
          alias: 'toString',
          indices: ['.kibana_1', '.kibana_2'],
        },
      });
    });
  });
});
