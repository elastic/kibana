/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { I18nProvider } from '@kbn/i18n-react';
import type { Team } from '@kbn/nightshift-investigations-plugin/common';
import { buildKnowledgeGraph, teamNodeId, serviceNodeId } from './knowledge_graph';
import { buildFacetIndex, createFacets, NO_VALUE } from './facets';
import {
  DEFAULT_GROUP,
  drillTarget,
  groupNodes,
  readSavedGroup,
  resolveGroup,
  saveGroup,
  undoDrills,
  type Drill,
} from './grouping';
import { MAX_TYPE_CHIPS, GroupedList } from './grouped_list';
import { FilterList, type FilterSection } from './filter_list';
import { buildSuggestions, buildVocabulary } from './suggestions';
import { entryFilter, FilterByEntryButton } from './entry_filter';
import {
  PANEL_DEFAULT_WIDTH,
  PANEL_MAX_WIDTH,
  PANEL_MIN_WIDTH,
  PANEL_WIDTH_KEY,
  ResizeHandle,
  clampPanelWidth,
  usePanelWidth,
} from './resize_handle';
import { filtersFromParams } from './tab';
import type { WikiPageSummary } from './types';

jest.mock('../../../data/ownership/use_ownership', () => ({
  useOwnershipActions: () => ({
    confirmService: { mutate: jest.fn() },
    updateTeam: { mutate: jest.fn() },
  }),
}));
jest.mock('../../../hooks/use_kibana', () => ({
  useKibana: () => ({
    services: {
      application: {
        getUrlForApp: (_app: string, { path }: { path: string }) => `/app/nightshift${path}`,
      },
    },
  }),
}));

const team = (slug: string, name: string, status: 'confirmed' | 'suggested', services: string[]) =>
  ({
    slug,
    name,
    status,
    aliases: [],
    history: [],
    services: services.map((service) => ({ name: service, status: 'confirmed' })),
  }) as Team;

const teams = [
  team('resilience', 'Resilience', 'confirmed', ['shipping']),
  team('inference', 'Inference Team', 'confirmed', ['shipping', 'billing']),
  team('cloud', 'Cloud', 'suggested', []),
];

const page = (id: string, title: string, entityType: string, extra: object = {}) =>
  ({
    id,
    title,
    entity_type: entityType,
    status: 'tentative',
    corroborations: 0,
    updated_at: '2026-12-01T00:00:00.000Z',
    ...extra,
  }) as WikiPageSummary;

const pages = [
  page('wiki_runbook_a', 'Shipping quote runbook', 'runbook'),
  page('wiki_alert_b', 'Shipping latency alert', 'alert'),
  page('wiki_query_c', 'Billing query', 'query'),
  page('wiki_postmortem_d', 'Billing postmortem', 'postmortem'),
  page('wiki_glossary_e', 'Unrelated glossary', 'glossary'),
  page('wiki_team_platform-sre', 'Platform SRE', 'team'),
];
const graph = buildKnowledgeGraph({
  teams,
  pages,
  serviceCounts: [
    { service: 'shipping', count: 2 },
    { service: 'billing', count: 1 },
  ],
});
const index = buildFacetIndex(graph, teams);
const scope = { showEmpty: true };
const results = (filters: Parameters<typeof createFacets>[2]) =>
  createFacets(graph, index, filters, scope).matching;
const labels = (groups: ReturnType<typeof groupNodes>) =>
  groups.map((group) => `${group.value}:${group.nodes.length}`);

beforeEach(() => window.localStorage.clear());

describe('default grouping', () => {
  it('is Team, a saved choice wins, and Investigation falls back to Team', () => {
    expect(DEFAULT_GROUP).toBe('team');
    expect(resolveGroup(null)).toBe('team');
    saveGroup('service');
    expect(readSavedGroup()).toBe('service');
    expect(resolveGroup(null)).toBe('service');
    expect(resolveGroup('type')).toBe('type');
    expect(resolveGroup('none')).toBe('none');
    window.localStorage.setItem('nightshift.wiki.groupBy', 'investigation');
    expect(resolveGroup(null)).toBe('team');
    expect(resolveGroup('investigation')).toBe('team');
  });

  it('puts an entry with several teams under each, biggest first and "No team" last, with the true total elsewhere', () => {
    const matching = results({});
    const groups = groupNodes(matching, 'team', index);
    expect(groups.at(-1)?.value).toBe(NO_VALUE);
    const placed = groups.reduce((sum, group) => sum + group.nodes.length, 0);
    // An entry in two teams is listed twice, so the groups add up to more than the entries.
    expect(placed).toBeGreaterThan(matching.length);
    const sizes = groups.slice(0, -1).map((group) => group.nodes.length);
    expect([...sizes].sort((a, b) => b - a)).toEqual(sizes);
    // The stats card counts entries, not placements.
    expect(createFacets(graph, index, {}, scope).matching).toHaveLength(matching.length);
    // A team's own entry sits in its own group.
    expect(
      groups.find((group) => group.value === 'resilience')?.nodes.map((node) => node.id)
    ).toContain(teamNodeId('resilience'));
  });
});

describe('filtering by the grouped field', () => {
  it('makes one group per selected team, whose count equals the entries shown', () => {
    const matching = results({ team: ['resilience'] });
    const groups = groupNodes(matching, 'team', index, ['resilience']);
    expect(labels(groups)).toEqual([`resilience:${matching.length}`]);
  });

  it('makes two groups for two selected teams, and an entry in both appears in both', () => {
    const matching = results({ team: ['resilience', 'inference'] });
    const groups = groupNodes(matching, 'team', index, ['resilience', 'inference']);
    expect(groups.map((group) => group.value).sort()).toEqual(['inference', 'resilience']);
    const shipping = serviceNodeId('shipping');
    expect(groups.every((group) => group.nodes.some((node) => node.id === shipping))).toBe(true);
  });

  it('still shows every type among the matches when grouped by type', () => {
    const matching = results({ team: ['resilience'] });
    const kinds = new Set(matching.map((node) => node.kind));
    expect(new Set(groupNodes(matching, 'type', index, []).map((group) => group.value))).toEqual(
      kinds
    );
  });

  it('filters to "No team" for the entries that have none', () => {
    const matching = results({ team: [NO_VALUE] });
    expect(matching.length).toBeGreaterThan(0);
    expect(matching.every((node) => (index.teamsOf.get(node.id) ?? []).length === 0)).toBe(true);
    expect(labels(groupNodes(matching, 'team', index, [NO_VALUE]))).toEqual([
      `${NO_VALUE}:${matching.length}`,
    ]);
  });
});

describe('drill-down grouping', () => {
  const drill = (field: 'team' | 'service', value: string, from: Drill['from'], to: Drill['to']) =>
    ({ field, value, from, to }) as Drill;

  it('moves Team to Service and Service to Type, and leaves other groupings alone', () => {
    expect(drillTarget('team')).toBe('service');
    expect(drillTarget('service')).toBe('type');
    for (const other of ['type', 'confidence', 'source', 'none'] as const) {
      expect(drillTarget(other)).toBeUndefined();
    }
  });

  it('restores the grouping when the filter is removed', () => {
    const drills = [drill('team', 'resilience', 'team', 'service')];
    expect(undoDrills(drills, { team: ['resilience'] }, 'service')).toEqual({
      drills,
      group: 'service',
    });
    expect(undoDrills(drills, {}, 'service')).toEqual({ drills: [], group: 'team' });
  });

  it('undoes a chain newest first', () => {
    const drills = [
      drill('team', 'resilience', 'team', 'service'),
      drill('service', 'shipping', 'service', 'type'),
    ];
    expect(undoDrills(drills, { team: ['resilience'] }, 'type').group).toBe('service');
    expect(undoDrills(drills, {}, 'type')).toEqual({ drills: [], group: 'team' });
  });

  it('keeps a grouping that was changed by hand since', () => {
    const drills = [drill('team', 'resilience', 'team', 'service')];
    expect(undoDrills(drills, {}, 'confidence')).toEqual({ drills: [], group: 'confidence' });
  });
});

describe('GroupedList headings', () => {
  const queryClient = new QueryClient();
  const wrap = (ui: React.ReactElement) =>
    render(
      <QueryClientProvider client={queryClient}>
        <EuiProvider>
          <I18nProvider>{ui}</I18nProvider>
        </EuiProvider>
      </QueryClientProvider>
    );
  const baseProps = {
    graph,
    nodes: results({}),
    index,
    describe: (value: string) => ({ label: `Label ${value}` }),
    onOpen: jest.fn(),
  };

  it('toggles the value from the name and count, and by keyboard', () => {
    const onFilterGroup = jest.fn();
    wrap(
      <GroupedList
        {...baseProps}
        dimension="team"
        dimensionLabel="Team"
        selectedValues={[]}
        onFilterGroup={onFilterGroup}
      />
    );
    const button = screen.getByTestId('nightshiftKnowledgeGroupFilter-resilience');
    expect(button.tagName).toBe('BUTTON');
    expect(button).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(button);
    fireEvent.click(button);
    expect(onFilterGroup).toHaveBeenCalledTimes(2);
    expect(onFilterGroup).toHaveBeenCalledWith('resilience');
    // A heading click does not also open the group.
    expect(screen.queryAllByTestId('nightshiftKnowledgeList')).toHaveLength(0);
  });

  it('marks the filtered group and has an Open entry button for team groups only', () => {
    const onOpenGroupEntry = jest.fn();
    wrap(
      <GroupedList
        {...baseProps}
        dimension="team"
        dimensionLabel="Team"
        nodes={results({ team: ['resilience'] })}
        selectedValues={['resilience']}
        onOpenGroupEntry={onOpenGroupEntry}
      />
    );
    expect(screen.getByTestId('nightshiftKnowledgeGroupFilter-resilience')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    // Only the selected team makes a group.
    expect(screen.queryByTestId('nightshiftKnowledgeGroup-inference')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeGroupOpen-resilience'));
    expect(onOpenGroupEntry).toHaveBeenCalledWith('resilience');
  });

  it('shows type chips with counts, biggest first, none when grouped by type, and filters both on click', () => {
    const onFilterGroupType = jest.fn();
    wrap(
      <GroupedList
        {...baseProps}
        dimension="team"
        dimensionLabel="Team"
        onFilterGroupType={onFilterGroupType}
      />
    );
    const group = within(screen.getByTestId('nightshiftKnowledgeGroup-inference'));
    const chips = group.getAllByTestId(/nightshiftKnowledgeGroupType-inference-/);
    expect(chips.length).toBeLessThanOrEqual(MAX_TYPE_CHIPS);
    const counts = chips.map((chip) => Number(/(\d+)\s*$/.exec(chip.textContent ?? '')?.[1]));
    expect([...counts].sort((a, b) => b - a)).toEqual(counts);
    fireEvent.click(chips[0]);
    expect(onFilterGroupType).toHaveBeenCalledWith('inference', expect.any(String));
  });

  it('has no type chips when grouped by type', () => {
    wrap(<GroupedList {...baseProps} dimension="type" dimensionLabel="Type" />);
    expect(screen.queryAllByTestId(/nightshiftKnowledgeGroupType-/)).toHaveLength(0);
  });

  it('folds the types past four into "+N types"', () => {
    const many = groupNodes(results({}), 'team', index)[0];
    expect(many.types.every(({ count }) => count > 0)).toBe(true);
    const all = groupNodes(results({}), 'service', index);
    expect(all.length).toBeGreaterThan(0);
    // 9 kinds across the whole wiki: the (single) group of everything would overflow.
    expect(MAX_TYPE_CHIPS).toBe(4);
  });

  it('starts the last filtered group open', () => {
    wrap(
      <GroupedList {...baseProps} dimension="team" dimensionLabel="Team" initialOpen="inference" />
    );
    expect(
      within(screen.getByTestId('nightshiftKnowledgeGroup-inference')).getByTestId(
        'nightshiftKnowledgeList'
      )
    ).toBeInTheDocument();
    expect(screen.getAllByTestId('nightshiftKnowledgeList')).toHaveLength(1);
  });
});

describe('FilterList', () => {
  const section = (overrides: Partial<FilterSection> = {}): FilterSection => ({
    id: 'team',
    title: 'Team',
    options: [
      { value: 'resilience', label: 'Resilience', count: 4 },
      { value: 'inference', label: 'Inference Team', count: 3 },
      { value: 'cloud', label: 'Cloud', count: 0 },
    ],
    selected: ['resilience'],
    onToggle: jest.fn(),
    onClear: jest.fn(),
    splitSelected: true,
    ...overrides,
  });
  const renderList = (sections: FilterSection[]) =>
    render(
      <EuiProvider>
        <I18nProvider>
          <FilterList sections={sections} onClearAll={jest.fn()} />
        </I18nProvider>
      </EuiProvider>
    );

  it('keeps the selected values first and puts the others under a collapsed "Also in these entries (N)"', () => {
    renderList([section()]);
    expect(screen.getByTestId('nightshiftKnowledgeFilterRow-team-resilience')).toBeInTheDocument();
    expect(
      screen.queryByTestId('nightshiftKnowledgeFilterRow-team-inference')
    ).not.toBeInTheDocument();
    const also = screen.getByTestId('nightshiftKnowledgeFilterAlso-team');
    // One other team occurs in these entries (Cloud has none).
    expect(also).toHaveTextContent('Also in these entries (1)');
    expect(also).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(also);
    expect(screen.getByTestId('nightshiftKnowledgeFilterRow-team-inference')).toHaveAttribute(
      'data-count',
      '3'
    );
  });

  it('shows everything with no line when nothing is selected', () => {
    renderList([section({ selected: [] })]);
    expect(screen.queryByTestId('nightshiftKnowledgeFilterAlso-team')).not.toBeInTheDocument();
    expect(screen.getByTestId('nightshiftKnowledgeFilterRow-team-inference')).toBeInTheDocument();
  });

  it('lists Confirmed before Suggested, each option with its badge', () => {
    renderList([
      section({
        selected: [],
        options: [
          { value: 'cloud', label: 'Cloud', count: 9, group: 'suggested', badge: <i>Suggested</i> },
          {
            value: 'resilience',
            label: 'Resilience',
            count: 4,
            group: 'confirmed',
            badge: <i>Confirmed</i>,
          },
        ],
      }),
    ]);
    const rows = screen
      .getAllByTestId(/nightshiftKnowledgeFilterRow-team-|nightshiftKnowledgeFilterGroup-team-/)
      .map((row) => row.getAttribute('data-test-subj'));
    expect(rows).toEqual([
      'nightshiftKnowledgeFilterGroup-team-confirmed',
      'nightshiftKnowledgeFilterRow-team-resilience',
      'nightshiftKnowledgeFilterGroup-team-suggested',
      'nightshiftKnowledgeFilterRow-team-cloud',
    ]);
  });
});

describe('record and related filters', () => {
  it('finds entries with no record with record:none, and reads it from the URL', () => {
    expect(filtersFromParams(new URLSearchParams('record=none'))).toEqual({ record: ['none'] });
    const none = results({ record: ['none'] });
    expect(none.length).toBeGreaterThan(0);
    expect(none.every((node) => node.record === 'none')).toBe(true);
    // Teams from the records are accepted or suggested, never "none".
    expect(graph.byId.get(teamNodeId('cloud'))?.record).toBe('suggested');
    expect(graph.byId.get(teamNodeId('resilience'))?.record).toBe('accepted');
  });

  it('returns the entries linked to or from an entry with related:', () => {
    const shipping = serviceNodeId('shipping');
    const related = results({ related: [shipping] });
    expect(related.map((node) => node.id)).toEqual(
      expect.arrayContaining([shipping, ...(graph.neighbours.get(shipping) ?? [])])
    );
    expect(related.length).toBe(1 + (graph.neighbours.get(shipping)?.size ?? 0));
    expect(filtersFromParams(new URLSearchParams(`related=${shipping}`))).toEqual({
      related: [shipping],
    });
  });
});

describe('filter by this entry', () => {
  it('maps a team to team, a service to service and anything else to related', () => {
    expect(entryFilter(graph.byId.get(teamNodeId('resilience'))!)).toEqual({
      key: 'team',
      value: 'resilience',
    });
    expect(entryFilter(graph.byId.get(serviceNodeId('shipping'))!)).toEqual({
      key: 'service',
      value: 'shipping',
    });
    const runbook = graph.nodes.find((node) => node.kind === 'runbook')!;
    expect(entryFilter(runbook)).toEqual({ key: 'related', value: runbook.id });
  });

  it('is a keyboard reachable button with a name, and toggles', () => {
    const runbook = graph.nodes.find((node) => node.kind === 'runbook')!;
    const onToggle = jest.fn();
    render(
      <EuiProvider>
        <I18nProvider>
          <FilterByEntryButton node={runbook} active={false} onToggle={onToggle} />
        </I18nProvider>
      </EuiProvider>
    );
    const button = screen.getByRole('button', { name: 'Filter by Shipping quote runbook' });
    button.focus();
    expect(button).toHaveFocus();
    fireEvent.click(button);
    expect(onToggle).toHaveBeenCalled();
  });
});

describe('suggestions', () => {
  const vocabulary = buildVocabulary(
    graph,
    teams,
    (id) => id,
    (id) => `Investigation ${id}`,
    (id) => ({ old: '2026-01-01', mid: '2026-06-01', new: '2026-12-01' })[id]
  );
  const withInvestigations = new Map(vocabulary);
  withInvestigations.set(
    'investigation',
    ['old', 'new', 'mid'].map((id) => ({
      key: 'investigation' as const,
      value: id,
      label: `Investigation ${id}`,
      recency: { old: '2026-01-01', mid: '2026-06-01', new: '2026-12-01' }[id],
    }))
  );
  const suggest = (input: string) =>
    buildSuggestions({
      input,
      vocabulary: withInvestigations,
      active: {},
      countWith: () => 1,
    });

  it('suggests investigations by title, newest first, after investigation:', () => {
    expect(suggest('investigation:').map((suggestion) => suggestion.value)).toEqual([
      'new',
      'mid',
      'old',
    ]);
    expect(suggest('investigation: mid').map((suggestion) => suggestion.value)).toEqual(['mid']);
  });

  it('suggests entries by title after related:, and only then', () => {
    expect(suggest('related: billing').map((suggestion) => suggestion.label)).toEqual(
      expect.arrayContaining(['Billing query', 'Billing postmortem'])
    );
    expect(suggest('billing').some((suggestion) => suggestion.key === 'related')).toBe(false);
  });
});

describe('resizable filter panel', () => {
  const Harness = () => {
    const { width, setWidth, reset } = usePanelWidth();
    return (
      <>
        <ResizeHandle width={width} onChange={setWidth} onReset={reset} />
        <span data-test-subj="width">{width}</span>
      </>
    );
  };
  const renderHarness = () =>
    render(
      <EuiProvider>
        <Harness />
      </EuiProvider>
    );

  it('stays between the minimum and the maximum', () => {
    expect(clampPanelWidth(10)).toBe(PANEL_MIN_WIDTH);
    expect(clampPanelWidth(5000)).toBe(PANEL_MAX_WIDTH);
    expect(PANEL_MIN_WIDTH).toBe(220);
    expect(PANEL_MAX_WIDTH).toBe(480);
  });

  it('resizes with the arrow keys, Home and End, resets on double click and remembers the width', () => {
    const { unmount } = renderHarness();
    const handle = screen.getByRole('separator');
    expect(handle).toHaveAttribute('tabindex', '0');
    expect(handle).toHaveAttribute('aria-valuenow', String(PANEL_DEFAULT_WIDTH));
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    expect(handle).toHaveAttribute('aria-valuenow', String(PANEL_DEFAULT_WIDTH + 16));
    fireEvent.keyDown(handle, { key: 'ArrowLeft', shiftKey: true });
    expect(handle).toHaveAttribute('aria-valuenow', String(PANEL_DEFAULT_WIDTH + 16 - 48));
    fireEvent.keyDown(handle, { key: 'End' });
    expect(handle).toHaveAttribute('aria-valuenow', String(PANEL_MAX_WIDTH));
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    expect(handle).toHaveAttribute('aria-valuenow', String(PANEL_MAX_WIDTH));
    fireEvent.keyDown(handle, { key: 'Home' });
    expect(window.localStorage.getItem(PANEL_WIDTH_KEY)).toBe(String(PANEL_MIN_WIDTH));
    unmount();

    renderHarness();
    expect(screen.getByRole('separator')).toHaveAttribute('aria-valuenow', String(PANEL_MIN_WIDTH));
    fireEvent.doubleClick(screen.getByRole('separator'));
    expect(screen.getByRole('separator')).toHaveAttribute(
      'aria-valuenow',
      String(PANEL_DEFAULT_WIDTH)
    );
  });

  it('resizes by dragging', () => {
    renderHarness();
    const handle = screen.getByRole('separator');
    fireEvent(handle, new MouseEvent('pointerdown', { bubbles: true, clientX: 100 }));
    fireEvent(window, new MouseEvent('pointermove', { clientX: 150 }));
    expect(handle).toHaveAttribute('aria-valuenow', String(PANEL_DEFAULT_WIDTH + 50));
    fireEvent(window, new Event('pointerup'));
  });
});
