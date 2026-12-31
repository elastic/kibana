/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { BaselineComparisonResult } from '../../../../common/baseline_comparison';
import { TRIAGER_ANSWER_LIMITS } from '../../../../common/detection_triager_answer';
import { triageCandidate, triageCase } from '../../../test_utils/triager_fixtures';
import { buildTemplate } from './template';

const baseline = (overrides: Partial<BaselineComparisonResult> = {}): BaselineComparisonResult => ({
  comparison: 'above_normal',
  samples: 30,
  excluded_samples: 0,
  median: 2,
  mad: 1,
  threshold: 6,
  unit_known: true,
  reason: 'over the band',
  ...overrides,
});

const memberOf = (title: string, name: string, importance: number) => ({
  title,
  entity: { type: 'service', name },
  importance,
});

const signalOf = (overrides: Record<string, unknown> = {}) => ({
  title: 'Error spike',
  entity: { type: 'service', name: 'api' },
  importance: 50,
  measure: { value: 12, unit: 'errors', meaning: 'errors per minute' },
  ...overrides,
});

const caseOf = (triagerCase: Record<string, unknown> = {}) =>
  triageCase(triageCandidate('a'), { signal: signalOf(), ...triagerCase }).triagerCase;

describe('buildTemplate', () => {
  it('names the signal, its entity and its value, and says no model wrote it', () => {
    const { title, summary, severity } = buildTemplate({ triagerCase: caseOf() });

    expect(title).toBe('Error spike (api)');
    expect(summary).toContain('Error spike on service api: 12 errors (errors per minute)');
    expect(summary).toContain('Written without a model');
    expect(severity).toBe('medium');
  });

  it('shows the value against normal when the baseline is given', () => {
    const { summary } = buildTemplate({ triagerCase: caseOf(), baseline: baseline() });

    expect(summary).toContain('above normal, normal is about 2 errors and up to 6');
  });

  it('says what it knows when there is too little history or no baseline', () => {
    expect(
      buildTemplate({
        triagerCase: caseOf(),
        baseline: baseline({ comparison: 'warming_up', median: null, threshold: null }),
      }).summary
    ).toContain('too little history to say what is normal)');
    expect(buildTemplate({ triagerCase: caseOf() }).summary).toContain('normal not available');
  });

  it('names the most important member of the assigned event, with its service', () => {
    const triagerCase = caseOf({
      assigned_event: { event_id: 'event-1', relationship: 'joined' },
      candidates: [
        {
          event: {
            id: 'event-1',
            title: 'Checkout errors',
            members: [
              {
                ...memberOf('Database saturated', 'db', 90),
                measure: { value: 12, unit: 'errors' },
                baseline: baseline(),
              },
              memberOf('Slow checkout', 'web', 20),
            ],
          },
        },
      ],
    });

    const { title, summary } = buildTemplate({ triagerCase });

    expect(title).toBe('Database saturated (db)');
    expect(summary).toContain(
      'Database saturated (db): 12 errors (above normal, normal is about 2 errors and up to 6)'
    );
    expect(summary).toContain('Slow checkout (web): measurement not available');
    expect(summary).toContain('Triage joined the signal to the event.');
  });

  it('prefers the signal when a member ties its importance', () => {
    const triagerCase = caseOf({
      assigned_event: { event_id: 'e', relationship: 'joined' },
      candidates: [{ event: { id: 'e', title: 'Event', members: [memberOf('Other', 'db', 50)] } }],
    });

    expect(buildTemplate({ triagerCase }).title).toBe('Error spike (api)');
  });

  it('counts the members it does not list', () => {
    const members = Array.from({ length: 8 }, (_, index) => memberOf(`m${index}`, `s${index}`, 1));
    const triagerCase = caseOf({ candidates: [{ event: { id: 'e', title: 'Event', members } }] });

    expect(buildTemplate({ triagerCase }).summary).toContain('and 3 more');
  });

  it('says no data for a signal without a value and has no relation line without events', () => {
    const triagerCase = caseOf({
      candidates: undefined,
      signal: signalOf({ measure: { unit: 'errors' } }),
    });

    const { summary } = buildTemplate({ triagerCase });

    expect(summary).toContain('no data');
    expect(summary).not.toContain('may relate');
  });

  it('keeps the service and disclosure when truncating long template text', () => {
    const longTitle = 'x'.repeat(1_000);
    const triagerCase = caseOf({
      signal: signalOf({ title: longTitle }),
      candidates: ['db', 'cache'].map((service) => ({
        event: {
          id: service,
          title: longTitle,
          members: [memberOf(longTitle, service, 40)],
        },
      })),
    });

    const { title, summary } = buildTemplate({ triagerCase });
    expect(title).toHaveLength(80);
    expect(title).toMatch(/ \(api\)$/);
    expect(summary).toHaveLength(TRIAGER_ANSWER_LIMITS.summary_max_length);
    expect(summary).toContain('Written without a model');
  });
});
