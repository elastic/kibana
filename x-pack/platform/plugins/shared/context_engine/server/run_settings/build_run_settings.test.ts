/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildRunSettings, mixedLearnEveryText } from './build_run_settings';
import { aiIndexOf, customObservation, managedObservation, normalDreaming } from './test_helpers';

const normalIndex = aiIndexOf({
  dreaming: normalDreaming,
  feedback_analysis: { enabled: true, schedule: { interval: '24h' } },
  run_automations: { budget: 'normal' },
});

const normalObservations = [
  managedObservation('dreaming'),
  managedObservation('transcript_dreaming'),
  managedObservation('relationships'),
  managedObservation('tidy_up'),
  managedObservation('feedback_analysis'),
];

describe('buildRunSettings', () => {
  it('reads a tier whose settings and workflows agree as that tier, active', () => {
    const settings = buildRunSettings({
      aiIndex: normalIndex,
      observations: [...normalObservations, customObservation()],
      memoryEnabled: true,
    });
    expect(settings.budget).toBe('normal');
    expect(settings.status).toBe('active');
    expect(settings.dreaming_status).toBe('active');
    expect(settings.counts).toEqual({ active_managed: 5, active_custom: 1, paused: 0 });
    expect(settings.knobs.learn_every).toMatchObject({ value: '24h', available: 'available' });
    expect(settings.workflows.find(({ kind }) => kind === 'tidy_up')).toMatchObject({
      edited: false,
      budget_controlled: true,
      interval: '24h',
    });
  });

  it('reads Learn every as Mixed with its sources when the workflows disagree, and the budget as Custom', () => {
    const observations = [
      managedObservation('dreaming'),
      managedObservation('transcript_dreaming', { intervalMinutes: 360 }),
      managedObservation('relationships'),
    ];
    const settings = buildRunSettings({ aiIndex: normalIndex, observations, memoryEnabled: true });
    expect(settings.knobs.learn_every.value).toBe('mixed');
    expect(settings.knobs.learn_every.mixed_sources).toEqual([
      { kind: 'dreaming', interval: '24h' },
      { kind: 'transcript_dreaming', interval: '6h' },
      { kind: 'relationships', interval: '24h' },
    ]);
    expect(settings.budget).toBe('custom');
    expect(settings.based_on).toBe('normal');
    expect(settings.workflows[1]).toMatchObject({ edited: true, budget_controlled: false });
    expect(mixedLearnEveryText(observations)).toBe('Mixed (6h, 24h)');
  });

  it('reads an automation disabled outside the page as partly paused and the budget as Custom', () => {
    const observations = [
      managedObservation('dreaming'),
      managedObservation('transcript_dreaming', { enabled: false }),
      customObservation(),
    ];
    const settings = buildRunSettings({ aiIndex: normalIndex, observations, memoryEnabled: true });
    expect(settings.status).toBe('partly_paused');
    expect(settings.dreaming_status).toBe('partly_paused');
    expect(settings.paused_automations).toEqual([
      expect.objectContaining({ kind: 'transcript_dreaming' }),
    ]);
    expect(settings.counts).toEqual({ active_managed: 1, active_custom: 1, paused: 1 });
    expect(settings.budget).toBe('custom');
  });

  it('never counts an invalid workflow as paused', () => {
    const observations = [
      managedObservation('dreaming'),
      customObservation({ enabled: false, valid: false }),
    ];
    const settings = buildRunSettings({ aiIndex: normalIndex, observations, memoryEnabled: true });
    expect(settings.counts.paused).toBe(0);
    expect(settings.paused_automations).toEqual([]);
    expect(settings.status).toBe('active');
    expect(settings.workflows[1]).toMatchObject({ valid: false });
  });

  it('reads a paused index as paused, not partly paused, and keeps the budget', () => {
    const observations = normalObservations.map((o) => ({ ...o, enabled: false }));
    const settings = buildRunSettings({
      aiIndex: {
        ...normalIndex,
        run_automations: { budget: 'normal', paused: true, paused_by: 'ana' },
      },
      observations,
      memoryEnabled: true,
    });
    expect(settings.status).toBe('paused');
    expect(settings.dreaming_status).toBe('paused');
    expect(settings.paused_automations).toEqual([]);
    expect(settings.budget).toBe('normal');
    expect(settings.pause).toEqual({ paused: true, paused_by: 'ana' });
  });

  it('reads an index with no stored budget and settings that match no tier as Custom based on Normal', () => {
    const settings = buildRunSettings({
      aiIndex: aiIndexOf({
        dreaming: { ...normalDreaming, schedule: { interval: '3h' } },
      }),
      observations: [managedObservation('dreaming', { intervalMinutes: 180 })],
      memoryEnabled: true,
    });
    expect(settings.budget).toBe('custom');
    expect(settings.based_on).toBe('normal');
    expect(settings.pause.paused).toBe(false);
  });

  it('reads dreaming turned off as Custom, paused, and disables the memory knobs that need it', () => {
    const settings = buildRunSettings({
      aiIndex: aiIndexOf({
        dreaming: { ...normalDreaming, enabled: false },
        run_automations: { budget: 'normal' },
      }),
      observations: [],
      memoryEnabled: true,
    });
    expect(settings.budget).toBe('custom');
    expect(settings.dreaming_status).toBe('paused');
    expect(settings.knobs.dreaming.available).toBe('available');
    expect(settings.knobs.learn_every.available).toBe('disabled');
    expect(settings.knobs.tidy_up.available).toBe('disabled');
  });

  it('does not read Custom because of a feedback interval that dreaming was set up beside', () => {
    const feedbackAt6h = {
      ...normalIndex,
      feedback_analysis: { enabled: true, schedule: { interval: '6h' } },
    };
    const observations = [
      managedObservation('dreaming'),
      managedObservation('transcript_dreaming'),
      managedObservation('relationships'),
      managedObservation('tidy_up'),
      managedObservation('feedback_analysis', { intervalMinutes: 360 }),
    ];

    const without = buildRunSettings({ aiIndex: feedbackAt6h, observations, memoryEnabled: true });
    const kept = buildRunSettings({
      aiIndex: {
        ...feedbackAt6h,
        run_automations: { budget: 'normal', feedback_kept_interval: '6h' },
      },
      observations,
      memoryEnabled: true,
    });

    expect(without.budget).toBe('custom');
    expect(kept.budget).toBe('normal');
    expect(kept.knobs.analyze_feedback_every.value).toBe('6h');
  });

  describe('a feedback interval that was kept at first setup', () => {
    const observationsAt = (minutes: number) => [
      managedObservation('dreaming'),
      managedObservation('transcript_dreaming'),
      managedObservation('relationships'),
      managedObservation('tidy_up'),
      managedObservation('feedback_analysis', { intervalMinutes: minutes }),
    ];
    const keptAt6h = (
      feedback: NonNullable<Parameters<typeof aiIndexOf>[0]>['feedback_analysis']
    ) => ({
      ...normalIndex,
      feedback_analysis: feedback,
      run_automations: { budget: 'normal' as const, feedback_kept_interval: '6h' },
    });

    it('reads Custom again once the feedback analysis API changes the interval', () => {
      const settings = buildRunSettings({
        aiIndex: keptAt6h({ enabled: true, schedule: { interval: '12h' } }),
        observations: observationsAt(720),
        memoryEnabled: true,
      });

      expect(settings.budget).toBe('custom');
    });

    it('reads Custom again when feedback analysis is turned off and on at a new interval', () => {
      const off = buildRunSettings({
        aiIndex: keptAt6h({ enabled: false }),
        observations: observationsAt(360).slice(0, 4),
        memoryEnabled: true,
      });
      const onAgain = buildRunSettings({
        aiIndex: keptAt6h({ enabled: true, schedule: { interval: '3h' } }),
        observations: observationsAt(180),
        memoryEnabled: true,
      });

      expect(off.budget).toBe('normal');
      expect(onAgain.budget).toBe('custom');
    });

    it('keeps reading the tier while feedback analysis still runs at the kept interval', () => {
      const settings = buildRunSettings({
        aiIndex: keptAt6h({ enabled: true, schedule: { interval: '6h' } }),
        observations: observationsAt(360),
        memoryEnabled: true,
      });

      expect(settings.budget).toBe('normal');
    });
  });

  describe('knob availability', () => {
    it('hides the memory knobs while memory is off', () => {
      const { knobs } = buildRunSettings({
        aiIndex: normalIndex,
        observations: [managedObservation('feedback_analysis')],
        memoryEnabled: false,
      });
      expect(knobs.dreaming.available).toBe('hidden');
      expect(knobs.learn_every.available).toBe('hidden');
      expect(knobs.link_relationships.available).toBe('hidden');
      expect(knobs.tidy_up.available).toBe('hidden');
      expect(knobs.analyze_feedback_every.available).toBe('available');
    });

    it('disables the memory knobs while dreaming is not set up and keeps the stored budget', () => {
      const settings = buildRunSettings({
        aiIndex: aiIndexOf({ run_automations: { budget: 'heavy' } }),
        observations: [],
        memoryEnabled: true,
      });
      expect(settings.knobs.learn_every.available).toBe('disabled');
      expect(settings.dreaming_status).toBe('not_set_up');
      expect(settings.budget).toBe('heavy');
      expect(settings.status).toBe('no_automations');
    });

    it('hides Analyze feedback every while feedback analysis is on but no workflow is installed for it', () => {
      const { knobs } = buildRunSettings({
        aiIndex: normalIndex,
        observations: normalObservations.filter(({ kind }) => kind !== 'feedback_analysis'),
        memoryEnabled: true,
      });
      expect(knobs.analyze_feedback_every).toEqual({ value: '24h', available: 'hidden' });
    });

    it('hides Analyze feedback every without feedback analysis', () => {
      const { knobs } = buildRunSettings({
        aiIndex: aiIndexOf({ dreaming: normalDreaming }),
        observations: [],
        memoryEnabled: true,
      });
      expect(knobs.analyze_feedback_every).toEqual({ value: null, available: 'hidden' });
    });
  });
});
