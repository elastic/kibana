/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  DEFAULT_QUEUE_STATE,
  isAssigneeUnresolvable,
  parseQueueState,
  pickFilters,
  serializeQueueState,
  toFiltersQuery,
  toggleValue,
  toListQuery,
  toStatusFilters,
  type QueueState,
} from './queue_state';

const NOW = new Date('2026-06-15T12:00:00.000Z');

const stateWith = (overrides: Partial<QueueState>): QueueState => ({
  ...DEFAULT_QUEUE_STATE,
  ...overrides,
});

describe('parseQueueState', () => {
  it('reads an empty URL as the default queue', () => {
    expect(parseQueueState('')).toEqual(DEFAULT_QUEUE_STATE);
  });

  it('defaults to open investigations of the last 7 days, last updated first', () => {
    expect(parseQueueState('')).toMatchObject({
      status: ['open', 'in_progress'],
      createdFrom: 'now-7d',
      createdTo: 'now',
      sortField: 'updated_at',
      sortOrder: 'desc',
      page: 1,
      perPage: 10,
    });
  });

  it('reads every parameter', () => {
    const search =
      '?query=phish&status=open&status=in_progress&severity=high&severity=none' +
      '&assignee=me&assignee=none&assignee=u_1&has_pending_proposal=true' +
      '&proposal_category=respond&proposal_category=configure' +
      '&entity=host-7&entity=jdoe%40example.com' +
      '&created_from=now-30d&created_to=now-1d&sort_field=created_at&sort_order=asc' +
      '&page=3&per_page=25';

    expect(parseQueueState(search)).toEqual({
      query: 'phish',
      status: ['open', 'in_progress'],
      severity: ['high', 'none'],
      assignee: ['me', 'none', 'u_1'],
      hasPendingProposal: true,
      proposalCategory: ['respond', 'configure'],
      entity: ['host-7', 'jdoe@example.com'],
      createdFrom: 'now-30d',
      createdTo: 'now-1d',
      sortField: 'created_at',
      sortOrder: 'asc',
      page: 3,
      perPage: 25,
    });
  });

  it('drops values it does not know and repeats', () => {
    const state = parseQueueState(
      '?status=open&status=open&status=bogus&severity=urgent&sort_field=title&sort_order=up'
    );

    expect(state.status).toEqual(['open']);
    expect(state.severity).toEqual([]);
    expect(state.sortField).toBe('updated_at');
    expect(state.sortOrder).toBe('desc');
  });

  it('reads status=all as no status filter', () => {
    expect(parseQueueState('?status=all').status).toEqual([]);
    expect(parseQueueState('?status=all&status=closed').status).toEqual([]);
  });

  it('reads a status parameter that names no known status as the default filter', () => {
    expect(parseQueueState('?status=bogus').status).toEqual(['open', 'in_progress']);
  });

  it('reads the statuses a URL names instead of the default ones', () => {
    expect(parseQueueState('?status=closed').status).toEqual(['closed']);
    expect(parseQueueState('?status=open').status).toEqual(['open']);
  });

  it('reads has_pending_proposal=false, and anything else as unset', () => {
    expect(parseQueueState('?has_pending_proposal=false').hasPendingProposal).toBe(false);
    expect(parseQueueState('?has_pending_proposal=yes').hasPendingProposal).toBeUndefined();
  });

  it('falls back to the default range when a bound is not date math', () => {
    expect(parseQueueState('?created_from=yesterday&created_to=now')).toMatchObject({
      createdFrom: 'now-7d',
      createdTo: 'now',
    });
  });

  it('reads an absolute range', () => {
    expect(
      parseQueueState('?created_from=2026-06-01T00:00:00.000Z&created_to=2026-06-02T00:00:00.000Z')
    ).toMatchObject({
      createdFrom: '2026-06-01T00:00:00.000Z',
      createdTo: '2026-06-02T00:00:00.000Z',
    });
  });

  it.each(['0', '-1', 'abc', '1.5'])('reads page=%s as the first page', (page) => {
    expect(parseQueueState(`?page=${page}`).page).toBe(1);
  });

  it('rejects a page size over the API maximum', () => {
    expect(parseQueueState('?per_page=500').perPage).toBe(10);
  });

  it('reads a page past what the API can reach as the first page', () => {
    expect(parseQueueState('?page=100&per_page=10').page).toBe(100);
    expect(parseQueueState('?page=101&per_page=10').page).toBe(1);
  });
});

describe('serializeQueueState', () => {
  it('writes nothing for the default queue', () => {
    expect(serializeQueueState({ ...DEFAULT_QUEUE_STATE })).toBe('');
  });

  it('round-trips a full state', () => {
    const state = stateWith({
      query: 'lateral movement',
      status: ['open', 'closed'],
      severity: ['critical', 'none'],
      assignee: ['me', 'u_1'],
      hasPendingProposal: false,
      proposalCategory: ['respond'],
      entity: ['host-7', 'web server 01'],
      createdFrom: 'now-24h',
      createdTo: 'now-1h',
      sortField: 'status',
      sortOrder: 'asc',
      page: 2,
      perPage: 50,
    });

    expect(parseQueueState(serializeQueueState(state))).toEqual(state);
  });

  it('leaves the default status filter out, in any order', () => {
    expect(serializeQueueState(stateWith({ status: ['in_progress', 'open'] }))).toBe('');
  });

  it('writes status=all for no status filter, and reads it back', () => {
    const state = stateWith({ status: [] });

    expect(serializeQueueState(state)).toBe('?status=all');
    expect(parseQueueState(serializeQueueState(state))).toEqual(state);
  });

  it.each([
    [['closed']],
    [['open']],
    [['open', 'closed']],
    [['open', 'in_progress', 'closed']],
  ] as const)('round-trips the status filter %j', (status) => {
    const state = stateWith({ status: [...status] });

    expect(parseQueueState(serializeQueueState(state))).toEqual(state);
  });

  it('writes the sort only when it is not last updated, newest first', () => {
    expect(serializeQueueState(stateWith({ sortField: 'updated_at', sortOrder: 'desc' }))).toBe('');
    expect(serializeQueueState(stateWith({ sortField: 'severity', sortOrder: 'desc' }))).toBe(
      '?sort_field=severity&sort_order=desc'
    );
  });

  it('repeats the key of a multi-valued filter', () => {
    expect(serializeQueueState(stateWith({ assignee: ['u_1', 'none'] }))).toBe(
      '?assignee=u_1&assignee=none'
    );
  });

  it('keeps parameters the queue does not own and replaces its own', () => {
    const next = serializeQueueState(
      stateWith({ severity: ['high'] }),
      '?selectedConversationId=c1&severity=low&page=4'
    );

    expect(next).toBe('?selectedConversationId=c1&severity=high');
  });

  it('trims the search text and leaves an empty one out', () => {
    expect(serializeQueueState(stateWith({ query: '  ' }))).toBe('');
    expect(serializeQueueState(stateWith({ query: ' a b ' }))).toBe('?query=a+b');
  });
});

describe('toStatusFilters', () => {
  it.each([
    [[], {}],
    [['open', 'in_progress', 'closed'], {}],
    [['open'], { status: ['open'], in_progress: false }],
    [['in_progress'], { status: ['open'], in_progress: true }],
    [['closed'], { status: ['closed'] }],
    [['open', 'in_progress'], { status: ['open'] }],
    [['open', 'closed'], { status: ['open', 'closed'], in_progress: false }],
    // Not expressible exactly: sent as the open-or-closed superset.
    [['in_progress', 'closed'], { status: ['open', 'closed'] }],
  ] as const)('maps %j to %j', (statuses, expected) => {
    expect(toStatusFilters(statuses)).toEqual(expected);
  });
});

describe('toFiltersQuery', () => {
  it('sends open investigations and the creation-time lower bound for the default queue', () => {
    const query = toFiltersQuery(pickFilters({ ...DEFAULT_QUEUE_STATE }), { now: NOW });

    expect(JSON.parse(JSON.stringify(query))).toEqual({
      status: ['open'],
      created_after: '2026-06-08T12:00:00.000Z',
    });
  });

  it('sends no status for a queue without a status filter', () => {
    const query = toFiltersQuery(pickFilters(stateWith({ status: [] })), { now: NOW });

    expect(JSON.parse(JSON.stringify(query))).toEqual({
      created_after: '2026-06-08T12:00:00.000Z',
    });
  });

  it('sends an upper bound only for a range that does not end now', () => {
    const query = toFiltersQuery(
      pickFilters(stateWith({ createdFrom: 'now-2d', createdTo: 'now-1d' })),
      { now: NOW }
    );

    expect(query.created_after).toBe('2026-06-13T12:00:00.000Z');
    expect(query.created_before).toBe('2026-06-14T12:00:00.000Z');
  });

  it('resolves me to the viewing user and keeps the other assignees', () => {
    const query = toFiltersQuery(pickFilters(stateWith({ assignee: ['me', 'none', 'u_2'] })), {
      currentUserUid: 'u_1',
      now: NOW,
    });

    expect(query.assignee).toEqual(['u_1', 'none', 'u_2']);
  });

  it('does not repeat the viewing user named both ways', () => {
    const query = toFiltersQuery(pickFilters(stateWith({ assignee: ['me', 'u_1'] })), {
      currentUserUid: 'u_1',
      now: NOW,
    });

    expect(query.assignee).toEqual(['u_1']);
  });

  it('leaves me out when the viewing user has no profile', () => {
    const query = toFiltersQuery(pickFilters(stateWith({ assignee: ['me'] })), { now: NOW });

    expect(query.assignee).toBeUndefined();
  });

  it('maps the remaining filters to the API names', () => {
    const query = toFiltersQuery(
      pickFilters(
        stateWith({
          query: ' phish ',
          status: ['in_progress'],
          severity: ['high', 'critical'],
          hasPendingProposal: true,
          proposalCategory: ['respond'],
          entity: ['host-7', 'jdoe'],
        })
      ),
      { now: NOW }
    );

    expect(query).toMatchObject({
      query: 'phish',
      status: ['open'],
      in_progress: true,
      severity: ['high', 'critical'],
      has_pending_proposal: true,
      proposal_category: ['respond'],
      entity: ['host-7', 'jdoe'],
    });
  });

  it('sends no entity filter when none is selected', () => {
    expect(toFiltersQuery(pickFilters(stateWith({})), { now: NOW }).entity).toBeUndefined();
  });
});

describe('toListQuery', () => {
  it('adds sort and paging to the filters', () => {
    expect(toListQuery(stateWith({ page: 2, perPage: 25 }), { now: NOW })).toMatchObject({
      created_after: '2026-06-08T12:00:00.000Z',
      sort_field: 'updated_at',
      sort_order: 'desc',
      page: 2,
      per_page: 25,
    });
  });
});

describe('isAssigneeUnresolvable', () => {
  it('is true only when me is used without a profile', () => {
    expect(isAssigneeUnresolvable(['me'], undefined)).toBe(true);
    expect(isAssigneeUnresolvable(['me'], 'u_1')).toBe(false);
    expect(isAssigneeUnresolvable(['u_2'], undefined)).toBe(false);
  });
});

describe('entity filter in the URL', () => {
  it('reads repeated entity parameters once each, and none as no filter', () => {
    expect(parseQueueState('?entity=host-7&entity=host-7&entity=jdoe').entity).toEqual([
      'host-7',
      'jdoe',
    ]);
    expect(parseQueueState('').entity).toEqual([]);
  });

  it('writes one parameter per entity', () => {
    expect(serializeQueueState(stateWith({ entity: ['host-7', 'jdoe'] }))).toBe(
      '?entity=host-7&entity=jdoe'
    );
  });
});

describe('toggleValue', () => {
  it('adds a value that is not there and removes one that is', () => {
    expect(toggleValue(['a'], 'b')).toEqual(['a', 'b']);
    expect(toggleValue(['a', 'b'], 'a')).toEqual(['b']);
  });
});
