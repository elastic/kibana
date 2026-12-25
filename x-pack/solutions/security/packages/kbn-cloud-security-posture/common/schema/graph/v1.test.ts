/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MAX_SUMMARY_TEXT_LENGTH } from '@kbn/entity-store/common/entity_summary';
import { AI_SUMMARY_TEXT_MAX_LENGTH, entitySchema, graphRequestSchema } from './v1';

const baseQuery = {
  start: 'now-1d',
  end: 'now',
};

describe('graph request schema', () => {
  describe('entityViewMode and includeOriginDetails', () => {
    it('accepts a request without either', () => {
      expect(() => graphRequestSchema.validate({ query: baseQuery })).not.toThrow();
    });

    it.each(['single', 'resolved'] as const)('accepts entityViewMode %s', (entityViewMode) => {
      const validated = graphRequestSchema.validate({ entityViewMode, query: baseQuery });
      expect(validated.entityViewMode).toBe(entityViewMode);
    });

    it('rejects an unknown entityViewMode', () => {
      expect(() =>
        graphRequestSchema.validate({ entityViewMode: 'group', query: baseQuery })
      ).toThrow();
    });

    it.each([true, false])('accepts includeOriginDetails %s', (includeOriginDetails) => {
      const validated = graphRequestSchema.validate({ includeOriginDetails, query: baseQuery });
      expect(validated.includeOriginDetails).toBe(includeOriginDetails);
    });

    it('rejects a non-boolean includeOriginDetails', () => {
      expect(() =>
        graphRequestSchema.validate({ includeOriginDetails: 'yes', query: baseQuery })
      ).toThrow();
    });
  });

  describe('identifier maxLength', () => {
    it('accepts Elasticsearch document IDs up to 512 characters', () => {
      expect(() =>
        graphRequestSchema.validate({
          query: {
            ...baseQuery,
            originEventIds: [{ id: 'a'.repeat(512), isAlert: false }],
          },
        })
      ).not.toThrow();
    });

    it('rejects Elasticsearch document IDs longer than 512 characters', () => {
      expect(() =>
        graphRequestSchema.validate({
          query: {
            ...baseQuery,
            originEventIds: [{ id: 'a'.repeat(513), isAlert: false }],
          },
        })
      ).toThrow();
    });

    it('accepts entity EUIDs up to 1024 characters', () => {
      expect(() =>
        graphRequestSchema.validate({
          query: {
            ...baseQuery,
            pinnedIds: ['a'.repeat(1024)],
            entityIds: [{ id: 'a'.repeat(1024), isOrigin: true }],
          },
        })
      ).not.toThrow();
    });

    it('rejects entity EUIDs longer than 1024 characters', () => {
      expect(() =>
        graphRequestSchema.validate({
          query: {
            ...baseQuery,
            pinnedIds: ['a'.repeat(1025)],
          },
        })
      ).toThrow();
    });
  });

  describe('originEventIds maxSize (1000)', () => {
    const buildOriginEventIds = (length: number) =>
      Array.from({ length }, (_, index) => ({ id: `event-${index}`, isAlert: false }));

    it('accepts up to 1000 originEventIds', () => {
      expect(() =>
        graphRequestSchema.validate({
          query: { ...baseQuery, originEventIds: buildOriginEventIds(1000) },
        })
      ).not.toThrow();
    });

    it('rejects more than 1000 originEventIds', () => {
      expect(() =>
        graphRequestSchema.validate({
          query: { ...baseQuery, originEventIds: buildOriginEventIds(1001) },
        })
      ).toThrow();
    });
  });

  describe('entityIds maxSize (5000)', () => {
    const buildEntityIds = (length: number) =>
      Array.from({ length }, (_, index) => ({ id: `entity-${index}`, isOrigin: false }));

    it('accepts up to 5000 entityIds', () => {
      expect(() =>
        graphRequestSchema.validate({
          query: { ...baseQuery, entityIds: buildEntityIds(5000) },
        })
      ).not.toThrow();
    });

    it('rejects more than 5000 entityIds', () => {
      expect(() =>
        graphRequestSchema.validate({
          query: { ...baseQuery, entityIds: buildEntityIds(5001) },
        })
      ).toThrow();
    });
  });

  describe('indexPatterns maxSize (100)', () => {
    const buildIndexPatterns = (length: number) =>
      Array.from({ length }, (_, index) => `logs-${index}-*`);

    it('accepts up to 100 indexPatterns', () => {
      expect(() =>
        graphRequestSchema.validate({
          query: { ...baseQuery, indexPatterns: buildIndexPatterns(100) },
        })
      ).not.toThrow();
    });

    it('rejects more than 100 indexPatterns', () => {
      expect(() =>
        graphRequestSchema.validate({
          query: { ...baseQuery, indexPatterns: buildIndexPatterns(101) },
        })
      ).toThrow();
    });
  });

  describe('esQuery bool clause maxSize (100)', () => {
    const buildClauses = (length: number) =>
      Array.from({ length }, (_, index) => ({
        match_phrase: { 'event.action': `action-${index}` },
      }));

    it('accepts up to 100 clauses per bool section', () => {
      expect(() =>
        graphRequestSchema.validate({
          query: { ...baseQuery, esQuery: { bool: { filter: buildClauses(100) } } },
        })
      ).not.toThrow();
    });

    it('rejects more than 100 clauses in a bool section', () => {
      expect(() =>
        graphRequestSchema.validate({
          query: { ...baseQuery, esQuery: { bool: { must: buildClauses(101) } } },
        })
      ).toThrow();
    });
  });

  describe('pinnedIds maxSize (1024)', () => {
    const buildPinnedIds = (length: number) => Array.from({ length }, (_, index) => `id-${index}`);

    it('accepts up to 1024 pinnedIds', () => {
      expect(() =>
        graphRequestSchema.validate({
          query: { ...baseQuery, pinnedIds: buildPinnedIds(1024) },
        })
      ).not.toThrow();
    });

    it('rejects more than 1024 pinnedIds', () => {
      expect(() =>
        graphRequestSchema.validate({
          query: { ...baseQuery, pinnedIds: buildPinnedIds(1025) },
        })
      ).toThrow();
    });
  });
});

describe('entity schema aiSummary', () => {
  const validAiSummary = { text: 'x' };

  it('accepts an entity with an aiSummary', () => {
    expect(() => entitySchema.validate({ aiSummary: validAiSummary })).not.toThrow();
  });

  it('accepts an entity without an aiSummary', () => {
    expect(() => entitySchema.validate({ name: 'entity' })).not.toThrow();
  });

  it('exposes a text bound matching the entity store summary limit', () => {
    expect(AI_SUMMARY_TEXT_MAX_LENGTH).toBe(MAX_SUMMARY_TEXT_LENGTH);
  });

  it('accepts summary text up to the max length', () => {
    expect(() =>
      entitySchema.validate({
        aiSummary: { ...validAiSummary, text: 'x'.repeat(AI_SUMMARY_TEXT_MAX_LENGTH) },
      })
    ).not.toThrow();
  });

  it('rejects summary text longer than the max length', () => {
    expect(() =>
      entitySchema.validate({
        aiSummary: { ...validAiSummary, text: 'x'.repeat(AI_SUMMARY_TEXT_MAX_LENGTH + 1) },
      })
    ).toThrow();
  });

  it('rejects an aiSummary without text', () => {
    expect(() => entitySchema.validate({ aiSummary: {} })).toThrow();
  });

  it('rejects fields other than the text', () => {
    expect(() =>
      entitySchema.validate({ aiSummary: { ...validAiSummary, highlightsCount: 1 } })
    ).toThrow();
  });
});
