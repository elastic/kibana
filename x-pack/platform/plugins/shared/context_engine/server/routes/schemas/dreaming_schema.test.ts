/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  dreamingConfigSchema,
  dreamingResponseSchema,
  getDreamingResponseSchema,
  runDreamingResponseSchema,
} from './dreaming_schema';

const config = {
  enabled: true,
  schedule: { interval: '1h' },
  instructions: 'Remember what customers report about their flights and what they prefer.',
  connector_id: 'my-connector',
  facts: [{ type: 'preference', description: 'Something a customer likes or wants.' }],
  entities: {
    nodes: [
      { type: 'customer', description: 'A loyalty member.', attributes: ['loyalty_number'] },
      { type: 'city' },
    ],
  },
  relationships: [
    { type: 'lives_in', description: 'A customer lives in a city.' },
    { type: 'knows' },
  ],
};

describe('dreamingConfigSchema', () => {
  it('accepts a full config as it is', () => {
    expect(dreamingConfigSchema.validate(config)).toEqual(config);
  });

  it('accepts dreaming switched off with nothing else', () => {
    expect(dreamingConfigSchema.validate({ enabled: false })).toEqual({ enabled: false });
  });

  it('accepts null facts, entities and relationships', () => {
    expect(
      dreamingConfigSchema.validate({
        enabled: false,
        facts: null,
        entities: null,
        relationships: null,
      })
    ).toEqual({ enabled: false, facts: null, entities: null, relationships: null });
  });

  it('rejects a relationship type name that is not lowercase letters, digits and underscores', () => {
    expect(() =>
      dreamingConfigSchema.validate({ ...config, relationships: [{ type: 'Lives In' }] })
    ).toThrow('Must use lowercase letters, digits, and underscores only.');
  });

  it('bounds the relationship types', () => {
    expect(() =>
      dreamingConfigSchema.validate({
        ...config,
        relationships: Array.from({ length: 51 }, (_, index) => ({ type: `type_${index}` })),
      })
    ).toThrow();
  });

  it('accepts relationship ends limited to configured entity types', () => {
    const typed = {
      ...config,
      relationships: [{ type: 'lives_in', from: ['customer'], to: ['city'] }],
    };

    expect(dreamingConfigSchema.validate(typed)).toEqual(typed);
  });

  it('rejects a relationship end that is not a configured entity type', () => {
    expect(() =>
      dreamingConfigSchema.validate({
        ...config,
        relationships: [{ type: 'lives_in', from: ['customer'], to: ['country'] }],
      })
    ).toThrow("Relationship type 'lives_in' links to 'country', which is not an entity type.");
  });

  it('rejects a relationship end with no entity types', () => {
    expect(() =>
      dreamingConfigSchema.validate({
        ...config,
        relationships: [{ type: 'lives_in', from: [] }],
      })
    ).toThrow();
  });

  it('rejects a type name that is not lowercase letters, digits and underscores', () => {
    expect(() =>
      dreamingConfigSchema.validate({ ...config, facts: [{ type: 'Known Issue' }] })
    ).toThrow('Must use lowercase letters, digits, and underscores only.');
  });

  it('rejects an attribute dreaming keeps for itself', () => {
    expect(() =>
      dreamingConfigSchema.validate({
        ...config,
        entities: { nodes: [{ type: 'customer', attributes: ['esql'] }] },
      })
    ).toThrow("'esql' is kept for dreaming's own use.");
  });

  it('rejects an interval shorter than the floor', () => {
    expect(() =>
      dreamingConfigSchema.validate({ ...config, schedule: { interval: '5m' } })
    ).toThrow('Must be at least 15 minutes.');
  });

  it('rejects entity edges, which relationship types replace', () => {
    expect(() =>
      dreamingConfigSchema.validate({
        ...config,
        entities: {
          ...config.entities,
          edges: [{ type: 'lives_in', source: 'customer', target: 'city' }],
        },
      })
    ).toThrow();
  });

  it('bounds the instructions', () => {
    expect(() =>
      dreamingConfigSchema.validate({ ...config, instructions: 'x'.repeat(8193) })
    ).toThrow();
  });

  it('accepts settle minutes from 1 to 60', () => {
    expect(dreamingConfigSchema.validate({ ...config, settle_minutes: 1 })).toEqual({
      ...config,
      settle_minutes: 1,
    });
    expect(dreamingConfigSchema.validate({ ...config, settle_minutes: 60 })).toEqual({
      ...config,
      settle_minutes: 60,
    });
  });

  it.each([0, -1, 61, 2.5])('rejects settle minutes of %d', (settleMinutes) => {
    expect(() =>
      dreamingConfigSchema.validate({ ...config, settle_minutes: settleMinutes })
    ).toThrow();
  });

  describe('maintenance', () => {
    const maintenance = {
      enabled: true,
      mode: 'apply',
      schedule: { interval: '12h' },
      neighbors: 8,
      sweep_size: 500,
    };

    it('accepts a full maintenance config as it is', () => {
      expect(dreamingConfigSchema.validate({ ...config, maintenance })).toEqual({
        ...config,
        maintenance,
      });
    });

    it('accepts maintenance with only enabled set', () => {
      expect(dreamingConfigSchema.validate({ ...config, maintenance: { enabled: false } })).toEqual(
        { ...config, maintenance: { enabled: false } }
      );
    });

    it('rejects an unknown mode', () => {
      expect(() =>
        dreamingConfigSchema.validate({ ...config, maintenance: { ...maintenance, mode: 'auto' } })
      ).toThrow();
    });

    it.each([
      ['neighbors', 0],
      ['neighbors', 21],
      ['neighbors', 2.5],
      ['sweep_size', 0],
      ['sweep_size', 1001],
      ['sweep_size', 10.5],
    ])('rejects %s of %d', (field, value) => {
      expect(() =>
        dreamingConfigSchema.validate({
          ...config,
          maintenance: { ...maintenance, [field]: value },
        })
      ).toThrow();
    });

    it('rejects an interval shorter than the floor', () => {
      expect(() =>
        dreamingConfigSchema.validate({
          ...config,
          maintenance: { ...maintenance, schedule: { interval: '5m' } },
        })
      ).toThrow('Must be at least 15 minutes.');
    });

    it('rejects maintenance switched on when there is nothing to maintain', () => {
      expect(() =>
        dreamingConfigSchema.validate({ enabled: false, maintenance: { enabled: true } })
      ).toThrow('Maintenance needs at least one fact or entity type to maintain.');
    });

    it('accepts a conflict resolution slider preset', () => {
      const tuned = { ...maintenance, conflict_resolution: 'conservative' };
      expect(dreamingConfigSchema.validate({ ...config, maintenance: tuned })).toEqual({
        ...config,
        maintenance: tuned,
      });
    });

    it.each([
      ['conflict_resolution', 'aggressive'],
      ['conflict_policy', 'both'],
      ['min_confidence', 'medium'],
      ['on_tie', 'auto'],
    ])('rejects %s set to %s', (field, value) => {
      expect(() =>
        dreamingConfigSchema.validate({
          ...config,
          maintenance: { ...maintenance, [field]: value },
        })
      ).toThrow();
    });
  });
});

describe('dreamingResponseSchema', () => {
  it('accepts dreaming with workflow ids', () => {
    const schema = dreamingResponseSchema();
    const body = { dreaming: { enabled: false }, workflow_ids: [] };
    expect(schema.validate(body)).toEqual(body);
  });
});

describe('getDreamingResponseSchema', () => {
  const schema = getDreamingResponseSchema();

  it('accepts dreaming with workflow ids', () => {
    const body = {
      dreaming: { enabled: false },
      workflow_ids: [],
    };
    expect(schema.validate(body)).toEqual(body);
  });

  it('accepts attached workflow ids', () => {
    const body = {
      dreaming: { enabled: true, facts: [{ type: 'note' }] },
      workflow_ids: ['system-context-engine-dreaming-support'],
    };
    expect(schema.validate(body)).toEqual(body);
  });
});

describe('runDreamingResponseSchema', () => {
  const schema = runDreamingResponseSchema();

  it('accepts started executions, failures, and skipped workflows', () => {
    const body = {
      executions: [{ workflow_id: 'wf-1', execution_id: 'exec-1' }],
      failed: ['wf-2'],
      skipped: ['wf-3'],
    };
    expect(schema.validate(body)).toEqual(body);
  });
});
