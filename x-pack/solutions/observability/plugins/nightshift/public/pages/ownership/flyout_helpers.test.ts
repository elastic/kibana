/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InvestigationSummary } from '@kbn/agentic-investigations-plugin/common';
import { recentInvestigations } from './investigations_section';
import { shortAgo } from './seen_in_data';

const now = new Date('2026-12-08T12:00:00.000Z');
const minutesAgo = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();

describe('shortAgo', () => {
  it('says how long ago in a few characters', () => {
    expect(shortAgo(minutesAgo(0), now)).toBe('now');
    expect(shortAgo(minutesAgo(5), now)).toBe('5m');
    expect(shortAgo(minutesAgo(21 * 60 + 10), now)).toBe('21h');
    expect(shortAgo(minutesAgo(3 * 24 * 60), now)).toBe('3d');
    expect(shortAgo(minutesAgo(65 * 24 * 60), now)).toBe('2mo');
    expect(shortAgo(minutesAgo(400 * 24 * 60), now)).toBe('1y');
  });
});

describe('recentInvestigations', () => {
  const inv = (id: string, minutes: number) =>
    ({ id, updated_at: minutesAgo(minutes) }) as InvestigationSummary;

  it('merges running and finished, newest first, each once, at most three', () => {
    const running = [inv('r', 1)];
    const rest = [inv('a', 10), inv('r', 1), inv('b', 5), inv('c', 50)];
    expect(recentInvestigations([running, rest]).map(({ id }) => id)).toEqual(['r', 'b', 'a']);
  });
});
