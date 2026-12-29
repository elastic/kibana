/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InsightListState, SelectedInsight } from './insight_selection';
import { isInsightApplied, removeKuery, resolveInsightClick } from './insight_selection';

const listState = (overrides: Partial<InsightListState> = {}): InsightListState => ({
  viewMode: 'list',
  behindLatestOnly: false,
  search: '',
  selectedStatus: [],
  ...overrides,
});

const problems: SelectedInsight = {
  id: 'upgradeProblems',
  action: { type: 'kuery', kuery: '((failed) or (stuck))' },
};
const rollback: SelectedInsight = {
  id: 'rollbackAvailable',
  action: { type: 'kuery', kuery: 'valid_until > now' },
};
const healthy: SelectedInsight = {
  id: 'healthy',
  action: { type: 'status', statuses: ['healthy'] },
};
const offline: SelectedInsight = {
  id: 'offline',
  action: { type: 'status', statuses: ['offline'] },
};
const behind: SelectedInsight = {
  id: 'upgradeAvailable',
  action: { type: 'byVersion', behindLatestOnly: true },
};

describe('removeKuery', () => {
  it('takes the query out of a search that is only that query', () => {
    expect(removeKuery('(a)', '(a)')).toBe('');
  });

  it('takes it out of a search it was combined with, and gives back the rest as it was', () => {
    expect(removeKuery('(tags:prod) and (a)', '(a)')).toBe('tags:prod');
    expect(removeKuery('((x) or (y)) and (a)', '(a)')).toBe('(x) or (y)');
  });

  it('leaves a search that does not end with the query', () => {
    expect(removeKuery('tags:prod', '(a)')).toBe('tags:prod');
    expect(removeKuery('(a) and tags:prod', '(a)')).toBe('(a) and tags:prod');
  });
});

describe('isInsightApplied', () => {
  it('is false when no tile is selected', () => {
    expect(isInsightApplied(undefined, listState())).toBe(false);
  });

  it('follows the search for a tile with a query', () => {
    expect(isInsightApplied(problems, listState({ search: '((failed) or (stuck))' }))).toBe(true);
    expect(isInsightApplied(problems, listState({ search: 'tags:prod' }))).toBe(false);
  });

  it('follows the status filter for a tile with a status', () => {
    expect(isInsightApplied(healthy, listState({ selectedStatus: ['healthy'] }))).toBe(true);
    expect(isInsightApplied(healthy, listState({ selectedStatus: ['healthy', 'offline'] }))).toBe(
      false
    );
  });

  it('follows the view for the tile of the versions behind', () => {
    expect(
      isInsightApplied(behind, listState({ viewMode: 'byVersion', behindLatestOnly: true }))
    ).toBe(true);
    expect(isInsightApplied(behind, listState({ viewMode: 'byVersion' }))).toBe(false);
    expect(isInsightApplied(behind, listState())).toBe(false);
  });
});

describe('resolveInsightClick', () => {
  it('applies the query of a tile to the search', () => {
    expect(resolveInsightClick(problems, undefined, listState({ search: 'tags:prod' }))).toEqual({
      view: 'list',
      search: '(tags:prod) and ((failed) or (stuck))',
      selectedStatus: [],
      selected: problems,
    });
  });

  it('replaces the query of the tile selected before, and keeps what was searched', () => {
    const state = listState({ search: '(tags:prod) and ((failed) or (stuck))' });

    const result = resolveInsightClick(rollback, problems, state);

    expect(result.search).toBe('(tags:prod) and valid_until > now');
    expect(result.selected).toBe(rollback);
  });

  it('replaces a status with another one', () => {
    const result = resolveInsightClick(
      offline,
      healthy,
      listState({ selectedStatus: ['healthy'] })
    );

    expect(result.selectedStatus).toEqual(['offline']);
  });

  it('replaces a tile with a query by a tile with a status, and the other way round', () => {
    const toStatus = resolveInsightClick(
      healthy,
      problems,
      listState({ search: '((failed) or (stuck))' })
    );
    expect(toStatus).toMatchObject({ search: '', selectedStatus: ['healthy'], selected: healthy });

    const toQuery = resolveInsightClick(
      problems,
      healthy,
      listState({ selectedStatus: ['healthy'] })
    );
    expect(toQuery).toMatchObject({
      search: '((failed) or (stuck))',
      selectedStatus: [],
      selected: problems,
    });
  });

  it('clears the tile when it is clicked again', () => {
    const result = resolveInsightClick(
      problems,
      problems,
      listState({ search: '(tags:prod) and ((failed) or (stuck))' })
    );

    expect(result).toEqual({ view: 'list', search: 'tags:prod', selectedStatus: [] });
  });

  it('does not clear what the user changed since the tile was selected', () => {
    // The status filter was changed by hand: the tile does not own it any more
    const result = resolveInsightClick(
      offline,
      healthy,
      listState({ selectedStatus: ['healthy', 'inactive'] })
    );

    expect(result.selectedStatus).toEqual(['offline']);
  });

  it('opens the by version view, and leaves it for the list when another tile is clicked', () => {
    const open = resolveInsightClick(behind, undefined, listState({ search: 'tags:prod' }));
    expect(open).toMatchObject({
      view: 'byVersion',
      behindLatestOnly: true,
      search: 'tags:prod',
      selected: behind,
    });

    const leave = resolveInsightClick(
      healthy,
      behind,
      listState({ viewMode: 'byVersion', behindLatestOnly: true })
    );
    expect(leave).toMatchObject({ view: 'list', selectedStatus: ['healthy'], selected: healthy });
  });

  it('leaves the search alone for a tile without a query', () => {
    const userManaged: SelectedInsight = {
      id: 'userManaged',
      action: { type: 'kuery', kuery: '' },
    };

    expect(
      resolveInsightClick(userManaged, undefined, listState({ search: 'tags:prod' }))
    ).toMatchObject({
      search: 'tags:prod',
      selected: userManaged,
    });
  });
});
