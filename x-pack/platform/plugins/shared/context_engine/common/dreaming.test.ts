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
      max_stale_removals_percent: 50,
      max_model_removals_percent: 30,
    });
  });

  it('keeps what is set', () => {
    expect(
      maintenanceConfigOf({
        enabled: true,
        mode: 'apply',
        neighbors: 3,
        conflict_resolution: 'review_all',
      })
    ).toEqual(
      expect.objectContaining({
        enabled: true,
        mode: 'apply',
        neighbors: 3,
        conflict_resolution: 'review_all',
      })
    );
  });
});

describe('conflictSettingsOf', () => {
  it('defaults to auto and expands each slider preset monotonically', () => {
    expect(conflictSettingsOf()).toEqual({
      conflict_policy: 'both',
      min_confidence: 'low',
      on_tie: 'auto',
    });
    expect(conflictSettingsOf('review_all')).toEqual({
      conflict_policy: 'none',
      min_confidence: 'high',
      on_tie: 'needs_review',
    });
    expect(conflictSettingsOf('conservative')).toEqual({
      conflict_policy: 'changed_only',
      min_confidence: 'high',
      on_tie: 'needs_review',
    });
    expect(conflictSettingsOf('balanced')).toEqual({
      conflict_policy: 'both',
      min_confidence: 'high',
      on_tie: 'needs_review',
    });
  });

  it('lets a run override the saved preset, or single dimensions of it', () => {
    expect(conflictSettingsOf('conservative', { on_tie: 'auto' })).toEqual({
      conflict_policy: 'changed_only',
      min_confidence: 'high',
      on_tie: 'auto',
    });
    expect(
      conflictSettingsOf('conservative', {
        conflict_resolution: 'balanced',
        min_confidence: 'medium',
      })
    ).toEqual({
      conflict_policy: 'both',
      min_confidence: 'medium',
      on_tie: 'needs_review',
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
    expect(isDreamingAutomation(workflow(CONTEXT_ENGINE_RELATIONSHIPS_WORKFLOW_ID))).toBe(true);
  });

  it('matches the transcript dreaming workflow an AI index can still list', () => {
    expect(isDreamingAutomation(workflow('system-context-engine-transcript-dreaming'))).toBe(true);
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

  it('accepts relationship ends that name entity types, or leave them open', () => {
    expect(
      validateDreamingTypes({
        entities: { nodes: [customer, city] },
        relationships: [
          { type: 'lives_in', from: ['customer'], to: ['city'] },
          { type: 'visited', to: ['city'] },
          { type: 'knows' },
        ],
      })
    ).toBeUndefined();
  });

  it.each([
    [
      'an end that is not an entity type',
      { type: 'lives_in', from: ['customer'], to: ['country'] },
      "Relationship type 'lives_in' links to 'country', which is not an entity type.",
    ],
    [
      'an end with no entity types',
      { type: 'lives_in', from: [] },
      "Relationship type 'lives_in' lists no entity types to link from.",
    ],
    [
      'an entity type listed twice on an end',
      { type: 'lives_in', to: ['city', 'city'] },
      "Relationship type 'lives_in' lists 'city' twice to link to.",
    ],
  ])('rejects %s', (_, relationship, reason) => {
    expect(
      validateDreamingTypes({
        entities: { nodes: [customer, city] },
        relationships: [relationship],
      })
    ).toBe(reason);
  });
});
