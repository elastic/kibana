/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ActivityStep, ProcessStep } from '../activity/types';
import {
  buildTimelineEntries,
  collapseRepeats,
  describePermissionChange,
  getMostCommonName,
} from './timeline_rows';

const process = (
  id: string,
  at: string,
  name: string,
  extra: Partial<ProcessStep> = {}
): ProcessStep => ({
  kind: 'process',
  timestamp: at,
  process: {
    entityId: id,
    timestamp: at,
    name,
    commandLine: `${name} --x`,
    ancestry: [],
    unorderedArgs: [],
  } as unknown as ProcessStep['process'],
  isAgentProcess: false,
  isSetup: false,
  ...extra,
});

describe('describePermissionChange', () => {
  it('says what the record says changed, in words, and only that it changed when the record says no more', () => {
    expect(describePermissionChange('bypassPermissions')).toBe(
      'Permission prompts turned off for this conversation.'
    );
    expect(describePermissionChange('somethingNew')).toBe(
      'The permission mode changed to “somethingNew”.'
    );
    expect(describePermissionChange(undefined)).toBe(
      "The permission mode changed. The record doesn't say to what."
    );
    expect(describePermissionChange(undefined)).not.toContain('permission_mode_changed');
  });
});

describe('buildTimelineEntries', () => {
  const steps: ActivityStep[] = [
    { kind: 'prompt', timestamp: '2026-12-07T04:00:00Z', text: 'Fix it', isMock: false },
    process('p1', '2026-12-07T04:00:01Z', 'git'),
    process('p2', '2026-12-07T04:00:02Z', 'git'),
    process('p3', '2026-12-07T04:00:03Z', 'rg'),
    {
      kind: 'otel_event',
      timestamp: '2026-12-07T04:00:04Z',
      eventName: 'permission_mode_changed',
      toMode: 'bypassPermissions',
      isMock: false,
    },
    process('p4', '2026-12-07T04:00:05Z', 'env'),
    process('alerting', '2026-12-07T04:00:06Z', 'build-helper'),
  ];
  const alertSteps = new Map([
    ['alerting', [{ id: 'a', timestamp: '', ancestry: [], severity: 'critical' }]],
  ]);

  it('leads with the conversation events and folds a run of processes between them', () => {
    const entries = buildTimelineEntries({ steps, alertSteps });
    expect(entries.map(({ kind }) => kind)).toEqual([
      'prompt',
      'fold',
      'permission',
      'process',
      'process',
    ]);
    const fold = entries[1];
    expect(fold.kind === 'fold' && fold.processes).toHaveLength(3);
  });

  it('keeps a process that raised an alert on its own, with its alert', () => {
    const entries = buildTimelineEntries({ steps, alertSteps });
    const last = entries[entries.length - 1];
    expect(last.kind === 'process' && last.alerts).toHaveLength(1);
  });

  it('counts the repeats of one command line and names what most of a fold is', () => {
    const folded = [process('a', 't', 'git'), process('b', 't', 'git'), process('c', 't', 'rg')];
    expect(collapseRepeats(folded).map(({ commandLine, count }) => [commandLine, count])).toEqual([
      ['git --x', 2],
      ['rg --x', 1],
    ]);
    expect(getMostCommonName(folded)).toBe('git');
  });
});
