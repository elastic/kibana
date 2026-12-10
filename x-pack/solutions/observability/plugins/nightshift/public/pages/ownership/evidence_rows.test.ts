/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildEvidenceRows } from './evidence_rows';

const now = new Date('2026-12-08T12:00:00Z');
const at = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();

describe('owner confirmed on a service', () => {
  it('reads "Owner confirmed by <user>" with when, for a service whose owner link was accepted', () => {
    const [mark] = buildEvidenceRows({
      record: {
        created: { by: 'import', via: 'api', source: 'PagerDuty', at: at(600) },
        accepted: { by: 'Roshan', via: 'ui', at: at(60) },
      },
      meta: { owner: { last_set: { by: 'Roshan', via: 'ui', at: at(60) } } },
      service: 'frontend',
      now,
    });

    expect(mark).toMatchObject({ key: 'mark', title: 'Owner confirmed by Roshan', at: at(60) });
  });
});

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

  it('starts with how it got its state, then where it was found, data, investigations and wiki', () => {
    expect(rows.map(({ key }) => key)).toEqual([
      'mark',
      'observed:owner',
      'suggested:s',
      'data:traces:apm',
      'data:logs:generic.otel',
      'investigations',
      'wiki:r1:0',
    ]);
    expect(rows[0].text).toBe('Found by the PagerDuty import · 3 days ago, not confirmed yet');
  });

  it('gives data rows a Discover link, and an APM link for APM traces only', () => {
    expect(rows[3].links.map(({ app }) => app)).toEqual(['discover', 'apm']);
    expect(rows[4].links.map(({ app }) => app)).toEqual(['discover']);
    expect(rows[3].text).toBe('Traces · apm · 5 min ago');
  });

  it("takes a link from an observation's evidence text, and links investigations by service", () => {
    expect(rows[1].links[0].url).toBe('https://r.example/1');
    expect(rows[5].links[0].path).toBe('/investigations?service=cart');
    expect(rows[6].links[0].url).toBe('https://pd/1');
  });

  it('has one row per source, with the name it has there; aliases with no source come last', () => {
    const withSources = buildEvidenceRows({
      record: { accepted: { by: 'Ana', via: 'ui', at: at(10) } },
      sources: ['PagerDuty', 'Rootly', 'person'],
      aliases: ['PagerDuty: CP Hosted Infra', 'GitHub: elastic/cp', 'cp-infra'],
      meta: {
        slack_channel: {
          observation: {
            value: '#cp',
            source: 'Rootly',
            seen_at: at(5),
            evidence: 'https://rootly.example/t/1',
          },
        },
      },
      now,
    });
    expect(withSources.map(({ key }) => key)).toEqual([
      'mark',
      'source:pagerduty',
      'source:rootly',
      'source:github',
      'alias:cp-infra',
      'observed:slack_channel',
    ]);
    expect(withSources[0].text).toBe('Confirmed by Ana in the UI · today');
    expect(withSources[1].text).toBe('Known as CP Hosted Infra in PagerDuty');
    expect(withSources[2].text).toBe('Found in Rootly');
    expect(withSources[2].links).toEqual([
      { label: 'View in Rootly', url: 'https://rootly.example/t/1' },
    ]);
    expect(withSources[3].text).toBe('Known as elastic/cp in GitHub');
    expect(withSources[4].text).toBe('Also known as cp-infra');
  });

  it('makes the found and confirmed marks two rows, each with its time, and times the source rows', () => {
    const marked = buildEvidenceRows({
      record: {
        created: { by: 'import', via: 'api', source: 'PagerDuty', at: at(4320) },
        accepted: { by: 'elastic', via: 'ui', at: at(60) },
      },
      sources: ['Rootly'],
      meta: { owner: { observation: { value: 'P', source: 'Rootly', seen_at: at(30) } } },
      now,
    });
    expect(marked.map(({ key, title, at: when }) => [key, title, when])).toEqual([
      ['mark', 'Confirmed by elastic in the UI', at(60)],
      ['created', 'Found by the PagerDuty import', at(4320)],
      ['source:rootly', undefined, at(30)],
      ['observed:owner', undefined, at(30)],
    ]);
  });

  it("shows a source's name observation as its Known as row with the time and link, once", () => {
    const named = buildEvidenceRows({
      record: { created: { by: 'import', via: 'api', source: 'PagerDuty', at: at(4320) } },
      sources: ['PagerDuty'],
      aliases: ['PagerDuty: CP Hosted Infra'],
      meta: {
        name: {
          observation: {
            value: 'CP Hosted Infra',
            source: 'PagerDuty',
            seen_at: at(30),
            evidence: 'PagerDuty team: CP Hosted Infra https://elastic.pagerduty.com/teams/PABC',
          },
        },
      },
      now,
    });
    expect(named.map(({ key }) => key)).toEqual(['mark', 'source:pagerduty']);
    expect(named[1]).toMatchObject({
      text: 'Known as CP Hosted Infra in PagerDuty',
      at: at(30),
      links: [{ label: 'View in PagerDuty', url: 'https://elastic.pagerduty.com/teams/PABC' }],
    });
  });

  it('has no rows for a record with nothing behind it', () => {
    expect(buildEvidenceRows({ record: {} })).toEqual([]);
  });
});

describe('where it was found', () => {
  const sourcesOf = (rows: ReturnType<typeof buildEvidenceRows>) =>
    rows.filter(({ key }) => key.startsWith('source:'));

  it('names the system an agent read, never the agent', () => {
    const rows = buildEvidenceRows({
      record: {},
      sources: ['nightshift-agent', 'Nightshift agent'],
      meta: {
        owner: {
          observation: {
            value: 'Commerce',
            source: 'nightshift-agent',
            seen_at: at(5),
            evidence_source: 'github',
            evidence: 'CODEOWNERS https://github.com/elastic/x/blob/main/CODEOWNERS',
          },
        },
      },
      now,
    });
    const [row, ...rest] = sourcesOf(rows);
    expect(rest).toEqual([]);
    expect(row).toMatchObject({
      source: 'github',
      text: 'Found in GitHub',
      reportedBy: 'Nightshift agent',
    });
    expect(row.links).toEqual([
      { label: 'View in GitHub', url: 'https://github.com/elastic/x/blob/main/CODEOWNERS' },
    ]);
  });

  it('uses the scan that wrote the record when an agent reporter names no system', () => {
    const rows = buildEvidenceRows({
      record: {},
      sources: ['nightshift-agent'],
      learnedIn: { kind: 'scan', id: 's1', label: 'GitHub scan', at: at(1), source: 'github' },
      now,
    });
    expect(sourcesOf(rows).map(({ source }) => source)).toEqual(['github']);
  });

  it('shows one Unknown source row when nothing names a system, and links an investigation as how', () => {
    const rows = buildEvidenceRows({
      record: {},
      sources: ['nightshift-agent', 'investigation'],
      learnedIn: { kind: 'investigation', id: 'c 1', label: 'Slow checkout', at: at(1) },
      now,
    });
    expect(sourcesOf(rows).map(({ key }) => key)).toEqual(['source:unknown']);
    const learned = rows.find(({ key }) => key === 'learned:investigation');
    expect(learned).toMatchObject({
      source: 'nightshift',
      method: { kind: 'investigation', label: 'Slow checkout', id: 'c 1' },
      text: 'Found during an investigation',
    });
    expect(learned?.links[0]).toMatchObject({ app: 'nightshift' });
    expect(learned?.links[0].path).toContain('investigationId=c%201');
  });

  it('links the stored url, and each observation keeps the run that learned it', () => {
    const rows = buildEvidenceRows({
      record: {},
      meta: {
        owner: {
          observation: {
            value: 'Fulfillment',
            source: 'nightshift-agent',
            seen_at: at(5),
            evidence_source: 'github',
            url: 'https://github.com/elastic/ai-sre-astroshop-shipping/blob/main/OWNERS.yaml',
            learned_in: { kind: 'chat', id: 'chat-1', label: 'Help me update', at: at(5) },
          },
        },
      },
      learnedIn: { kind: 'scan', id: 'scan-9', label: 'GitHub scan', at: at(1) },
      now,
    });
    expect(rows.find(({ key }) => key === 'observed:owner')).toMatchObject({
      method: { kind: 'chat', id: 'chat-1' },
      links: [{ url: expect.stringContaining('OWNERS.yaml') }],
      observed: { url: expect.stringContaining('OWNERS.yaml') },
    });
  });

  it('uses an investigation reporter’s evidence_source as Source, never Investigation', () => {
    const rows = buildEvidenceRows({
      record: {},
      sources: ['investigation'],
      meta: {
        owner: {
          observation: {
            value: 'Commerce',
            source: 'investigation',
            seen_at: at(5),
            evidence_source: 'pagerduty',
            evidence: 'PagerDuty service checkout https://acme.pagerduty.com/service-directory/P1',
          },
        },
      },
      learnedIn: { kind: 'investigation', id: 'c1', label: 'Slow checkout', at: at(1) },
      now,
    });
    expect(sourcesOf(rows).map(({ source }) => source)).toEqual(['pagerduty']);
    // How it was learned is a column of the row that names the system, not a row of its own.
    expect(rows.find(({ key }) => key === 'learned:investigation')).toBeUndefined();
    expect(rows.find(({ key }) => key === 'source:pagerduty')).toMatchObject({
      method: { kind: 'investigation', id: 'c1' },
    });
  });

  it('keeps the connector as Source and the scan as Learned in', () => {
    const rows = buildEvidenceRows({
      record: {},
      sources: ['github'],
      learnedIn: { kind: 'scan', id: 's1', label: 'GitHub scan', at: at(1), source: 'github' },
      now,
    });
    expect(sourcesOf(rows)[0]).toMatchObject({
      source: 'github',
      method: { kind: 'scan', label: 'GitHub scan', id: 's1' },
    });
  });

  it('drops "by unknown" from a field a person set', () => {
    const rows = buildEvidenceRows({
      record: {},
      meta: { name: { last_set: { by: 'unknown', via: 'ui', at: at(3) } } },
      now,
    });
    expect(rows.find(({ key }) => key === 'set:name')).toMatchObject({
      title: expect.stringMatching(/^Name set in the UI$/i),
      actor: undefined,
    });
  });
});

describe('evidence links and runs', () => {
  const observed = (extra: Record<string, unknown>) =>
    buildEvidenceRows({
      record: {},
      meta: {
        owner: {
          observation: {
            value: 'Payments',
            source: 'Nightshift agent',
            evidence_source: 'github',
            seen_at: at(10),
            ...extra,
          },
        },
      },
      service: 'cart',
      learnedIn: {
        kind: 'scan',
        id: 'pd1',
        label: 'Elastic PagerDuty',
        at: at(1),
        source: 'pagerduty',
      },
      now,
    }).find((row) => row.key === 'observed:owner')!;

  it('uses the stored link first', () => {
    const row = observed({
      url: 'https://github.com/o/r/blob/main/OWNERS.yaml',
      evidence: 'see https://other.example',
    });
    expect(row.links).toEqual([
      { label: 'Open', url: 'https://github.com/o/r/blob/main/OWNERS.yaml' },
    ]);
  });

  it('then the first address in the evidence text', () => {
    expect(observed({ evidence: 'see https://other.example/x' }).links[0].url).toBe(
      'https://other.example/x'
    );
  });

  it('then an owner/repo that GitHub evidence names', () => {
    expect(observed({ evidence: 'OWNERS.yaml in elastic/cart lists Payments' }).links[0].url).toBe(
      'https://github.com/elastic/cart'
    );
    // Not GitHub evidence: a slash in prose is not a repository.
    expect(observed({ evidence_source: 'rootly', evidence: 'in elastic/cart' }).links).toEqual([]);
  });

  it('does not say another system\u2019s scan learned a GitHub row', () => {
    expect(observed({ evidence: 'x' }).method).toBeUndefined();
    expect(
      observed({ learned_in: { kind: 'scan', id: 'gh1', label: 'GitHub scan', at: at(2) } }).method
    ).toMatchObject({ kind: 'scan', label: 'GitHub scan' });
  });
});

describe('links and details from several sources', () => {
  const url = 'https://github.com/elastic/cart/blob/HEAD/OWNERS.yaml';
  const rows = buildEvidenceRows({
    record: { created: { by: 'import', via: 'api', source: 'GitHub', at: at(600) } },
    meta: {
      owner: {
        // PagerDuty wrote last, so it holds the single slot; GitHub's is kept by source.
        observation: {
          value: 'Payments',
          source: 'PagerDuty',
          evidence_source: 'pagerduty',
          seen_at: at(10),
          url: 'https://acme.pagerduty.com/service-directory/P1',
          evidence: 'Service P1 is owned by Payments',
        },
        by_source: [
          {
            value: 'Payments',
            source: 'GitHub',
            evidence_source: 'github',
            seen_at: at(20),
            url,
            evidence: 'OWNERS.yaml in elastic/cart lists @elastic/payments',
          },
        ],
      },
    },
    service: 'cart',
    now,
  });

  it('keeps a row for each source, each with its own link and text', () => {
    const owners = rows.filter(({ key }) => key.startsWith('observed:owner'));
    expect(owners.map(({ source }) => source).sort()).toEqual(['GitHub', 'PagerDuty']);
    expect(owners.find(({ source }) => source === 'GitHub')?.links[0].url).toBe(url);
    expect(owners.find(({ source }) => source === 'GitHub')?.observed?.evidence).toContain(
      'OWNERS.yaml'
    );
  });

  it('gives the "found by" row the link and text of the same system', () => {
    const created = rows.find(({ key }) => key === 'mark');
    expect(created?.links.map(({ url: u }) => u)).toContain(url);
    expect(created?.detail).toContain('OWNERS.yaml');
  });
});
