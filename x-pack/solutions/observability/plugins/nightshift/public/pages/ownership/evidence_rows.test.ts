/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildEvidenceRows } from './evidence_rows';

const now = new Date('2026-12-08T12:00:00Z');
const at = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();

describe('buildEvidenceRows', () => {
  const rows = buildEvidenceRows({
    record: { created: { by: 'import', via: 'api', source: 'PagerDuty', at: at(4320) } },
    meta: {
      owner: {
        observation: {
          value: 'Payments',
          source: 'Rootly',
          seen_at: at(60),
          evidence: 'https://r.example/1',
        },
      },
    },
    suggestions: [
      {
        id: 's',
        field: 'kind',
        value: 'job',
        source: 'GitHub',
        seen_at: at(30),
        evidence: 'repo cron',
      },
    ],
    seen: {
      last_seen: at(2),
      signals: [
        {
          type: 'logs',
          last_seen: at(2),
          datasets: [{ dataset: 'generic.otel', last_seen: at(2) }],
        },
        { type: 'traces', last_seen: at(5), datasets: [{ dataset: 'apm', last_seen: at(5) }] },
      ],
    },
    service: 'cart',
    investigations: 3,
    wiki: [
      {
        page_id: 'r1',
        page_title: 'Cart runbook',
        source: 'pagerduty-import',
        url: 'https://pd/1',
      },
    ],
    now,
  });

  it('starts with the record line, then data, reports, investigations and wiki evidence', () => {
    expect(rows.map(({ key }) => key)).toEqual([
      'mark',
      'data:traces:apm',
      'data:logs:generic.otel',
      'observed:owner',
      'suggested:s',
      'investigations',
      'wiki:r1:0',
    ]);
    expect(rows[0].text).toBe('Found by the PagerDuty import · 3 days ago, not confirmed yet');
  });

  it('gives data rows a Discover link, and an APM link for APM traces only', () => {
    expect(rows[1].links.map(({ app }) => app)).toEqual(['discover', 'apm']);
    expect(rows[2].links.map(({ app }) => app)).toEqual(['discover']);
    expect(rows[1].text).toBe('Traces · apm · 5 min ago');
  });

  it("takes a link from an observation's evidence text, and links investigations by service", () => {
    expect(rows[3].links[0].url).toBe('https://r.example/1');
    expect(rows[5].links[0].path).toBe('/investigations?service=cart');
    expect(rows[6].links[0].url).toBe('https://pd/1');
  });

  it('has no rows for a record with nothing behind it', () => {
    expect(buildEvidenceRows({ record: {} })).toEqual([]);
  });
});
