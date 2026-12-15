/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AiIndexDreamingConfig } from './dreaming';
import {
  BUDGET_TIERS,
  DREAMING_CONFIG_MODEL,
  KNOB_IDS,
  KNOB_MODEL,
  TIER_PRESETS,
  budgetOf,
  knobValuesOf,
  matchTier,
  minutesToInterval,
  overwritesOfTier,
  sameInterval,
} from './run_settings_model';

const dreaming: AiIndexDreamingConfig = {
  enabled: true,
  facts: [{ type: 'preference' }],
};

describe('tier presets', () => {
  it('holds the preset table of the issue', () => {
    expect(
      BUDGET_TIERS.map((tier) => {
        const { learnEvery, linkRelationships, tidyUp, analyzeFeedbackEvery, depth } =
          TIER_PRESETS[tier];
        return [tier, learnEvery, linkRelationships, tidyUp, analyzeFeedbackEvery, depth];
      })
    ).toEqual([
      ['light', '48h', true, { enabled: false }, '7d', undefined],
      [
        'normal',
        '24h',
        true,
        { enabled: true, every: '24h' },
        '24h',
        { neighbors: 5, sweepSize: 200 },
      ],
      [
        'heavy',
        '6h',
        true,
        { enabled: true, every: '6h' },
        '12h',
        { neighbors: 10, sweepSize: 500 },
      ],
    ]);
  });

  it('never presets the Tidy up mode', () => {
    for (const tier of BUDGET_TIERS) {
      expect(JSON.stringify(TIER_PRESETS[tier])).not.toContain('mode');
    }
  });
});

describe('the settings model', () => {
  it('declares every knob once, under its own id', () => {
    expect(Object.keys(KNOB_MODEL).sort()).toEqual([...KNOB_IDS].sort());
    for (const id of KNOB_IDS) {
      expect(KNOB_MODEL[id].key).toBe(id);
    }
  });

  it('declares every key of a dreaming config once, with its group, level, targets and intent', () => {
    const everyKey = [
      'enabled',
      'schedule.interval',
      'instructions',
      'connector_id',
      'settle_minutes',
      'facts',
      'entities',
      'relationships',
      'maintenance.enabled',
      'maintenance.mode',
      'maintenance.schedule.interval',
      'maintenance.neighbors',
      'maintenance.sweep_size',
      'maintenance.conflict_resolution',
      'maintenance.max_stale_removals_percent',
      'maintenance.max_model_removals_percent',
    ];
    expect(Object.keys(DREAMING_CONFIG_MODEL).sort()).toEqual([...everyKey].sort());
    for (const [key, entry] of Object.entries(DREAMING_CONFIG_MODEL)) {
      expect(entry.key).toBe(key);
      expect(entry.intent).toBe(`dreaming.${key}`);
      expect(['effort_and_cost', 'dreaming']).toContain(entry.group);
      expect(['simple', 'advanced', 'api_only', 'deprecated']).toContain(entry.level);
    }
  });

  it('marks the deprecated intent fields', () => {
    expect(
      Object.values(DREAMING_CONFIG_MODEL)
        .filter(({ level }) => level === 'deprecated')
        .map(({ key }) => key)
        .sort()
    ).toEqual(['maintenance.enabled', 'maintenance.schedule.interval', 'schedule.interval']);
  });
});

describe('knobValuesOf', () => {
  it('fills defaults for an AI index that never set anything', () => {
    expect(knobValuesOf({})).toEqual({
      dreaming: false,
      learnEvery: '24h',
      linkRelationships: true,
      tidyUp: { enabled: false, every: '24h', mode: 'report' },
    });
  });

  it('reads the intent from the canonical homes', () => {
    expect(
      knobValuesOf({
        dreaming: {
          ...dreaming,
          schedule: { interval: '6h' },
          maintenance: { enabled: true, mode: 'apply', schedule: { interval: '12h' } },
        },
        feedback_analysis: { enabled: true, schedule: { interval: '7d' } },
        run_automations: { link_relationships: false },
      })
    ).toEqual({
      dreaming: true,
      learnEvery: '6h',
      linkRelationships: false,
      tidyUp: { enabled: true, every: '12h', mode: 'apply' },
      analyzeFeedbackEvery: '7d',
    });
  });
});

describe('overwritesOfTier and matchTier', () => {
  const normalValues = () =>
    knobValuesOf({
      dreaming: {
        ...dreaming,
        schedule: { interval: '1d' },
        maintenance: { enabled: true, schedule: { interval: '24h' } },
      },
      feedback_analysis: { enabled: true, schedule: { interval: '24h' } },
    });

  it('matches the tier whose settings equal the values, comparing intervals by duration', () => {
    expect(matchTier(normalValues())).toBe('normal');
  });

  it('lists only what a tier changes', () => {
    expect(overwritesOfTier('heavy', normalValues())).toEqual([
      { knob: 'learn_every', now: '1d', after: '6h' },
      { knob: 'tidy_up', now: 'Every 24h', after: 'Every 6h' },
      { knob: 'analyze_feedback_every', now: '24h', after: '12h' },
    ]);
    expect(overwritesOfTier('normal', normalValues())).toEqual([]);
  });

  it('lists a mixed Learn every even when the intent equals the tier', () => {
    expect(
      overwritesOfTier('normal', normalValues(), { mixedLearnEvery: 'Mixed (6h, 24h)' })
    ).toEqual([{ knob: 'learn_every', now: 'Mixed (6h, 24h)', after: '24h' }]);
  });
});

describe('Link relationships', () => {
  it('is on in every tier', () => {
    for (const tier of BUDGET_TIERS) {
      expect(TIER_PRESETS[tier].linkRelationships).toBe(true);
    }
  });

  it('is neither listed as an overwrite nor a reason a tier does not match', () => {
    const values = knobValuesOf({
      dreaming: {
        enabled: true,
        facts: [{ type: 'preference' }],
        schedule: { interval: '24h' },
        maintenance: { enabled: true, schedule: { interval: '24h' } },
      },
      run_automations: { link_relationships: false },
    });

    expect(values.linkRelationships).toBe(false);
    expect(overwritesOfTier('normal', values)).toEqual([]);
    expect(matchTier(values)).toBe('normal');
  });
});

describe('budgetOf', () => {
  const values = knobValuesOf({
    dreaming: {
      ...dreaming,
      maintenance: { enabled: true, schedule: { interval: '24h' } },
    },
  });

  it('reads a stored tier its settings still equal as that tier', () => {
    expect(budgetOf({ stored: { budget: 'normal' }, values, deviates: false })).toEqual({
      budget: 'normal',
    });
  });

  it('reads a stored tier its settings differ from as Custom based on it', () => {
    expect(budgetOf({ stored: { budget: 'heavy' }, values, deviates: false })).toEqual({
      budget: 'custom',
      basedOn: 'heavy',
    });
  });

  it('reads an edited or paused automation as Custom', () => {
    expect(budgetOf({ stored: { budget: 'normal' }, values, deviates: true })).toEqual({
      budget: 'custom',
      basedOn: 'normal',
    });
  });

  it('keeps a stored Custom with the tier it started from', () => {
    expect(
      budgetOf({ stored: { budget: 'custom', based_on: 'light' }, values, deviates: false })
    ).toEqual({ budget: 'custom', basedOn: 'light' });
  });

  it('matches an index with no stored budget to a tier, else Custom based on Normal', () => {
    expect(budgetOf({ stored: undefined, values, deviates: false })).toEqual({ budget: 'normal' });
    expect(
      budgetOf({
        stored: undefined,
        values: { ...values, learnEvery: '3h' },
        deviates: false,
      })
    ).toEqual({ budget: 'custom', basedOn: 'normal' });
  });
});

describe('intervals', () => {
  it('compares intervals by duration', () => {
    expect(sameInterval('24h', '1d')).toBe(true);
    expect(sameInterval('24h', '6h')).toBe(false);
    expect(sameInterval(undefined, undefined)).toBe(true);
    expect(sameInterval('24h', undefined)).toBe(false);
  });

  it('writes whole weeks as days, whole hours as hours, the rest as minutes', () => {
    expect(minutesToInterval(10080)).toBe('7d');
    expect(minutesToInterval(2880)).toBe('48h');
    expect(minutesToInterval(360)).toBe('6h');
    expect(minutesToInterval(90)).toBe('90m');
  });
});
