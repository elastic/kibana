/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { get } from 'lodash';
import { validateDreamingConfig, type AiIndexDreamingConfig } from './dreaming';
import {
  BUDGET_TIERS,
  BUDGET_TIER_TABLE,
  applyBudgetTier,
  budgetOf,
  resolveBudget,
} from './dreaming_budget';

const baseConfig: AiIndexDreamingConfig = {
  enabled: false,
  facts: [{ type: 'preference' }],
  instructions: 'Remember things.',
  connector_id: 'my-connector',
  maintenance: { enabled: false, mode: 'apply' },
};

describe('the budget tier table', () => {
  it.each(BUDGET_TIERS)('builds a valid config from %s on a config with one fact type', (tier) => {
    const applied = applyBudgetTier(baseConfig, tier);

    expect(validateDreamingConfig(applied)).toBeUndefined();
    expect(applied.enabled).toBe(true);
    for (const { path, value } of BUDGET_TIER_TABLE[tier].settings) {
      expect(path.startsWith('dreaming.')).toBe(true);
      expect(get({ dreaming: applied }, path)).toEqual(value);
    }
  });

  it('keeps dreaming on in every tier', () => {
    for (const tier of BUDGET_TIERS) {
      expect(
        BUDGET_TIER_TABLE[tier].settings.find(({ path }) => path === 'dreaming.enabled')?.value
      ).toBe(true);
    }
  });

  it('never writes the connector or the maintenance mode', () => {
    for (const tier of BUDGET_TIERS) {
      const paths = BUDGET_TIER_TABLE[tier].settings.map(({ path }) => path);
      expect(paths).not.toContain('dreaming.connector_id');
      expect(paths).not.toContain('dreaming.maintenance.mode');
      const applied = applyBudgetTier(baseConfig, tier);
      expect(applied.connector_id).toBe('my-connector');
      expect(applied.maintenance?.mode).toBe('apply');
    }
  });

  it('does not change the config it is applied to', () => {
    const before = JSON.stringify(baseConfig);
    applyBudgetTier(baseConfig, 'heavy');
    expect(JSON.stringify(baseConfig)).toBe(before);
  });

  it('gives each tier the values of the issue', () => {
    const heavy = applyBudgetTier(baseConfig, 'heavy');
    expect(heavy.schedule?.interval).toBe('6h');
    expect(heavy.maintenance).toEqual({
      enabled: true,
      mode: 'apply',
      schedule: { interval: '6h' },
      sweep_size: 500,
      neighbors: 10,
    });
    expect(applyBudgetTier(baseConfig, 'light').schedule?.interval).toBe('48h');
    expect(applyBudgetTier(baseConfig, 'light').maintenance?.enabled).toBe(false);
    expect(BUDGET_TIER_TABLE.light.relationships).toBe(false);
    expect(BUDGET_TIER_TABLE.normal.relationships).toBe(true);
  });
});

describe('resolveBudget', () => {
  it('overwrites the settings a requested tier lists', () => {
    const { dreaming, budget } = resolveBudget({
      stored: {},
      incoming: { ...baseConfig, schedule: { interval: '2h' } },
      requested: 'heavy',
    });
    expect(budget).toBe('heavy');
    expect(dreaming.schedule?.interval).toBe('6h');
    expect(dreaming.maintenance?.sweep_size).toBe(500);
  });

  it('keeps the config as sent for a requested Custom', () => {
    const incoming = { ...baseConfig, schedule: { interval: '2h' } };
    expect(resolveBudget({ stored: { budget: 'heavy' }, incoming, requested: 'custom' })).toEqual({
      dreaming: incoming,
      budget: 'custom',
    });
  });

  it('keeps the tier when the config resends the same values, with defaults and other spellings', () => {
    const stored = applyBudgetTier(baseConfig, 'normal');
    const resent: AiIndexDreamingConfig = {
      ...stored,
      schedule: { interval: '1440m' },
      maintenance: { enabled: true, mode: 'apply' },
    };
    expect(
      resolveBudget({ stored: { budget: 'normal', dreaming: stored }, incoming: resent })
    ).toEqual({ dreaming: resent, budget: 'normal' });
  });

  it('keeps the tier when only content changes', () => {
    const stored = applyBudgetTier(baseConfig, 'heavy');
    const incoming = { ...stored, facts: [{ type: 'preference' }, { type: 'goal' }] };
    expect(resolveBudget({ stored: { budget: 'heavy', dreaming: stored }, incoming }).budget).toBe(
      'heavy'
    );
  });

  it('becomes Custom when a setting a tier lists changes', () => {
    const stored = applyBudgetTier(baseConfig, 'heavy');
    const incoming = {
      ...stored,
      maintenance: { ...stored.maintenance!, sweep_size: 300 },
    };
    expect(resolveBudget({ stored: { budget: 'heavy', dreaming: stored }, incoming }).budget).toBe(
      'custom'
    );
  });

  it('reads a missing budget as Custom and keeps it Custom', () => {
    expect(budgetOf({})).toBe('custom');
    expect(resolveBudget({ stored: { dreaming: baseConfig }, incoming: baseConfig }).budget).toBe(
      'custom'
    );
  });
});
