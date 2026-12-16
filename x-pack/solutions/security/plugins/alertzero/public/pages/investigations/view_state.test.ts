/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { DEFAULT_QUEUE_STATE, type QueueState } from './queue_state';
import {
  applyViewState,
  BUILT_IN_VIEWS,
  findActiveView,
  isViewActive,
  toViewState,
} from './view_state';

const stateWith = (overrides: Partial<QueueState>): QueueState => ({
  ...DEFAULT_QUEUE_STATE,
  ...overrides,
});

const builtIn = (id: string) => {
  const view = BUILT_IN_VIEWS.find((candidate) => candidate.id === id);
  if (!view) {
    throw new Error(`No built-in view ${id}`);
  }
  return view;
};

describe('toViewState', () => {
  it('stores search, filters, range and sort, and no paging', () => {
    expect(
      toViewState(
        stateWith({
          query: ' phish ',
          status: ['open'],
          severity: ['high'],
          assignee: ['me'],
          hasPendingProposal: true,
          proposalCategory: ['respond'],
          entity: ['host-7'],
          sortField: 'created_at',
          sortOrder: 'asc',
          page: 4,
          perPage: 50,
        })
      )
    ).toEqual({
      query: 'phish',
      status: ['open'],
      severity: ['high'],
      assignee: ['me'],
      has_pending_proposal: true,
      proposal_category: ['respond'],
      entity: ['host-7'],
      created_range: 'now-7d',
      sort_field: 'created_at',
      sort_order: 'asc',
    });
  });

  it('leaves empty filters out', () => {
    expect(toViewState(stateWith({ status: [] }))).toEqual({
      created_range: 'now-7d',
      sort_field: 'updated_at',
      sort_order: 'desc',
    });
  });

  it('stores the default status filter, so the view keeps hiding closed investigations', () => {
    expect(toViewState({ ...DEFAULT_QUEUE_STATE }).status).toEqual(['open', 'in_progress']);
  });

  it('opens a view without a status with no status filter', () => {
    expect(applyViewState({ severity: ['high'] }, { ...DEFAULT_QUEUE_STATE }).status).toEqual([]);
  });

  it('stores both bounds of a range that does not end now', () => {
    expect(
      toViewState(stateWith({ createdFrom: 'now-30d', createdTo: 'now-7d' })).created_range
    ).toBe('now-30d..now-7d');
  });
});

describe('applyViewState', () => {
  it('round-trips a saved state onto the first page, keeping the page size', () => {
    const saved = stateWith({
      query: 'phish',
      status: ['in_progress', 'closed'],
      severity: ['critical'],
      assignee: ['u_1'],
      hasPendingProposal: false,
      proposalCategory: ['configure'],
      entity: ['host-7', 'jdoe'],
      createdFrom: 'now-30d',
      createdTo: 'now-7d',
      sortField: 'status',
      sortOrder: 'asc',
    });
    const current = stateWith({ severity: ['low'], page: 5, perPage: 25 });

    expect(applyViewState(toViewState(saved), current)).toEqual({
      ...saved,
      page: 1,
      perPage: 25,
    });
  });

  it('opens a view saved before the entity filter existed with no entity filter', () => {
    const current = stateWith({ entity: ['host-7'] });

    expect(
      applyViewState({ severity: ['high'], created_range: 'now-30d' }, current).entity
    ).toEqual([]);
  });

  it('clears filters the view does not set', () => {
    const current = stateWith({ query: 'x', severity: ['low'], hasPendingProposal: true });

    expect(applyViewState(builtIn('unassigned').state, current)).toMatchObject({
      query: '',
      severity: [],
      hasPendingProposal: undefined,
      assignee: ['none'],
    });
  });

  it('keeps the current date range for a view that pins none', () => {
    const current = stateWith({ createdFrom: 'now-90d', createdTo: 'now-1d' });

    expect(applyViewState(builtIn('needs_review').state, current)).toMatchObject({
      createdFrom: 'now-90d',
      createdTo: 'now-1d',
    });
  });

  it('opens a view without a sort in the default order', () => {
    const current = stateWith({ sortField: 'created_at', sortOrder: 'asc' });

    expect(applyViewState(builtIn('high_and_critical').state, current)).toMatchObject({
      sortField: 'updated_at',
      sortOrder: 'desc',
    });
  });

  it('drops stored values the queue no longer knows', () => {
    const applied = applyViewState(
      { status: ['open', 'archived'], severity: ['high', 'urgent'] },
      { ...DEFAULT_QUEUE_STATE }
    );

    expect(applied.status).toEqual(['open']);
    expect(applied.severity).toEqual(['high']);
  });
});

describe('built-in views', () => {
  it('are the four presets, all read-only', () => {
    expect(BUILT_IN_VIEWS.map(({ id, isBuiltIn }) => [id, isBuiltIn])).toEqual([
      ['needs_review', true],
      ['high_and_critical', true],
      ['assigned_to_me', true],
      ['unassigned', true],
    ]);
  });

  it('define what each preset shows', () => {
    expect(builtIn('needs_review').state).toEqual({ status: ['open'], has_pending_proposal: true });
    const status = ['open', 'in_progress'];
    expect(builtIn('high_and_critical').state).toEqual({ status, severity: ['high', 'critical'] });
    expect(builtIn('assigned_to_me').state).toEqual({ status, assignee: ['me'] });
    expect(builtIn('unassigned').state).toEqual({ status, assignee: ['none'] });
  });
});

describe('isViewActive', () => {
  it('matches whatever the page, page size and order of selected values', () => {
    const view = { severity: ['high', 'critical'] };

    expect(
      isViewActive(
        view,
        stateWith({ status: [], severity: ['critical', 'high'], page: 3, perPage: 50 })
      )
    ).toBe(true);
  });

  it('does not match once a filter is added', () => {
    expect(
      isViewActive(
        builtIn('unassigned').state,
        stateWith({ assignee: ['none'], severity: ['high'] })
      )
    ).toBe(false);
  });

  it('does not match a different sort', () => {
    expect(
      isViewActive(builtIn('unassigned').state, stateWith({ assignee: ['none'], sortOrder: 'asc' }))
    ).toBe(false);
  });

  it('matches a view without a range under any range, and one with a range only under its own', () => {
    const state = stateWith({ status: [], assignee: ['none'], createdFrom: 'now-90d' });

    expect(isViewActive({ assignee: ['none'] }, state)).toBe(true);
    expect(isViewActive({ assignee: ['none'], created_range: 'now-7d' }, state)).toBe(false);
  });
});

describe('findActiveView', () => {
  it('finds the view the queue shows, or none', () => {
    expect(findActiveView(BUILT_IN_VIEWS, stateWith({ assignee: ['me'] }))?.id).toBe(
      'assigned_to_me'
    );
    expect(findActiveView(BUILT_IN_VIEWS, { ...DEFAULT_QUEUE_STATE })).toBeUndefined();
  });
});

describe('entity filter in a view', () => {
  it('is active only while the queue is filtered to the same entities', () => {
    const view = toViewState(stateWith({ entity: ['host-7', 'jdoe'] }));

    expect(isViewActive(view, stateWith({ entity: ['jdoe', 'host-7'] }))).toBe(true);
    expect(isViewActive(view, stateWith({ entity: ['host-7'] }))).toBe(false);
    expect(isViewActive(view, stateWith({}))).toBe(false);
  });
});
