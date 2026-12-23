/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  createInitialNightshiftSetupState,
  type NightshiftSetupState,
} from '@kbn/significant-events-plugin/common';
import {
  getAutomaticItems,
  getManualItems,
  getToolsProgress,
  hasSlackAutomation,
  isChecklistComplete,
} from './setup_checklist_model';

const state = (overrides: Partial<NightshiftSetupState>): NightshiftSetupState => ({
  ...createInitialNightshiftSetupState(),
  ...overrides,
});

const statuses = (items: Array<{ id: string; status: string }>) =>
  Object.fromEntries(items.map(({ id, status }) => [id, status]));

describe('getAutomaticItems', () => {
  it('shows every step as pending before the setup ran', () => {
    expect(
      statuses(getAutomaticItems({ setup: undefined, hasSignificantEventsAutomation: false }))
    ).toEqual({ sources: 'pending', knowledge: 'pending', automation: 'pending' });
  });

  it('follows a setup that is discovering sources', () => {
    const items = getAutomaticItems({
      setup: state({
        status: 'running',
        discovery: { ...createInitialNightshiftSetupState().discovery, status: 'running' },
      }),
      hasSignificantEventsAutomation: true,
    });

    expect(statuses(items)).toEqual({
      sources: 'running',
      knowledge: 'pending',
      automation: 'done',
    });
    expect(items[0].detail).toBe('Discovering sources…');
  });

  it('counts the sources created and the generations started', () => {
    const items = getAutomaticItems({
      setup: state({
        status: 'completed',
        discovery: {
          ...createInitialNightshiftSetupState().discovery,
          status: 'completed',
          createdSourceIds: ['a', 'b', 'c'],
        },
        generation: {
          status: 'completed',
          scheduledSourceIds: ['a', 'b', 'c'],
          failedSourceIds: [],
        },
      }),
      hasSignificantEventsAutomation: true,
    });

    expect(statuses(items)).toEqual({ sources: 'done', knowledge: 'done', automation: 'done' });
    expect(items[0].detail).toBe('3 sources created');
    expect(items[1].detail).toContain('Started for 3 sources');
  });

  it('is done, not stuck, when the space already had every source', () => {
    const items = getAutomaticItems({
      setup: state({
        status: 'completed',
        discovery: { ...createInitialNightshiftSetupState().discovery, status: 'completed' },
        generation: { ...createInitialNightshiftSetupState().generation, status: 'skipped' },
      }),
      hasSignificantEventsAutomation: false,
    });

    expect(statuses(items)).toEqual({ sources: 'done', knowledge: 'done', automation: 'pending' });
  });

  it('shows why discovery failed and leaves generation waiting', () => {
    const items = getAutomaticItems({
      setup: state({
        status: 'failed',
        discovery: {
          ...createInitialNightshiftSetupState().discovery,
          status: 'failed',
          error: { code: 'no_model', message: 'No model is available' },
        },
        generation: { ...createInitialNightshiftSetupState().generation, status: 'skipped' },
      }),
      hasSignificantEventsAutomation: false,
    });

    expect(statuses(items)).toEqual({
      sources: 'failed',
      knowledge: 'pending',
      automation: 'pending',
    });
    expect(items[0].detail).toBe('No model is available');
  });
});

describe('getManualItems', () => {
  const connected = { status: 'connected' as const };

  it('keeps an integration the deployment does not offer on the list, with the reason', () => {
    const items = getManualItems({
      github: { id: 'github', status: 'unavailable' },
      slack: { id: 'slack', status: 'unavailable' },
      hasSlackAutomation: false,
    });

    expect(statuses(items)).toEqual({
      github: 'pending',
      slack: 'pending',
      slackAutomation: 'pending',
    });
    expect(items.every(({ detail }) => Boolean(detail))).toBe(true);
  });

  it('treats a Slack workspace without channels as not connected yet', () => {
    const items = getManualItems({
      github: { id: 'github', ...connected },
      slack: { id: 'slack', status: 'needsChannels' },
      hasSlackAutomation: false,
    });

    expect(statuses(items)).toEqual({
      github: 'done',
      slack: 'pending',
      slackAutomation: 'pending',
    });
  });
});

describe('getToolsProgress', () => {
  it('counts Slack only once an automation uses it, and leaves out a tool the deployment lacks', () => {
    const github = { id: 'github' as const, status: 'connected' as const };
    const slack = { id: 'slack' as const, status: 'connected' as const };

    expect(getToolsProgress({ github, slack, hasSlackAutomation: false })).toEqual({
      done: 1,
      total: 2,
    });
    expect(getToolsProgress({ github, slack, hasSlackAutomation: true })).toEqual({
      done: 2,
      total: 2,
    });
    expect(
      getToolsProgress({
        github,
        slack: { id: 'slack', status: 'unavailable' },
        hasSlackAutomation: false,
      })
    ).toEqual({ done: 1, total: 1 });
  });
});

describe('hasSlackAutomation', () => {
  it('counts an automation that listens to Slack or posts to it', () => {
    const alert = { trigger: { rows: [{ kind: 'alert' }] } };
    expect(hasSlackAutomation([{ ...alert, completions: [] }])).toBe(false);
    expect(hasSlackAutomation([{ ...alert, completions: [{ action: 'post_to_slack' }] }])).toBe(
      true
    );
    expect(hasSlackAutomation([{ trigger: { rows: [{ kind: 'slack' }] }, completions: [] }])).toBe(
      true
    );
  });
});

describe('isChecklistComplete', () => {
  it('hides only when every step is done', () => {
    expect(isChecklistComplete([{ status: 'done' }, { status: 'done' }])).toBe(true);
    expect(isChecklistComplete([{ status: 'done' }, { status: 'pending' }])).toBe(false);
    expect(isChecklistComplete([])).toBe(false);
  });
});
