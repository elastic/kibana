/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  getSwitchableSources,
  isSwitchRequested,
  listSourceNames,
  listSourcesForPrompt,
} from './source_list';

describe('listSourceNames', () => {
  it('lists visible local sources, views and datasets once each', async () => {
    const names = await listSourceNames({
      callbacks: {
        getSources: jest.fn().mockResolvedValue([
          { name: 'logs-a', hidden: false },
          { name: 'shared', hidden: false },
          { name: '.kibana_1', hidden: true },
          { name: 'remote:logs-a', hidden: false },
        ]),
        getViews: jest.fn().mockResolvedValue({ views: [{ name: 'shared', query: 'FROM a' }] }),
        getDatasets: jest.fn().mockResolvedValue({
          datasets: [{ name: 'flights', data_source: 's3', resource: 'x' }],
        }),
      },
      includeViews: true,
      includeDatasets: true,
    });

    expect(names).toEqual(['logs-a', 'shared', 'flights']);
  });

  it('leaves views and datasets out unless included', async () => {
    const getViews = jest.fn();
    await listSourceNames({
      callbacks: { getSources: jest.fn().mockResolvedValue([]), getViews },
      includeViews: false,
      includeDatasets: false,
    });

    expect(getViews).not.toHaveBeenCalled();
  });

  it('returns nothing when the sources cannot be listed', async () => {
    await expect(
      listSourceNames({
        callbacks: { getSources: jest.fn().mockRejectedValue(new Error('forbidden')) },
        includeViews: false,
        includeDatasets: false,
      })
    ).resolves.toBeUndefined();
    await expect(
      listSourceNames({ callbacks: {}, includeViews: false, includeDatasets: false })
    ).resolves.toBeUndefined();
  });
});

describe('listSourcesForPrompt', () => {
  it('lists every visible local name while there are few enough', () => {
    expect(
      listSourcesForPrompt(
        ['logs-b', 'logs-a', '.kibana_1', '.alerts-security.alerts-default', 'remote:logs-a'],
        'logs-a'
      )
    ).toEqual(['.alerts-security.alerts-default', 'logs-a', 'logs-b']);
  });

  it('above the limit, lists the current family first and collapses other data streams', () => {
    const names = [
      'logs-jan',
      'logs-feb',
      'logs-mar',
      'metrics-system.cpu-default',
      'metrics-system.memory-default',
      'metrics-nginx.stubstatus-default',
      'orders',
    ];

    // The family comes first, closest names first.
    expect(listSourcesForPrompt(names, 'logs-jan', 5)).toEqual([
      'logs-jan',
      'logs-mar',
      'logs-feb',
      'metrics-nginx.stubstatus-default',
      'metrics-system.*-* (2 sources)',
      '[and 1 more]',
    ]);
  });

  it('treats the names a pattern starts with as its family', () => {
    expect(
      listSourcesForPrompt(['logs-a', 'logs-b', 'metrics-x-1', 'metrics-x-2'], 'logs-*', 3)
    ).toEqual(['logs-a', 'logs-b', 'metrics-x-* (2 sources)']);
  });

  it('collapses a family only into a pattern that reads exactly its members', () => {
    const names = [
      'logs-nginx.access-default',
      'logs-nginx.error-default',
      'logs-nginx_ingress_controller.error-default',
      'logs-nginx_ingress_controller.access-default',
      'metrics-mixed.a-default',
      'metrics-mixed-default',
    ];

    expect(listSourcesForPrompt(names, 'orders', 4)).toEqual([
      'logs-nginx.*-* (2 sources)',
      'logs-nginx_ingress_controller.*-* (2 sources)',
      // `.` and `-` after the family: no single pattern reads exactly these two.
      'metrics-mixed-default',
      'metrics-mixed.a-default',
    ]);
  });

  it('does not collapse the rest of a family whose pattern would read the listed siblings', () => {
    const names = Array.from({ length: 102 }, (_, i) => `logs-app-${String(i).padStart(3, '0')}`);

    const listed = listSourcesForPrompt(names, 'logs-app-000', 101);

    // 100 siblings are listed one by one, and `logs-app-*` for the other two would read them all.
    expect(listed.filter((name) => name.includes('*'))).toEqual([]);
    expect(listed[101]).toBe('[and 1 more]');
  });

  it('collapses thousands of families', () => {
    const names = Array.from({ length: 5000 }, (_, i) => [`logs-f${i}-a`, `logs-f${i}-b`]).flat();

    const listed = listSourcesForPrompt(names, 'orders');

    expect(listed).toHaveLength(501);
    expect(listed[0]).toBe('logs-f0-* (2 sources)');
    expect(listed[500]).toBe('[and 4500 more]');
  });
});

describe('getSwitchableSources', () => {
  it('keeps visible local sources once each', () => {
    expect(
      getSwitchableSources([
        'logs-a',
        '.kibana_1',
        '.alerts-security.alerts-default',
        'remote:logs-a',
        'logs-a',
      ])
    ).toEqual(['logs-a', '.alerts-security.alerts-default']);
  });
});

describe('isSwitchRequested', () => {
  it.each([
    ['now show CPU usage', 'logs-jan', 'metrics-system.cpu-default', true],
    ['show me the metrics instead', 'logs-*', 'metrics-*', true],
    ['same for feb', 'logs-jan', 'logs-feb', true],
    [
      'count docs in metrics-system.memory-default',
      'logs-*',
      'metrics-system.memory-default',
      true,
    ],
    ['only errors', 'logs-jan', 'logs-feb', false],
    ['add a sparkline of errors', 'logs-*', 'logs-nginx.*-*', false],
    ['nginx errors', 'logs-*', 'logs-nginx.*-*', true],
  ])(
    '"%s" over %s, switching to %s: %s',
    (instruction, currentTarget, switchedTarget, expected) => {
      expect(isSwitchRequested({ instruction, currentTarget, switchedTarget })).toBe(expected);
    }
  );
});
