/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EvidenceLink, EvidenceRow } from './evidence_rows';
import { toEvidenceItems } from './evidence_items';

const resolve = (id: string) => ({ name: id, icon: 'plugs' });
const linkOf = (link: EvidenceLink) => ({ label: link.label, href: link.url ?? '/in-kibana' });
const items = (rows: EvidenceRow[]) => toEvidenceItems(rows, { resolve, linkOf });

const longText = `nightshift-agent reported Owner Risk — GitHub elastic/ai-sre-astroshop-catalog, services.yaml (https://github.com/elastic/x/blob/main/services.yaml) ${'x'.repeat(300)}`;
const github = 'https://github.com/elastic/x/blob/main/services.yaml';
const observed = (
  key: string,
  at: string,
  extra: Partial<NonNullable<EvidenceRow['observed']>> = {}
): EvidenceRow => ({
  key,
  source: 'nightshift-agent',
  text: longText,
  at,
  links: [{ label: 'Open', url: github }],
  observed: { field: 'owner', value: 'Risk', evidence: longText, ...extra },
});

describe('toEvidenceItems', () => {
  it('names the real source, never the agent, as the source', () => {
    const [item] = items([observed('observed:owner', '2026-12-08T10:00:00Z')]);
    expect(item.source).toMatchObject({ id: 'github', label: 'GitHub' });
    expect(item.title).toBe('Owner: Risk');
    expect(item).not.toHaveProperty('viaAgent');
    expect(item.links).toEqual([{ label: 'Open in GitHub', href: github, external: undefined }]);
  });

  it('keeps the long text as details, never as the summary', () => {
    const [item] = items([observed('observed:owner', '2026-12-08T10:00:00Z')]);
    expect(item.detail).toBe(longText);
    expect(item.title.length).toBeLessThan(40);
  });

  it('merges "reported" and "suggested" into one row per source, field and value, newest time', () => {
    const rows = items([
      observed('observed:owner', '2026-12-08T10:00:00Z'),
      {
        ...observed('suggested:s1', '2026-12-08T11:00:00Z'),
        text: 'nightshift-agent suggested Owner Risk',
      },
      observed('observed:kind', '2026-12-08T09:00:00Z', { field: 'kind', value: 'service' }),
    ]);
    expect(rows.map(({ title }) => title)).toEqual(['Owner: Risk', 'Kind: service']);
    expect(rows[0].at).toBe('2026-12-08T11:00:00Z');
    expect(rows[0].links).toHaveLength(1);
  });

  it('uses the reporter summary as the title when there is one, and the explicit source', () => {
    const [item] = items([
      observed('observed:owner', '2026-12-08T10:00:00Z', {
        summary: 'services.yaml lists Risk',
        evidenceSource: 'rootly',
      }),
    ]);
    expect(item.title).toBe('services.yaml lists Risk');
    expect(item.source?.id).toBe('rootly');
  });

  it('puts seen-in-data rows under Elasticsearch, one per signal and dataset', () => {
    const rows = items([
      {
        key: 'data:logs:kubernetes.container.otel',
        source: 'Data (service.name)',
        text: 'Logs · kubernetes.container.otel · 2 min ago',
        title: 'Seen in service.name: logs · kubernetes.container.otel',
        at: '2026-12-08T11:58:00Z',
        links: [{ label: 'Discover', app: 'discover', path: '/x' }],
      },
    ]);
    expect(rows[0]).toMatchObject({
      title: 'Seen in service.name: logs · kubernetes.container.otel',
      source: { id: 'elasticsearch', label: 'Elasticsearch' },
    });
    expect(rows[0].links?.[0].label).toBe('Discover');
  });

  it('turns the found and confirmed marks into rows with their own times, and leaves out investigations, wiki and bare aliases', () => {
    const rows = items([
      {
        key: 'created',
        source: 'PagerDuty',
        text: 'x',
        title: 'Found by the PagerDuty import',
        at: '2026-12-01T00:00:00Z',
        links: [],
      },
      {
        key: 'mark',
        source: 'person',
        actor: 'elastic',
        text: 'x',
        title: 'Confirmed by elastic in the UI',
        at: '2026-12-05T00:00:00Z',
        links: [],
      },
      {
        key: 'investigations',
        source: 'investigation',
        text: 'Used by 3 investigations',
        links: [],
      },
      { key: 'wiki:r1:0', source: 'rootly', text: 'Runbook', links: [] },
      { key: 'alias:cp', text: 'Also known as cp', links: [] },
    ]);
    expect(rows.map(({ key, title, at }) => [key, title, at])).toEqual([
      ['created', 'Found by the PagerDuty import', '2026-12-01T00:00:00Z'],
      ['mark', 'Confirmed by elastic in the UI', '2026-12-05T00:00:00Z'],
    ]);
    expect(rows[0].source).toMatchObject({ id: 'pagerduty', label: 'PagerDuty' });
    expect(rows[1].source).toMatchObject({ id: 'person', label: 'elastic', icon: 'user' });
  });
});
