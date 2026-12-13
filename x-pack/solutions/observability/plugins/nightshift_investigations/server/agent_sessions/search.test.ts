/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createLocalCommandRunner, searchAgentSessions } from './search';

const spanLines = (count: number, special: Record<number, string> = {}): string =>
  Array.from({ length: count }, (_, index) => special[index + 1] ?? `${index + 1} | span`).join(
    '\n'
  );

const sessionFile = (traceId: string, body: string): string =>
  `session: ${traceId} | started: 2026-12-01T10:00:00.000Z\n${body}\n`;

describe('searchAgentSessions', () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'agent-sessions-'));
    writeFileSync(
      join(dir, `${'a'.repeat(32)}.txt`),
      sessionFile('a'.repeat(32), spanLines(100, { 50: '50 | tool | checkout-service timeout' }))
    );
    writeFileSync(
      join(dir, `${'b'.repeat(32)}.txt`),
      sessionFile(
        'b'.repeat(32),
        spanLines(5, { 2: '2 | Checkout-Service only', 3: "3 | it's a quote" })
      )
    );
    writeFileSync(join(dir, '.index.json'), '{"checkout-service": 1, "timeout": 1}');
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const search = (terms: string[]) =>
    searchAgentSessions({ runner: createLocalCommandRunner(), terms, dir });

  it('ranks sessions by distinct terms and lists the hit lines without content windows', async () => {
    const { total_matching_sessions: total, sessions } = await search([
      'checkout-service',
      'timeout',
    ]);

    expect(total).toBe(2);
    expect(sessions.map(({ session_id: id }) => id[0])).toEqual(['a', 'b']);
    const [best] = sessions;
    expect(best.file_path).toBe(join(dir, `${'a'.repeat(32)}.txt`));
    expect(best.started_at).toBe('2026-12-01T10:00:00.000Z');
    expect(best.matched_terms).toEqual(['checkout-service', 'timeout']);
    expect(best.term_hits).toEqual({ 'checkout-service': 1, timeout: 1 });
    expect(best.hit_lines).toEqual([
      {
        line: 51,
        terms: ['checkout-service', 'timeout'],
        preview: '50 | tool | checkout-service timeout',
      },
    ]);
    expect(best.lines).toBeUndefined();
  });

  it('also returns the best line with the lines around it when context lines are asked for', async () => {
    const { sessions } = await searchAgentSessions({
      runner: createLocalCommandRunner(),
      terms: ['checkout-service', 'timeout'],
      dir,
      contextLines: 20,
    });
    const [best] = sessions;

    expect(best.matched_line).toBe(51);
    expect(best.lines?.[0].line).toBe(31);
    expect(best.lines?.[best.lines.length - 1].line).toBe(71);
    expect(best.lines?.find(({ line }) => line === 51)?.text).toContain('checkout-service timeout');
  });

  it('matches terms case-insensitively and treats quotes and wildcards as plain text', async () => {
    const { sessions } = await search(["it's", 'a*b']);

    expect(sessions).toHaveLength(1);
    expect(sessions[0].matched_terms).toEqual(["it's"]);
  });

  it('returns nothing when no session matches', async () => {
    expect(await search(['no-such-literal'])).toEqual({ total_matching_sessions: 0, sessions: [] });
  });
});
