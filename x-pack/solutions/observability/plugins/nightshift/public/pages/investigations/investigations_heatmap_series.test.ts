/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InvestigationSummary } from '@kbn/agentic-investigations-plugin/common';
import {
  NO_SERVICE_ROW,
  OTHER_ROW,
  bucketMsFor,
  buildHeatmapSeries,
  matchesHeatmapCell,
  servicesOf,
  teamServiceRowKeys,
  triggerOf,
} from './investigations_heatmap_series';

const NOW = new Date('2026-12-07T12:00:00.000Z');
const DAY = 24 * 3_600_000;

const investigation = (
  id: string,
  createdAt: string,
  overrides: Partial<InvestigationSummary> & { severity?: string } = {}
): InvestigationSummary => {
  const { severity, ...rest } = overrides;
  return {
    id,
    title: id,
    title_pending: false,
    created_at: createdAt,
    updated_at: createdAt,
    agent_id: 'a',
    in_progress: false,
    metadata: { status: 'open', ...(severity ? { severity } : {}) } as never,
    subjects: [],
    ...rest,
  } as InvestigationSummary;
};

const alertSubject = (ruleName: string, tags: string[] = []) =>
  ({
    type: 'alert',
    id: 'x',
    created_at: '2026-12-01T00:00:00Z',
    snapshot: {
      id: 'x',
      rule_name: ruleName,
      rule_category: ruleName.split(' | ')[0],
      rule_tags: tags,
    },
  }) as never;

describe('bucketMsFor', () => {
  it('is hourly for a day, six-hourly for a week, daily beyond two weeks', () => {
    expect(bucketMsFor(24 * 3_600_000)).toBe(3_600_000);
    expect(bucketMsFor(7 * DAY)).toBe(6 * 3_600_000);
    expect(bucketMsFor(30 * DAY)).toBe(DAY);
  });
});

describe('servicesOf', () => {
  it('uses the alert service tag and single-word impacted entities, not prose', () => {
    expect(
      servicesOf(
        investigation('a', '2026-12-06T00:00:00Z', {
          subjects: [alertSubject('x | shipping', ['apm', 'service.name:Shipping'])],
          impact: {
            entities: [{ id: 'cart' }, { id: 'e', name: 'kube-dns and cluster nodes' }],
          } as never,
        })
      )
    ).toEqual(['cart', 'shipping']);
  });

  it('has a row for investigations with no service', () => {
    expect(servicesOf(investigation('a', '2026-12-06T00:00:00Z'))).toEqual([NO_SERVICE_ROW]);
  });
});

describe('triggerOf', () => {
  it('names the alert rule, or how it was started', () => {
    expect(
      triggerOf(
        investigation('a', '2026-12-06T00:00:00Z', {
          subjects: [alertSubject('Failed rate | frontend')],
        })
      )
    ).toBe('Failed rate');
    expect(
      triggerOf(
        investigation('a', '2026-12-06T00:00:00Z', {
          subjects: [{ type: 'slack_thread', id: 's', created_at: 'x' } as never],
        })
      )
    ).toBe('Slack thread');
    expect(triggerOf(investigation('a', '2026-12-06T00:00:00Z'))).toBe('Manual');
  });
});

describe('buildHeatmapSeries', () => {
  const base = { rangeFrom: 'now-7d', rangeTo: 'now', now: NOW };

  it('counts by when an investigation opened, with the full severity scale as rows', () => {
    const series = buildHeatmapSeries({
      ...base,
      rows: 'severity',
      investigations: [
        investigation('a', '2026-12-06T10:00:00Z', { severity: 'critical' }),
        investigation('b', '2026-12-06T11:00:00Z', { severity: 'critical' }),
        investigation('c', '2026-12-02T03:00:00Z', { severity: 'low' }),
        investigation('old', '2026-11-01T00:00:00Z', { severity: 'high' }),
      ],
    });

    expect(series.rows.map(({ key }) => key)).toEqual([
      'critical',
      'high',
      'medium',
      'low',
      'none',
    ]);
    expect(series.total).toBe(3);
    expect(series.rows[0].total).toBe(2);
    expect(series.rows[1].total).toBe(0);
    expect(series.maxCount).toBe(2);
    expect(series.busiest?.rowKey).toBe('critical');
  });

  it('ranks service rows by count and keeps "(no service)" last', () => {
    const series = buildHeatmapSeries({
      ...base,
      rows: 'service',
      investigations: [
        investigation('a', '2026-12-06T10:00:00Z'),
        investigation('b', '2026-12-06T10:00:00Z'),
        investigation('c', '2026-12-06T10:00:00Z', {
          subjects: [alertSubject('r', ['service.name:frontend'])],
        }),
      ],
    });

    expect(series.rows.map(({ key }) => key)).toEqual(['frontend', NO_SERVICE_ROW]);
  });

  it('reports the highest severity a row reached', () => {
    const series = buildHeatmapSeries({
      ...base,
      rows: 'trigger',
      investigations: [
        investigation('a', '2026-12-06T10:00:00Z', { severity: 'low' }),
        investigation('b', '2026-12-05T10:00:00Z', { severity: 'high' }),
      ],
    });

    expect(series.rows).toEqual([{ key: 'Manual', total: 2, topSeverity: 'high' }]);
  });

  it('folds rows beyond the limit into "Other"', () => {
    const investigations = Array.from({ length: 15 }, (_, index) =>
      investigation(`i${index}`, '2026-12-06T10:00:00Z', {
        subjects: [alertSubject(`rule-${index}`)],
      })
    );

    const series = buildHeatmapSeries({ ...base, rows: 'trigger', investigations });

    expect(series.rows).toHaveLength(12);
    expect(series.rows[11].key).toBe(OTHER_ROW);
    expect(series.total).toBe(15);
    expect(series.rows.reduce((sum, row) => sum + row.total, 0)).toBe(15);
  });

  it('returns nothing for an empty or inverted range', () => {
    expect(
      buildHeatmapSeries({
        ...base,
        rangeFrom: 'now',
        rangeTo: 'now-1d',
        rows: 'severity',
        investigations: [],
      }).rows
    ).toEqual([]);
  });
});

describe('matchesHeatmapCell', () => {
  it('matches the row and the time bucket', () => {
    const cell = {
      rows: 'severity' as const,
      rowKey: 'critical',
      start: Date.parse('2026-12-06T06:00:00Z'),
      end: Date.parse('2026-12-06T12:00:00Z'),
    };
    const known = new Set(['critical']);

    expect(
      matchesHeatmapCell(
        investigation('a', '2026-12-06T10:00:00Z', { severity: 'critical' }),
        cell,
        known
      )
    ).toBe(true);
    expect(
      matchesHeatmapCell(
        investigation('b', '2026-12-06T10:00:00Z', { severity: 'low' }),
        cell,
        known
      )
    ).toBe(false);
    expect(
      matchesHeatmapCell(
        investigation('c', '2026-12-06T13:00:00Z', { severity: 'critical' }),
        cell,
        known
      )
    ).toBe(false);
  });
});

describe('service rows', () => {
  it('lists the service with the most severe investigation first, whatever its count', () => {
    const series = buildHeatmapSeries({
      investigations: [
        investigation('a', '2026-12-06T10:00:00Z', {
          severity: 'low',
          subjects: [alertSubject('r', ['service.name:busy'])],
        }),
        investigation('b', '2026-12-06T11:00:00Z', {
          severity: 'low',
          subjects: [alertSubject('r', ['service.name:busy'])],
        }),
        investigation('c', '2026-12-06T11:00:00Z', {
          severity: 'critical',
          subjects: [alertSubject('r', ['service.name:burning'])],
        }),
      ],
      rangeFrom: 'now-7d',
      rangeTo: 'now',
      rows: 'service',
      now: NOW,
    });

    expect(series.rows.map(({ key }) => key)).toEqual(['burning', 'busy']);
    expect(series.rows[0].topSeverity).toBe('critical');
  });
});

describe('fixed service rows', () => {
  const opened = (id: string, service: string, severity?: string) =>
    investigation(id, '2026-12-06T10:00:00Z', {
      ...(severity ? { severity } : {}),
      subjects: [alertSubject('r', [`service.name:${service}`])],
    });
  const base = {
    rangeFrom: 'now-7d',
    rangeTo: 'now',
    rows: 'service' as const,
    now: NOW,
  };

  it('lists services with no investigations, most investigations first, a window at a time', () => {
    const keys = ['quiet', 'busy', 'busier', 'also-quiet'];
    const investigations = [
      opened('a', 'busy', 'low'),
      opened('b', 'busier', 'low'),
      opened('c', 'busier', 'low'),
      opened('d', 'elsewhere', 'critical'),
    ];
    const first = buildHeatmapSeries({
      ...base,
      investigations,
      fixedRows: { keys, offset: 0, limit: 2 },
    });
    expect(first.rows.map(({ key }) => key)).toEqual(['busier', 'busy']);
    expect(first.totalRows).toBe(4);

    const next = buildHeatmapSeries({
      ...base,
      investigations,
      fixedRows: { keys, offset: 2, limit: 2 },
    });
    expect(next.rows.map(({ key }) => key)).toEqual(['also-quiet', 'quiet']);
    // A zero row is still a row of empty cells, and a service outside the list is left out.
    expect(next.cells[0]).toHaveLength(next.buckets.length);
    expect(next.rows.map(({ key }) => key)).not.toContain('elsewhere');
    expect(next.rows.map(({ key }) => key)).not.toContain(OTHER_ROW);
  });
});

describe('teamServiceRowKeys', () => {
  const record = (name: string, team: string, status: string) =>
    ({ id: name, name, status, owner: { team, name: team, status } }) as never;

  it("is the team's confirmed services, not suggestions or other teams' services", () => {
    const keys = teamServiceRowKeys({
      services: [
        record('cart', 'commerce', 'accepted'),
        record('payment', 'commerce', 'accepted'),
        record('guess', 'commerce', 'suggested'),
        record('shipping', 'fulfillment', 'accepted'),
      ],
      teams: ['commerce'],
      investigations: [
        investigation('a', '2026-12-06T10:00:00Z', {
          subjects: [alertSubject('r', ['service.name:shipping', 'service.name:unknown-thing'])],
        }),
      ],
    });

    // Shipping is another team's, but this team's investigation is about it.
    expect([...keys].sort()).toEqual(['cart', 'payment', 'shipping']);
  });
});
