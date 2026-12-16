/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InvestigationFacets } from '@kbn/agentic-investigations-plugin/common/investigations/investigation';
import {
  getAssigneeOptions,
  getEntityOptions,
  getPendingProposalOptions,
  getPendingProposalSelection,
  getSeverityOptions,
  getStatusOptions,
  PENDING_ANY,
  PENDING_NONE,
  toAssigneeSelection,
  toPendingProposalFilters,
} from './filter_options';
import { toQueueMetrics } from './metrics_strip';

const FACETS: InvestigationFacets = {
  total: 46,
  status: { open: 20, in_progress: 6, closed: 20 },
  severity: { low: 5, medium: 10, high: 12, critical: 4, none: 15 },
  assignee: { none: 9, u_1: 7, u_2: 3 },
  proposal_category: { configure: 2, respond: 5 },
  has_pending_proposal: { yes: 7, no: 39 },
  entity: { 'host-7': 3, jdoe: 8, 'aws-prod': 3 },
};

describe('getStatusOptions', () => {
  it('lists the three statuses with their counts', () => {
    expect(getStatusOptions(FACETS)).toEqual([
      { key: 'open', label: 'Open', count: 20 },
      { key: 'in_progress', label: 'In progress', count: 6 },
      { key: 'closed', label: 'Closed', count: 20 },
    ]);
  });

  it('has no counts until the facets load', () => {
    expect(getStatusOptions().map(({ count }) => count)).toEqual([undefined, undefined, undefined]);
  });
});

describe('getSeverityOptions', () => {
  it('lists the most severe first and not set last', () => {
    expect(getSeverityOptions(FACETS).map(({ key, count }) => [key, count])).toEqual([
      ['critical', 4],
      ['high', 12],
      ['medium', 10],
      ['low', 5],
      ['none', 15],
    ]);
  });
});

describe('pending proposals filter', () => {
  it('lists any and none, then the categories by urgency', () => {
    expect(getPendingProposalOptions([], FACETS).map(({ key, count }) => [key, count])).toEqual([
      [PENDING_ANY, 7],
      [PENDING_NONE, 39],
      ['respond', 5],
      ['configure', 2],
    ]);
  });

  it('keeps a selected category that no longer has a count', () => {
    expect(getPendingProposalOptions(['investigate'], FACETS)).toContainEqual({
      key: 'investigate',
      label: 'Investigate',
      count: 0,
    });
  });

  it('reads the selection from the filters', () => {
    expect(
      getPendingProposalSelection({ hasPendingProposal: true, proposalCategory: ['respond'] })
    ).toEqual([PENDING_ANY, 'respond']);
    expect(
      getPendingProposalSelection({ hasPendingProposal: false, proposalCategory: [] })
    ).toEqual([PENDING_NONE]);
  });

  it('clears the other options when none is checked', () => {
    expect(
      toPendingProposalFilters([PENDING_ANY, 'respond', PENDING_NONE], {
        hasPendingProposal: true,
        proposalCategory: ['respond'],
      })
    ).toEqual({ hasPendingProposal: false, proposalCategory: [] });
  });

  it('clears none when another option is checked after it', () => {
    const previous = { hasPendingProposal: false, proposalCategory: [] };

    expect(toPendingProposalFilters([PENDING_NONE, 'respond'], previous)).toEqual({
      hasPendingProposal: undefined,
      proposalCategory: ['respond'],
    });
    expect(toPendingProposalFilters([PENDING_NONE, PENDING_ANY], previous)).toEqual({
      hasPendingProposal: true,
      proposalCategory: [],
    });
  });

  it('clears everything when the last option is unchecked', () => {
    expect(
      toPendingProposalFilters([], { hasPendingProposal: false, proposalCategory: [] })
    ).toEqual({ hasPendingProposal: undefined, proposalCategory: [] });
  });
});

describe('assignee filter', () => {
  const profiles = [
    { uid: 'u_1', name: 'Ada' },
    { uid: 'u_2', name: 'Grace' },
  ];

  it('lists the viewing user once, as me, then unassigned and the other users', () => {
    expect(
      getAssigneeOptions({
        selected: [],
        facets: FACETS,
        profiles,
        currentUser: { uid: 'u_1', name: 'Ada' },
      })
    ).toEqual([
      { key: 'me', label: 'Ada (you)', count: 7 },
      { key: 'none', label: 'Unassigned', count: 9 },
      { key: 'u_2', label: 'Grace', count: 3 },
    ]);
  });

  it('leaves me out for a user without a profile', () => {
    const options = getAssigneeOptions({ selected: [], facets: FACETS, profiles });

    expect(options.map(({ key }) => key)).toEqual(['none', 'u_1', 'u_2']);
  });

  it('keeps a selected user with no investigations, named unknown until the profile loads', () => {
    expect(getAssigneeOptions({ selected: ['u_9'], facets: FACETS, profiles })).toContainEqual({
      key: 'u_9',
      label: 'Unknown user',
      count: 0,
    });
  });

  it("reads the viewing user's own uid as me", () => {
    expect(toAssigneeSelection(['u_1', 'me', 'u_2'], 'u_1')).toEqual(['me', 'u_2']);
    expect(toAssigneeSelection(['u_1'], undefined)).toEqual(['u_1']);
  });
});

describe('toQueueMetrics', () => {
  it('reads the four tiles from the facets', () => {
    expect(toQueueMetrics(FACETS).map(({ id, value }) => [id, value])).toEqual([
      ['open', 26],
      ['unassigned', 9],
      ['highAndCritical', 16],
      ['pendingProposals', 7],
    ]);
  });

  it('counts no unassigned investigations when the facet has none', () => {
    const metrics = toQueueMetrics({ ...FACETS, assignee: {} });

    expect(metrics.find(({ id }) => id === 'unassigned')?.value).toBe(0);
  });
});

describe('getEntityOptions', () => {
  it('lists the entities with their counts, the most investigated first', () => {
    expect(getEntityOptions([], FACETS)).toEqual([
      { key: 'jdoe', label: 'jdoe', count: 8 },
      { key: 'aws-prod', label: 'aws-prod', count: 3 },
      { key: 'host-7', label: 'host-7', count: 3 },
    ]);
  });

  it('keeps a selected entity nothing matches any more, to be cleared', () => {
    expect(getEntityOptions(['gone'], FACETS).at(-1)).toEqual({
      key: 'gone',
      label: 'gone',
      count: 0,
    });
  });

  it('lists only the selected ones, without counts, until the facets load', () => {
    expect(getEntityOptions(['host-7'])).toEqual([
      { key: 'host-7', label: 'host-7', count: undefined },
    ]);
  });

  it('does not read inherited object keys as counts', () => {
    expect(getEntityOptions(['constructor'], FACETS).at(-1)?.count).toBe(0);
  });
});
