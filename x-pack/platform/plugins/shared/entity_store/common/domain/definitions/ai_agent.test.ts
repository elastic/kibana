/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  ALL_ENTITY_TYPES,
  EntityType,
  FEATURE_FLAGGED_ENTITY_TYPES,
  entitySchema,
  isFeatureFlaggedEntityType,
} from './entity_schema';
import { getBuiltInEntityDefinition } from './registry';
import { getEuidFromObject } from '../euid/memory';
import { getEuidEsqlEvaluation } from '../euid/esql';

const definition = getBuiltInEntityDefinition('ai_agent');

/** A Defend process event for a Claude Code run, as tagged on the agent's own process. */
const defendEvent = {
  host: { id: '4c4c4544-0042', name: 'laptop-1', os: { type: 'linux' } },
  user: { name: 'alice' },
  process: { ai_agent: { name: 'claude_code', email: 'alice@example.com' } },
};

describe('ai_agent entity definition', () => {
  it('parses against entitySchema', () => {
    expect(() => entitySchema.parse({ ...definition, id: 'ai_agent' })).not.toThrow();
  });

  it('has a display name and a description', () => {
    expect(definition.name).toBe('AI Agent');
    expect(definition.description?.length).toBeGreaterThan(0);
  });

  describe('euid', () => {
    it('is the agent name and the host id', () => {
      expect(getEuidFromObject(definition, defendEvent)).toBe('ai_agent:claude_code@4c4c4544-0042');
    });

    it('accepts flattened documents', () => {
      expect(
        getEuidFromObject(definition, {
          'process.ai_agent.name': 'cursor',
          'host.id': 'h-2',
        })
      ).toBe('ai_agent:cursor@h-2');
    });

    it('does not depend on the signed-in account or the OS user', () => {
      const otherPerson = {
        ...defendEvent,
        user: { name: 'bob' },
        process: { ai_agent: { name: 'claude_code', email: 'bob@example.com' } },
      };

      expect(getEuidFromObject(definition, otherPerson)).toBe(
        getEuidFromObject(definition, defendEvent)
      );
    });

    it.each([
      ['no agent name', { host: { id: 'h-1' } }],
      ['an empty agent name', { host: { id: 'h-1' }, process: { ai_agent: { name: '' } } }],
      [
        'no host id',
        { host: { name: 'laptop-1' }, process: { ai_agent: { name: 'claude_code' } } },
      ],
      ['an empty host id', { host: { id: '' }, process: { ai_agent: { name: 'claude_code' } } }],
    ])('is undefined for a document with %s', (_, doc) => {
      expect(getEuidFromObject(definition, doc)).toBeUndefined();
    });

    it('reads both identity fields in ES|QL', () => {
      const evaluation = getEuidEsqlEvaluation(definition, 'entity.id');

      expect(evaluation).toContain('process.ai_agent.name');
      expect(evaluation).toContain('host.id');
      expect(evaluation).toContain('ai_agent:');
    });
  });
});

describe('feature-flagged entity types', () => {
  it('keeps ai_agent out of ALL_ENTITY_TYPES, so no existing type loop or default install sees it', () => {
    expect(ALL_ENTITY_TYPES).not.toContain('ai_agent');
    expect(ALL_ENTITY_TYPES).toEqual(['user', 'host', 'service', 'generic']);
  });

  it('lists every built-in type either as generally available or as feature-flagged', () => {
    expect([...ALL_ENTITY_TYPES, ...FEATURE_FLAGGED_ENTITY_TYPES].sort()).toEqual(
      [...EntityType.options].sort()
    );
  });

  it.each([
    ['ai_agent', true],
    ['user', false],
    ['host', false],
    ['service', false],
    ['generic', false],
  ] as const)('isFeatureFlaggedEntityType(%s) is %s', (type, expected) => {
    expect(isFeatureFlaggedEntityType(type)).toBe(expected);
  });
});
