/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { reportStringLengthViolation } from '@kbn/schema-string-helpers';

import { validateEntities, validateEvents, validateTree } from './resolver';

jest.mock('@kbn/schema-string-helpers', () => ({
  ...jest.requireActual('@kbn/schema-string-helpers'),
  reportStringLengthViolation: jest.fn(),
}));

const charsOfLength = (length: number): string => 'a'.repeat(length);

/** Same encoding as server urlEncodeCursor; local copy avoids a server import. */
const encodeResolverCursor = (data: { timestamp: number; eventID: string }): string =>
  Buffer.from(JSON.stringify(data), 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');

describe('validateTree', () => {
  const validBody = {
    schema: { id: 'entity-id', parent: 'parent-id' },
    nodes: ['node-1'],
    indexPatterns: ['logs-*'],
  };

  describe('maxLength bounds', () => {
    it('accepts timeRange.from and timeRange.to at 64 characters', () => {
      expect(() =>
        validateTree.body.validate({
          ...validBody,
          timeRange: { from: charsOfLength(64), to: charsOfLength(64) },
        })
      ).not.toThrow();
    });

    it('rejects timeRange.from longer than 64 characters', () => {
      expect(() =>
        validateTree.body.validate({
          ...validBody,
          timeRange: { from: charsOfLength(65), to: charsOfLength(64) },
        })
      ).toThrow();
    });

    it('rejects timeRange.to longer than 64 characters', () => {
      expect(() =>
        validateTree.body.validate({
          ...validBody,
          timeRange: { from: charsOfLength(64), to: charsOfLength(65) },
        })
      ).toThrow();
    });

    it('accepts body agentId at 256 characters', () => {
      expect(() =>
        validateTree.body.validate({
          ...validBody,
          agentId: charsOfLength(256),
        })
      ).not.toThrow();
    });

    it('rejects body agentId longer than 256 characters', () => {
      expect(() =>
        validateTree.body.validate({
          ...validBody,
          agentId: charsOfLength(257),
        })
      ).toThrow();
    });

    it.each([
      ['schema.ancestry', { schema: { ...validBody.schema, ancestry: charsOfLength(1024) } }],
      ['schema.agentId', { schema: { ...validBody.schema, agentId: charsOfLength(1024) } }],
      ['schema.id', { schema: { ...validBody.schema, id: charsOfLength(1024) } }],
      ['schema.name', { schema: { ...validBody.schema, name: charsOfLength(1024) } }],
      ['schema.parent', { schema: { ...validBody.schema, parent: charsOfLength(1024) } }],
      ['nodes string entry', { nodes: [charsOfLength(1024)] }],
    ])('accepts %s at 1024 characters', (_name, override) => {
      expect(() => validateTree.body.validate({ ...validBody, ...override })).not.toThrow();
    });

    it.each([
      ['schema.ancestry', { schema: { ...validBody.schema, ancestry: charsOfLength(1025) } }],
      ['schema.agentId', { schema: { ...validBody.schema, agentId: charsOfLength(1025) } }],
      ['schema.id', { schema: { ...validBody.schema, id: charsOfLength(1025) } }],
      ['schema.name', { schema: { ...validBody.schema, name: charsOfLength(1025) } }],
      ['schema.parent', { schema: { ...validBody.schema, parent: charsOfLength(1025) } }],
      ['nodes string entry', { nodes: [charsOfLength(1025)] }],
    ])('rejects %s longer than 1024 characters', (_name, override) => {
      expect(() => validateTree.body.validate({ ...validBody, ...override })).toThrow();
    });

    it('accepts an indexPatterns entry at 1257 characters', () => {
      expect(() =>
        validateTree.body.validate({
          ...validBody,
          indexPatterns: [charsOfLength(1257)],
        })
      ).not.toThrow();
    });

    it('rejects an indexPatterns entry longer than 1257 characters', () => {
      expect(() =>
        validateTree.body.validate({
          ...validBody,
          indexPatterns: [charsOfLength(1258)],
        })
      ).toThrow();
    });
  });

  it('accepts an empty body agentId', () => {
    expect(() => validateTree.body.validate({ ...validBody, agentId: '' })).not.toThrow();
  });

  it.each([
    ['schema.ancestry', { schema: { ...validBody.schema, ancestry: '' } }],
    ['schema.id', { schema: { ...validBody.schema, id: '' } }],
    ['schema.name', { schema: { ...validBody.schema, name: '' } }],
    ['schema.parent', { schema: { ...validBody.schema, parent: '' } }],
    ['nodes string entry', { nodes: [''] }],
  ])('rejects an empty %s', (_name, override) => {
    expect(() => validateTree.body.validate({ ...validBody, ...override })).toThrow();
  });

  it('accepts a numeric nodes entry', () => {
    expect(() => validateTree.body.validate({ ...validBody, nodes: [42] })).not.toThrow();
  });
});

describe('validateEvents', () => {
  const validQuery = {};
  const validBody = {
    indexPatterns: ['logs-*'],
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('maxLength bounds', () => {
    it('accepts afterEvent at 16384 characters', () => {
      expect(() =>
        validateEvents.query.validate({
          ...validQuery,
          afterEvent: charsOfLength(16384),
        })
      ).not.toThrow();
    });

    it('rejects afterEvent longer than 16384 characters', () => {
      expect(() =>
        validateEvents.query.validate({
          ...validQuery,
          afterEvent: charsOfLength(16385),
        })
      ).toThrow();
    });

    it('accepts a cursor encoded from a 1024-character multibyte eventID', () => {
      const afterEvent = encodeResolverCursor({
        timestamp: Number.MAX_SAFE_INTEGER,
        eventID: '\u4e00'.repeat(1024),
      });
      expect(afterEvent.length).toBeGreaterThan(2048);
      expect(afterEvent.length).toBeLessThanOrEqual(16384);
      expect(() =>
        validateEvents.query.validate({
          ...validQuery,
          afterEvent,
        })
      ).not.toThrow();
    });

    it('accepts a cursor encoded from a 1024-character JSON-escaped eventID', () => {
      const afterEvent = encodeResolverCursor({
        timestamp: 1700000000000,
        eventID: '\u0001'.repeat(1024),
      });
      expect(afterEvent.length).toBeGreaterThan(8192);
      expect(afterEvent.length).toBeLessThanOrEqual(16384);
      expect(() =>
        validateEvents.query.validate({
          ...validQuery,
          afterEvent,
        })
      ).not.toThrow();
    });

    it('accepts timeRange.from and timeRange.to at 64 characters', () => {
      expect(() =>
        validateEvents.body.validate({
          ...validBody,
          timeRange: { from: charsOfLength(64), to: charsOfLength(64) },
        })
      ).not.toThrow();
    });

    it('rejects timeRange.from longer than 64 characters', () => {
      expect(() =>
        validateEvents.body.validate({
          ...validBody,
          timeRange: { from: charsOfLength(65), to: charsOfLength(64) },
        })
      ).toThrow();
    });

    it('rejects timeRange.to longer than 64 characters', () => {
      expect(() =>
        validateEvents.body.validate({
          ...validBody,
          timeRange: { from: charsOfLength(64), to: charsOfLength(65) },
        })
      ).toThrow();
    });

    it('accepts an indexPatterns entry at 1257 characters', () => {
      expect(() =>
        validateEvents.body.validate({
          ...validBody,
          indexPatterns: [charsOfLength(1257)],
        })
      ).not.toThrow();
    });

    it('rejects an indexPatterns entry longer than 1257 characters', () => {
      expect(() =>
        validateEvents.body.validate({
          ...validBody,
          indexPatterns: [charsOfLength(1258)],
        })
      ).toThrow();
    });

    it('accepts entityType at 128 characters', () => {
      expect(() =>
        validateEvents.body.validate({
          ...validBody,
          entityType: charsOfLength(128),
        })
      ).not.toThrow();
    });

    it('rejects entityType longer than 128 characters', () => {
      expect(() =>
        validateEvents.body.validate({
          ...validBody,
          entityType: charsOfLength(129),
        })
      ).toThrow();
    });

    it('accepts eventID at 1024 characters', () => {
      expect(() =>
        validateEvents.body.validate({
          ...validBody,
          eventID: charsOfLength(1024),
        })
      ).not.toThrow();
    });

    it('rejects eventID longer than 1024 characters', () => {
      expect(() =>
        validateEvents.body.validate({
          ...validBody,
          eventID: charsOfLength(1025),
        })
      ).toThrow();
    });

    it('accepts body agentId at 256 characters', () => {
      expect(() =>
        validateEvents.body.validate({
          ...validBody,
          agentId: charsOfLength(256),
        })
      ).not.toThrow();
    });

    it('rejects body agentId longer than 256 characters', () => {
      expect(() =>
        validateEvents.body.validate({
          ...validBody,
          agentId: charsOfLength(257),
        })
      ).toThrow();
    });

    it('does not report filter at exactly 32768 characters', () => {
      const filter = charsOfLength(32768);
      const result = validateEvents.body.validate({
        ...validBody,
        filter,
      });
      expect(result.filter).toBe(filter);
      expect(reportStringLengthViolation).not.toHaveBeenCalled();
    });

    it('accepts filter over 32768 characters and reports the violation once', () => {
      const filter = charsOfLength(32769);
      const result = validateEvents.body.validate({
        ...validBody,
        filter,
      });
      expect(result.filter).toBe(filter);
      expect(reportStringLengthViolation).toHaveBeenCalledTimes(1);
      expect(reportStringLengthViolation).toHaveBeenCalledWith({
        helper: 'boundedString',
        library: 'config-schema',
        bound: 'max',
        limit: 32768,
        length: 32769,
        label: 'securitySolution.resolver.events.filter',
      });
    });
  });

  it('accepts an empty body agentId', () => {
    expect(() => validateEvents.body.validate({ ...validBody, agentId: '' })).not.toThrow();
  });
});

describe('validateEntities', () => {
  const validQuery = {
    _id: 'doc-id',
    indices: ['logs-*'],
  };

  describe('maxLength bounds', () => {
    it('accepts _id at 512 characters', () => {
      expect(() =>
        validateEntities.query.validate({
          ...validQuery,
          _id: charsOfLength(512),
        })
      ).not.toThrow();
    });

    it('rejects _id longer than 512 characters', () => {
      expect(() =>
        validateEntities.query.validate({
          ...validQuery,
          _id: charsOfLength(513),
        })
      ).toThrow();
    });

    it('accepts an indices array entry at 1257 characters', () => {
      expect(() =>
        validateEntities.query.validate({
          ...validQuery,
          indices: [charsOfLength(1257)],
        })
      ).not.toThrow();
    });

    it('rejects an indices array entry longer than 1257 characters', () => {
      expect(() =>
        validateEntities.query.validate({
          ...validQuery,
          indices: [charsOfLength(1258)],
        })
      ).toThrow();
    });

    it('accepts a single-string indices value at 1257 characters', () => {
      expect(() =>
        validateEntities.query.validate({
          ...validQuery,
          indices: charsOfLength(1257),
        })
      ).not.toThrow();
    });

    it('rejects a single-string indices value longer than 1257 characters', () => {
      expect(() =>
        validateEntities.query.validate({
          ...validQuery,
          indices: charsOfLength(1258),
        })
      ).toThrow();
    });
  });
});
