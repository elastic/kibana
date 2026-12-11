/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  getFieldNamespace,
  generateFieldHintCases,
  concatJsonObjectPropertyEsqlExprSafe,
  concatJsonObjectPropertyEsqlExprAsString,
  escapeJsonStringValueEsql,
  concatJsonObjectPropertyEsqlExprAsStringArray,
  buildPinnedEsql,
  buildPinnedSortEsql,
} from './esql_utils';

describe('ESQL utils', () => {
  describe('getFieldNamespace', () => {
    it('should extract namespace from user.entity.id', () => {
      expect(getFieldNamespace('user.entity.id')).toBe('user');
    });

    it('should extract namespace from service.entity.id', () => {
      expect(getFieldNamespace('service.entity.id')).toBe('service');
    });

    it('should extract namespace from host.entity.id', () => {
      expect(getFieldNamespace('host.entity.id')).toBe('host');
    });

    it('should extract namespace from user.target.entity.id', () => {
      expect(getFieldNamespace('user.target.entity.id')).toBe('user');
    });

    it('should extract namespace from service.target.entity.id', () => {
      expect(getFieldNamespace('service.target.entity.id')).toBe('service');
    });

    it('should return "entity" for entity.id', () => {
      expect(getFieldNamespace('entity.id')).toBe('entity');
    });

    it('should return "entity" for entity.target.id', () => {
      expect(getFieldNamespace('entity.target.id')).toBe('entity');
    });
  });

  describe('generateFieldHintCases', () => {
    it('should generate CASE statements for actor fields', () => {
      const result = generateFieldHintCases(
        ['user.entity.id', 'service.entity.id', 'entity.id'],
        'actorEntityId'
      );

      expect(result).toBe(
        `    MV_CONTAINS(user.entity.id, actorEntityId), "user",
    MV_CONTAINS(service.entity.id, actorEntityId), "service",
    MV_CONTAINS(entity.id, actorEntityId), "entity"`
      );
    });

    it('should generate CASE statements for target fields', () => {
      const result = generateFieldHintCases(
        ['user.target.entity.id', 'service.target.entity.id', 'entity.target.id'],
        'targetEntityId'
      );

      expect(result).toBe(
        `    MV_CONTAINS(user.target.entity.id, targetEntityId), "user",
    MV_CONTAINS(service.target.entity.id, targetEntityId), "service",
    MV_CONTAINS(entity.target.id, targetEntityId), "entity"`
      );
    });

    it('should handle single field', () => {
      const result = generateFieldHintCases(['user.entity.id'], 'actorEntityId');

      expect(result).toBe(`    MV_CONTAINS(user.entity.id, actorEntityId), "user"`);
    });

    it('should handle empty array', () => {
      const result = generateFieldHintCases([], 'actorEntityId');

      expect(result).toBe('');
    });
  });

  describe('escapeJsonStringValueEsql', () => {
    it('should wrap the expression in REPLACE calls that escape backslashes then double quotes', () => {
      const result = escapeJsonStringValueEsql('entityName');

      // Backslash is escaped first (\ -> \\), then double quote (" -> \").
      // Backslash counts reflect ES|QL string-literal + Java regex/replacement semantics.
      expect(result).toBe(
        String.raw`REPLACE(REPLACE(entityName, "\\\\", "\\\\\\\\"), "\"", "\\\\\"")`
      );
    });

    it('should escape backslashes before quotes (regression for DOMAIN\\user EUIDs)', () => {
      const result = escapeJsonStringValueEsql('value');
      const backslashIndex = result.indexOf(String.raw`"\\\\"`);
      const quoteIndex = result.indexOf(String.raw`"\""`);

      expect(backslashIndex).toBeGreaterThanOrEqual(0);
      expect(quoteIndex).toBeGreaterThanOrEqual(0);
      // The inner REPLACE (backslash) must run before the outer REPLACE (quote),
      // so the backslash pattern must appear earlier in the generated expression.
      expect(backslashIndex).toBeLessThan(quoteIndex);
    });
  });

  describe('formatJsonProperty', () => {
    it('should generate ESQL that outputs JSON property (with escaped value), or empty string if null', () => {
      const result = concatJsonObjectPropertyEsqlExprSafe('name', 'entityName');

      expect(result).toBe(
        `COALESCE(CONCAT("\\"name\\":\\"", ${escapeJsonStringValueEsql('entityName')}, "\\""), "")`
      );
    });

    it('should escape the value embedded by concatJsonObjectPropertyEsqlExprAsString', () => {
      const result = concatJsonObjectPropertyEsqlExprAsString('id', 'actorEntityId');

      expect(result).toBe(
        `CONCAT("\\"id\\":\\"", ${escapeJsonStringValueEsql('actorEntityId')}, "\\"")`
      );
    });

    it('should include the property name and variable in the output', () => {
      const result = concatJsonObjectPropertyEsqlExprSafe('customProp', 'customVar');

      expect(result).toContain('customProp');
      expect(result).toContain('customVar');
    });
  });

  describe('concatJsonObjectPropertyEsqlExprAsStringArray', () => {
    it('emits the leading separator inside the COALESCE, not at the call site', () => {
      // The comma must live inside the null-guard. If the caller emitted it via an enclosing
      // CASE(field IS NOT NULL, CONCAT(SEPARATOR, <this>), ""), a non-null multi-value field
      // whose MV_CONCAT still resolves to null would emit the comma with an empty value,
      // producing `…,,"next"` — invalid JSON that makes parseDocumentsData throw and drops
      // the whole document in filterDocDataToIds.
      const result = concatJsonObjectPropertyEsqlExprAsStringArray('sources', 'entity.source');

      expect(result).toMatch(/^COALESCE\(CONCAT\(","/);
      // Falls back to the empty string — never a bare separator.
      expect(result).toMatch(/, ""\)$/);
    });

    it('escapes each value before joining', () => {
      const result = concatJsonObjectPropertyEsqlExprAsStringArray('sources', 'entity.source');

      expect(result).toContain('REPLACE');
      expect(result).toContain('MV_CONCAT');
      expect(result).toContain('TO_STRING(entity.source)');
    });

    it('includes the property name', () => {
      const result = concatJsonObjectPropertyEsqlExprAsStringArray('sources', 'entity.source');

      expect(result).toContain('sources');
    });
  });

  describe('buildPinnedEsql', () => {
    const eventsColumns = {
      pinnedEvent: '_id',
      pinnedActor: 'actorEntityId',
      pinnedTarget: 'targetEntityId',
    } as const;

    it.each([undefined, []])('sets every column to TO_STRING(null) when pinnedIds is %p', (ids) => {
      const result = buildPinnedEsql(eventsColumns, ids);

      expect(result).toBe(
        [
          '| EVAL pinnedEvent = TO_STRING(null),',
          '  pinnedActor = TO_STRING(null),',
          '  pinnedTarget = TO_STRING(null)',
        ].join('\n')
      );
      expect(result).not.toContain('?pinned_id');
    });

    it('emits a single EVAL defining every column', () => {
      const result = buildPinnedEsql(eventsColumns, ['a', 'b']);

      expect(result.match(/\| EVAL/g)).toHaveLength(1);
      expect(result).toContain('pinnedEvent = CASE(');
      expect(result).toContain('pinnedActor = CASE(');
      expect(result).toContain('pinnedTarget = CASE(');
    });

    it('tests each column against only its own source and every pinned id param', () => {
      const result = buildPinnedEsql(eventsColumns, ['a', 'b']);

      expect(result).toContain(
        'pinnedEvent = CASE(COALESCE(_id, "") IN (?pinned_id0, ?pinned_id1), _id, null)'
      );
      expect(result).toContain(
        'pinnedActor = CASE(COALESCE(actorEntityId, "") IN (?pinned_id0, ?pinned_id1), actorEntityId, null)'
      );
      expect(result).toContain(
        'pinnedTarget = CASE(COALESCE(targetEntityId, "") IN (?pinned_id0, ?pinned_id1), targetEntityId, null)'
      );
    });

    it('does not let a pinned actor hide a pinned target (target column ignores the actor source)', () => {
      const result = buildPinnedEsql(eventsColumns, ['a']);
      const targetDefinition = result
        .split(',\n')
        .find((definition) => definition.includes('pinnedTarget ='));

      expect(targetDefinition).toBeDefined();
      expect(targetDefinition).not.toContain('actorEntityId');
      expect(targetDefinition).not.toContain('COALESCE(_id');
    });

    it('supports a two-column (relationships) mapping in insertion order', () => {
      const result = buildPinnedEsql({ pinnedActor: 'actorId', pinnedTarget: 'targetId' }, ['a']);

      expect(result).toBe(
        [
          '| EVAL pinnedActor = CASE(COALESCE(actorId, "") IN (?pinned_id0), actorId, null),',
          '  pinnedTarget = CASE(COALESCE(targetId, "") IN (?pinned_id0), targetId, null)',
        ].join('\n')
      );
    });
  });

  describe('buildPinnedSortEsql', () => {
    it('flags a row as unpinned (1) only when both columns are null', () => {
      expect(buildPinnedSortEsql(['pinnedActor', 'pinnedTarget'])).toBe(
        '| EVAL pinnedSort = CASE(pinnedActor IS NULL AND pinnedTarget IS NULL, 1, 0)'
      );
    });

    it('flags a row as unpinned (1) only when all three columns are null', () => {
      expect(buildPinnedSortEsql(['pinnedEvent', 'pinnedActor', 'pinnedTarget'])).toBe(
        '| EVAL pinnedSort = CASE(pinnedEvent IS NULL AND pinnedActor IS NULL AND pinnedTarget IS NULL, 1, 0)'
      );
    });
  });
});
