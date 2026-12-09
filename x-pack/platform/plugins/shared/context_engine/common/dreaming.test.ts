/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  CONTEXT_ENGINE_DREAMING_WORKFLOW_ID,
  CONTEXT_ENGINE_FEEDBACK_ANALYSIS_WORKFLOW_ID,
  CONTEXT_ENGINE_RELATIONSHIPS_WORKFLOW_ID,
  CONTEXT_ENGINE_TRANSCRIPT_DREAMING_WORKFLOW_ID,
} from '@kbn/workflows/managed';
import {
  conflictSettingsOf,
  dreamingBuildsAnything,
  dreamingTypesOf,
  isDreamedKiType,
  isDreamingAutomation,
  isDreamingConfigured,
  maintenanceConfigOf,
  validateDreamingTypes,
} from './dreaming';

const customer = { type: 'customer', attributes: ['tier'] };
const city = { type: 'city' };

describe('maintenanceConfigOf', () => {
  it('fills in the defaults, reporting only', () => {
    expect(maintenanceConfigOf(undefined)).toEqual({
      enabled: false,
      mode: 'report',
      schedule: { interval: '24h' },
      neighbors: 5,
      sweep_size: 200,
    });
  });

  it('keeps what is set', () => {
    expect(
      maintenanceConfigOf({
        enabled: true,
        mode: 'apply',
        neighbors: 3,
        conflict_resolution: 'review_all',
        conflict_winner: 'occurrences',
      })
    ).toEqual(
      expect.objectContaining({
        enabled: true,
        mode: 'apply',
        neighbors: 3,
        conflict_resolution: 'review_all',
        conflict_winner: 'occurrences',
      })
    );
  });
});

describe('conflictSettingsOf', () => {
  it('defaults to balanced and expands each slider preset monotonically', () => {
    expect(conflictSettingsOf()).toEqual({
      conflict_resolution: 'balanced',
      conflict_policy: 'both',
      conflict_winner: 'recency',
      min_confidence: 'high',
      on_tie: 'needs_review',
      person_edited_wins_conflict: false,
    });
    expect(conflictSettingsOf({ conflict_resolution: 'review_all' })).toEqual({
      conflict_resolution: 'review_all',
      conflict_policy: 'review_all',
      conflict_winner: 'recency',
      min_confidence: 'high',
      on_tie: 'needs_review',
      person_edited_wins_conflict: false,
    });
    expect(conflictSettingsOf({ conflict_resolution: 'conservative' })).toEqual({
      conflict_resolution: 'conservative',
      conflict_policy: 'changed_only',
      conflict_winner: 'consistent',
      min_confidence: 'high',
      on_tie: 'needs_review',
      person_edited_wins_conflict: false,
    });
    expect(conflictSettingsOf({ conflict_resolution: 'auto' })).toEqual({
      conflict_resolution: 'auto',
      conflict_policy: 'both',
      conflict_winner: 'recency',
      min_confidence: 'low',
      on_tie: 'auto',
      person_edited_wins_conflict: true,
    });
  });

  it('applies advanced knob overrides and lets a per-run preset override start fresh', () => {
    const saved = {
      conflict_resolution: 'conservative' as const,
      conflict_winner: 'occurrences' as const,
    };

    expect(conflictSettingsOf(saved)).toEqual(
      expect.objectContaining({
        conflict_resolution: 'conservative',
        conflict_policy: 'changed_only',
        conflict_winner: 'occurrences',
      })
    );
    expect(conflictSettingsOf(saved, { min_confidence: 'medium' })).toEqual(
      expect.objectContaining({
        conflict_resolution: 'conservative',
        conflict_winner: 'occurrences',
        min_confidence: 'medium',
      })
    );
    expect(conflictSettingsOf(saved, { conflict_resolution: 'auto' })).toEqual({
      conflict_resolution: 'auto',
      conflict_policy: 'both',
      conflict_winner: 'recency',
      min_confidence: 'low',
      on_tie: 'auto',
      person_edited_wins_conflict: true,
    });
  });
});

describe('dreamingTypesOf', () => {
  it('returns the facts, entities and relationships a config builds', () => {
    expect(
      dreamingTypesOf({
        facts: [{ type: 'preference' }],
        entities: { nodes: [customer, city] },
        relationships: [{ type: 'lives_in' }],
      })
    ).toEqual({
      facts: [{ type: 'preference' }],
      entities: [customer, city],
      relationships: [{ type: 'lives_in' }],
    });
  });

  it('treats missing and null kinds as empty', () => {
    expect(dreamingTypesOf({ facts: null, entities: null, relationships: null })).toEqual({
      facts: [],
      entities: [],
      relationships: [],
    });
  });

  it('returns no relationships without entity types', () => {
    expect(
      dreamingTypesOf({
        facts: [{ type: 'preference' }],
        entities: { nodes: [] },
        relationships: [{ type: 'lives_in' }],
      }).relationships
    ).toEqual([]);
    expect(
      dreamingTypesOf({ facts: [{ type: 'preference' }], relationships: [{ type: 'lives_in' }] })
        .relationships
    ).toEqual([]);
  });
});

describe('dreamingBuildsAnything', () => {
  it('is true with a fact type or an entity type', () => {
    expect(dreamingBuildsAnything({ facts: [{ type: 'preference' }] })).toBe(true);
    expect(dreamingBuildsAnything({ entities: { nodes: [city] } })).toBe(true);
  });

  it('is false with neither, since relationships need facts or entities to link', () => {
    expect(dreamingBuildsAnything({})).toBe(false);
    expect(dreamingBuildsAnything({ facts: [], entities: { nodes: [] } })).toBe(false);
    expect(dreamingBuildsAnything({ relationships: [{ type: 'lives_in' }] })).toBe(false);
  });
});

describe('isDreamedKiType', () => {
  it('matches the fact and entity types dreaming writes', () => {
    expect(isDreamedKiType('fact.preference')).toBe(true);
    expect(isDreamedKiType('entity.customer')).toBe(true);
    expect(isDreamedKiType('memory.session_fact')).toBe(false);
    expect(isDreamedKiType('runbook')).toBe(false);
  });
});

describe('isDreamingAutomation', () => {
  const workflow = (definitionId: string) => ({
    type: 'workflow' as const,
    value: `${definitionId}-my_index-0123456789ab`,
  });

  it('matches the workflows dreaming attaches to an AI index', () => {
    expect(isDreamingAutomation(workflow(CONTEXT_ENGINE_DREAMING_WORKFLOW_ID))).toBe(true);
    expect(isDreamingAutomation(workflow(CONTEXT_ENGINE_TRANSCRIPT_DREAMING_WORKFLOW_ID))).toBe(
      true
    );
    expect(isDreamingAutomation(workflow(CONTEXT_ENGINE_RELATIONSHIPS_WORKFLOW_ID))).toBe(true);
  });

  it('does not match other workflows', () => {
    expect(isDreamingAutomation(workflow(CONTEXT_ENGINE_FEEDBACK_ANALYSIS_WORKFLOW_ID))).toBe(
      false
    );
    expect(isDreamingAutomation({ type: 'workflow', value: 'my-dreaming-workflow' })).toBe(false);
  });
});

describe('isDreamingConfigured', () => {
  it('is set up when dreaming is on, or paused with a type to build', () => {
    expect(isDreamingConfigured({ enabled: true })).toBe(true);
    expect(isDreamingConfigured({ enabled: false, facts: [{ type: 'preference' }] })).toBe(true);
  });

  it('is not set up without a config, or switched off with nothing to build', () => {
    expect(isDreamingConfigured(undefined)).toBe(false);
    expect(isDreamingConfigured({ enabled: false })).toBe(false);
  });
});

describe('validateDreamingTypes', () => {
  it('accepts a consistent config', () => {
    expect(
      validateDreamingTypes({
        facts: [{ type: 'preference' }],
        entities: { nodes: [customer, city] },
      })
    ).toBeUndefined();
  });

  it('rejects a type listed twice', () => {
    expect(validateDreamingTypes({ facts: [{ type: 'a' }, { type: 'a' }] })).toBe(
      "Fact type 'a' is listed twice."
    );
    expect(validateDreamingTypes({ entities: { nodes: [city, city] } })).toBe(
      "Entity type 'city' is listed twice."
    );
    expect(
      validateDreamingTypes({ relationships: [{ type: 'lives_in' }, { type: 'lives_in' }] })
    ).toBe("Relationship type 'lives_in' is listed twice.");
  });

  it('rejects the built-in about relationship type', () => {
    expect(validateDreamingTypes({ relationships: [{ type: 'about' }] })).toBe(
      "Relationship type 'about' is built in."
    );
  });

  it('rejects an attribute listed twice', () => {
    expect(
      validateDreamingTypes({
        entities: { nodes: [{ type: 'customer', attributes: ['tier', 'tier'] }] },
      })
    ).toBe("Entity type 'customer' lists attribute 'tier' twice.");
  });
});
