/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { RunSettingsValidationError } from './errors';
import {
  applyBudgetOnFirstSetup,
  applyTierToDreaming,
  overwritesOf,
  tierBlockedReason,
  planRunSettings,
} from './translate';
import { aiIndexOf, normalDreaming } from './test_helpers';

const configured = aiIndexOf({
  dreaming: {
    ...normalDreaming,
    maintenance: { enabled: true, mode: 'apply', schedule: { interval: '24h' } },
  },
  feedback_analysis: { enabled: true, schedule: { interval: '24h' } },
  run_automations: { budget: 'normal' },
});

describe('the maintenance removal limits', () => {
  const limited = aiIndexOf({
    dreaming: {
      ...normalDreaming,
      maintenance: {
        enabled: true,
        mode: 'apply',
        schedule: { interval: '24h' },
        max_stale_removals_percent: 20,
        max_model_removals_percent: 10,
      },
    },
    run_automations: { budget: 'normal' },
  });
  const limits = { max_stale_removals_percent: 20, max_model_removals_percent: 10 };

  it('passes them through a tier write, whichever tier', () => {
    for (const budget of ['light', 'normal', 'heavy'] as const) {
      expect(planRunSettings(limited, { budget }).patch.dreaming?.maintenance).toMatchObject(
        limits
      );
    }
  });

  it('passes them through the Tidy up knob', () => {
    const { patch } = planRunSettings(limited, {
      knobs: { tidy_up: { enabled: true, every: '6h', mode: 'report' } },
    });

    expect(patch.dreaming?.maintenance).toMatchObject({
      ...limits,
      mode: 'report',
      schedule: { interval: '6h' },
    });
  });

  it('passes them through the depth a Custom budget takes from another tier', () => {
    const { patch } = planRunSettings(limited, {
      budget: 'custom',
      based_on: 'heavy',
      knobs: { learn_every: '3h' },
    });

    expect(patch.dreaming?.maintenance).toMatchObject({ ...limits, neighbors: 10 });
  });
});

describe('planRunSettings', () => {
  describe('a tier', () => {
    it('writes the preset of Heavy onto the dreaming config, Link relationships and feedback analysis', () => {
      const { patch, mode } = planRunSettings(configured, { budget: 'heavy' });
      expect(mode).toBe('intent');
      expect(patch.dreaming).toMatchObject({
        enabled: true,
        schedule: { interval: '6h' },
        maintenance: {
          enabled: true,
          schedule: { interval: '6h' },
          neighbors: 10,
          sweep_size: 500,
        },
      });
      expect(patch.run_automations).toEqual({ budget: 'heavy', link_relationships: true });
      expect(patch.feedback_analysis).toMatchObject({ schedule: { interval: '12h' } });
    });

    it('sets the feedback analysis interval on an explicit tier choice before dreaming is set up', () => {
      const notSetUp = aiIndexOf({
        feedback_analysis: { enabled: true, schedule: { interval: '6h' } },
      });

      const { patch } = planRunSettings(notSetUp, { budget: 'normal' });

      expect(patch.feedback_analysis).toMatchObject({ schedule: { interval: '24h' } });
      expect(patch.dreaming).toBeUndefined();
      expect(patch.run_automations).toEqual({ budget: 'normal' });
    });

    it('lists the feedback interval for such a tier choice in the confirm list', () => {
      const notSetUp = aiIndexOf({
        feedback_analysis: { enabled: true, schedule: { interval: '6h' } },
      });

      expect(overwritesOf(notSetUp, 'normal', undefined)).toEqual([
        { knob: 'analyze_feedback_every', now: '6h', after: '24h' },
      ]);
    });

    it('only stores the budget for the automatic write of the first dreaming save', () => {
      const notSetUp = aiIndexOf({
        feedback_analysis: { enabled: true, schedule: { interval: '6h' } },
      });

      const { patch } = planRunSettings(notSetUp, { budget: 'normal', budget_only: true });

      expect(patch).toEqual({
        run_automations: { budget: 'normal', feedback_kept_interval: '6h' },
      });
    });

    it("does not mark an interval as kept when it already is the tier's", () => {
      const notSetUp = aiIndexOf({
        feedback_analysis: { enabled: true, schedule: { interval: '24h' } },
      });

      expect(planRunSettings(notSetUp, { budget: 'normal', budget_only: true }).patch).toEqual({
        run_automations: { budget: 'normal' },
      });
    });

    it('clears the kept interval on an explicit tier choice and on a feedback interval write', () => {
      const kept = {
        ...configured,
        run_automations: { budget: 'normal' as const, feedback_kept_interval: '6h' },
      };

      expect(planRunSettings(kept, { budget: 'light' }).patch.run_automations).not.toHaveProperty(
        'feedback_kept_interval'
      );
      expect(
        planRunSettings(kept, { knobs: { analyze_feedback_every: '12h' } }).patch.run_automations
      ).not.toHaveProperty('feedback_kept_interval');
    });

    it('reports why a tier is blocked by the signal window of feedback analysis', () => {
      const shortWindow = {
        ...configured,
        feedback_analysis: {
          enabled: true,
          schedule: { interval: '1h' },
          signal_time_range: { type: 'relative' as const, from: 'now-1d' },
        },
      };

      expect(tierBlockedReason(shortWindow, 'light')).toMatch(/signal time range/);
      expect(tierBlockedReason(shortWindow, 'normal')).toBeUndefined();
      expect(tierBlockedReason(aiIndexOf(), 'light')).toBeUndefined();
    });

    it('rejects a tier that would stretch the schedule of feedback analysis past its signal window', () => {
      const shortWindow = {
        ...configured,
        feedback_analysis: {
          enabled: true,
          schedule: { interval: '1h' },
          signal_time_range: { type: 'relative' as const, from: 'now-1d' },
        },
      };

      expect(() => planRunSettings(shortWindow, { budget: 'light' })).toThrow(
        RunSettingsValidationError
      );
      expect(
        planRunSettings(shortWindow, { budget: 'normal' }).patch.feedback_analysis
      ).toBeDefined();
    });

    it('rejects an Analyze feedback every the signal window does not cover', () => {
      const shortWindow = {
        ...configured,
        feedback_analysis: {
          enabled: true,
          signal_time_range: { type: 'relative' as const, from: 'now-2d' },
        },
      };

      expect(() =>
        planRunSettings(shortWindow, { knobs: { analyze_feedback_every: '7d' } })
      ).toThrow(/signal time range/);
      expect(
        planRunSettings(shortWindow, { knobs: { analyze_feedback_every: '24h' } }).patch
          .feedback_analysis
      ).toBeDefined();
    });

    it('turns relationships back on with any tier, although it is not listed as a change', () => {
      const off = {
        ...configured,
        run_automations: {
          budget: 'custom' as const,
          based_on: 'normal' as const,
          link_relationships: false,
        },
      };

      for (const tier of ['light', 'normal', 'heavy'] as const) {
        expect(planRunSettings(off, { budget: tier }).patch.run_automations).toMatchObject({
          budget: tier,
          link_relationships: true,
        });
      }
      expect(overwritesOf(off, 'light', undefined).map(({ knob }) => knob)).not.toContain(
        'link_relationships'
      );
    });

    it('keeps the Tidy up mode the user chose', () => {
      const { patch } = planRunSettings(configured, { budget: 'light' });
      expect(patch.dreaming?.maintenance).toMatchObject({ enabled: false, mode: 'apply' });
    });

    it('writes Light with the default depth, and relationships on like every tier', () => {
      const { patch } = planRunSettings(configured, { budget: 'light' });
      expect(patch.dreaming?.schedule).toEqual({ interval: '48h' });
      expect(patch.dreaming?.maintenance).not.toHaveProperty('neighbors');
      expect(patch.dreaming?.maintenance).not.toHaveProperty('sweep_size');
      expect(patch.run_automations?.link_relationships).toBe(true);
      expect(patch.feedback_analysis?.schedule).toEqual({ interval: '7d' });
    });

    it('turns dreaming back on when it is configured but off', () => {
      const off = { ...configured, dreaming: { ...configured.dreaming!, enabled: false } };
      expect(planRunSettings(off, { budget: 'normal' }).patch.dreaming?.enabled).toBe(true);
    });

    it('stores only the budget on an index that never set dreaming up', () => {
      const { patch } = planRunSettings(aiIndexOf(), { budget: 'heavy' });
      expect(patch).toEqual({ run_automations: { budget: 'heavy' } });
    });

    it('drops the tier a Custom budget was based on', () => {
      const custom = {
        ...configured,
        run_automations: { budget: 'custom' as const, based_on: 'light' as const },
      };
      expect(planRunSettings(custom, { budget: 'normal' }).patch.run_automations).toMatchObject({
        budget: 'normal',
      });
      expect(
        planRunSettings(custom, { budget: 'normal' }).patch.run_automations
      ).not.toHaveProperty('based_on');
    });
  });

  describe('knobs', () => {
    it('writes the knob to its intent home, makes the budget Custom based on the tier, and forces its targets', () => {
      const plan = planRunSettings(configured, { knobs: { learn_every: '6h' } });
      expect(plan.mode).toBe('preserve');
      expect(plan.patch.dreaming?.schedule).toEqual({ interval: '6h' });
      expect(plan.patch.run_automations).toMatchObject({ budget: 'custom', based_on: 'normal' });
      expect(plan.intervalOverrides).toEqual({
        dreaming: '6h',
        transcript_dreaming: '6h',
        relationships: '6h',
      });
    });

    it('writes Link relationships to run_automations and leaves the dreaming config alone', () => {
      const { patch } = planRunSettings(configured, { knobs: { link_relationships: false } });
      expect(patch.dreaming).toBeUndefined();
      expect(patch.run_automations).toMatchObject({ link_relationships: false, budget: 'custom' });
    });

    it('writes Tidy up on, interval and mode together', () => {
      const { patch, intervalOverrides } = planRunSettings(configured, {
        knobs: { tidy_up: { enabled: true, every: '12h', mode: 'report' } },
      });
      expect(patch.dreaming?.maintenance).toMatchObject({
        enabled: true,
        mode: 'report',
        schedule: { interval: '12h' },
      });
      expect(intervalOverrides).toEqual({ tidy_up: '12h' });
    });

    it('writes Analyze feedback every to the feedback analysis config', () => {
      const { patch, intervalOverrides } = planRunSettings(configured, {
        knobs: { analyze_feedback_every: '7d' },
      });
      expect(patch.feedback_analysis?.schedule).toEqual({ interval: '7d' });
      expect(intervalOverrides).toEqual({ feedback_analysis: '7d' });
    });

    it('turns Dreaming off without touching the choices it remembers', () => {
      const { patch } = planRunSettings(configured, { knobs: { dreaming: false } });
      expect(patch.dreaming).toMatchObject({
        enabled: false,
        maintenance: { enabled: true },
      });
      expect(patch.run_automations?.link_relationships).toBeUndefined();
    });

    it('carries the maintenance depth of the tier Custom starts from, as saving the tier first does', () => {
      const heavy = planRunSettings(configured, { budget: 'heavy' }).patch.dreaming;
      const custom = planRunSettings(configured, {
        budget: 'custom',
        based_on: 'heavy',
        knobs: { learn_every: '3h' },
      }).patch.dreaming;

      expect(custom?.maintenance).toMatchObject({
        neighbors: heavy?.maintenance?.neighbors,
        sweep_size: heavy?.maintenance?.sweep_size,
      });
    });

    it('leaves the depth of an AI index without a stored budget alone, whatever tier Custom is based on', () => {
      const unbudgeted = aiIndexOf({
        dreaming: {
          ...normalDreaming,
          maintenance: {
            enabled: true,
            mode: 'apply',
            schedule: { interval: '13h' },
            neighbors: 7,
            sweep_size: 123,
          },
        },
      });

      const { patch } = planRunSettings(unbudgeted, {
        budget: 'custom',
        based_on: 'normal',
        knobs: { learn_every: '3h' },
      });

      expect(patch.dreaming?.maintenance).toMatchObject({ neighbors: 7, sweep_size: 123 });
    });

    it('leaves the depth alone when Custom is based on the tier already stored', () => {
      const { patch } = planRunSettings(configured, {
        budget: 'custom',
        based_on: 'normal',
        knobs: { learn_every: '3h' },
      });

      expect(patch.dreaming?.maintenance).toEqual(configured.dreaming?.maintenance);
    });

    it('keeps the tier a Custom budget started from', () => {
      const custom = {
        ...configured,
        run_automations: { budget: 'custom' as const, based_on: 'heavy' as const },
      };
      expect(
        planRunSettings(custom, { knobs: { learn_every: '3h' } }).patch.run_automations
      ).toMatchObject({ budget: 'custom', based_on: 'heavy' });
    });

    it.each([
      ['an interval below the floor', { learn_every: '5m' }, configured],
      ['a malformed interval', { tidy_up: { every: 'often' } }, configured],
      ['a memory knob before dreaming is set up', { learn_every: '6h' }, aiIndexOf()],
      [
        'Dreaming on without a type to build',
        { dreaming: true },
        aiIndexOf({ dreaming: { enabled: false } }),
      ],
      [
        'feedback analysis that is not set up',
        { analyze_feedback_every: '7d' },
        aiIndexOf({ dreaming: normalDreaming }),
      ],
    ])('rejects %s', (_name, knobs, aiIndex) => {
      expect(() => planRunSettings(aiIndex, { knobs })).toThrow(RunSettingsValidationError);
    });
  });
});

describe('overwritesOf', () => {
  it('lists what the tier changes, including dreaming that is off', () => {
    const off = { ...configured, dreaming: { ...configured.dreaming!, enabled: false } };
    expect(overwritesOf(off, 'heavy', undefined).map(({ knob }) => knob)).toEqual([
      'dreaming',
      'learn_every',
      'tidy_up',
      'analyze_feedback_every',
    ]);
  });

  it('lists nothing for dreaming that is not set up', () => {
    expect(overwritesOf(aiIndexOf(), 'heavy', undefined)).toEqual([]);
  });
});

describe('applyTierToDreaming', () => {
  it('does not turn maintenance on when there is nothing to build', () => {
    expect(applyTierToDreaming({ enabled: false }, 'heavy')).toMatchObject({
      enabled: false,
      maintenance: { enabled: false },
    });
  });
});

describe('applyBudgetOnFirstSetup', () => {
  const notSetUp = aiIndexOf({ run_automations: { budget: 'heavy' } });
  const config = { enabled: true, facts: [{ type: 'preference' }] };

  it('lands the first setup on the stored tier', () => {
    const { dreaming, runAutomations } = applyBudgetOnFirstSetup(notSetUp, config);
    expect(dreaming.schedule).toEqual({ interval: '6h' });
    expect(dreaming.maintenance).toMatchObject({ enabled: true, schedule: { interval: '6h' } });
    expect(runAutomations).toEqual({ budget: 'heavy', link_relationships: true });
  });

  it('leaves what the config sets alone', () => {
    const { dreaming } = applyBudgetOnFirstSetup(notSetUp, {
      ...config,
      schedule: { interval: '2h' },
    });
    expect(dreaming.schedule).toEqual({ interval: '2h' });
  });

  it.each([
    ['dreaming is already set up', configured],
    ['no tier is stored', aiIndexOf()],
    ['the budget is Custom', aiIndexOf({ run_automations: { budget: 'custom' } })],
  ])('does nothing when %s', (_name, current) => {
    expect(applyBudgetOnFirstSetup(current, config)).toEqual({ dreaming: config });
  });
});
