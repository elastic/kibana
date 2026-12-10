/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import type { WikiPageSummary } from '../knowledge/wiki/types';
import { KnowledgeSection } from './knowledge_card';
import { ObjectFlyoutContext } from './object_flyout';

const mockOpenChat = jest.fn();
let mockPages: WikiPageSummary[] = [];

let mockMemories: unknown[] = [];
let mockTrees: unknown[] = [];
jest.mock('../knowledge/wiki/use_all_knowledge', () => ({
  useAllMemoryPages: () => ({ memories: mockMemories, isLoading: false }),
}));
jest.mock('../knowledge/decision_trees/use_decision_trees', () => ({
  useDecisionTrees: () => ({ data: { trees: mockTrees } }),
}));
jest.mock('../../data/ownership/use_ownership_api', () => ({
  useOwnershipServices: () => ({ data: { services: [] } }),
}));
jest.mock('../../data/investigations/use_fetch_investigation_services', () => ({
  useFetchInvestigationServices: () => ({ services: [], isLoading: false }),
}));
jest.mock('../knowledge/wiki/use_wiki', () => ({
  useWikiPages: () => ({ data: { pages: mockPages } }),
}));
jest.mock('../../data/ownership/use_ownership', () => ({
  useTeams: () => ({
    data: {
      teams: [
        {
          slug: 'sre',
          name: 'SRE',
          status: 'accepted',
          aliases: [],
          history: [],
          services: [{ name: 'shipping', status: 'accepted' }],
        },
        {
          slug: 'commerce',
          name: 'Commerce',
          status: 'accepted',
          aliases: [],
          history: [],
          services: [],
        },
      ],
    },
  }),
}));
jest.mock('../../hooks/use_kibana', () => ({
  useKibana: () => ({
    services: {
      application: {
        getUrlForApp: (app: string, { path }: { path: string }) => `/app/${app}${path}`,
        navigateToUrl: jest.fn(),
      },
      agentBuilder: { openChat: mockOpenChat },
    },
  }),
}));

const page = (id: string, title: string, entityType: string, updated = '2026-12-01') =>
  ({
    id,
    title,
    entity_type: entityType,
    status: 'tentative',
    corroborations: 0,
    updated_at: `${updated}T00:00:00.000Z`,
  }) as WikiPageSummary;

const open = jest.fn();
const renderTeam = (team: string, name: string) =>
  render(
    <EuiProvider>
      <I18nProvider>
        <ObjectFlyoutContext.Provider value={{ open }}>
          <KnowledgeSection filter={{ team }} name={name} />
        </ObjectFlyoutContext.Provider>
      </I18nProvider>
    </EuiProvider>
  );
const renderSection = (service: string) =>
  render(
    <EuiProvider>
      <I18nProvider>
        <ObjectFlyoutContext.Provider value={{ open }}>
          <KnowledgeSection filter={{ service }} name={service} />
        </ObjectFlyoutContext.Provider>
      </I18nProvider>
    </EuiProvider>
  );

const rows = () =>
  screen
    .getAllByTestId(/^nightshiftKnowledgeEntry-/)
    .map((row) => row.getAttribute('data-test-subj')!.replace('nightshiftKnowledgeEntry-', ''));

beforeEach(() => {
  open.mockClear();
  mockOpenChat.mockClear();
  mockMemories = [];
  mockTrees = [];
  mockPages = [
    page('pm_1', 'Shipping outage one', 'postmortem', '2026-11-01'),
    page('pm_2', 'Shipping outage two', 'postmortem', '2026-11-20'),
    page('pm_3', 'Shipping outage three', 'postmortem', '2026-10-01'),
    page('pm_4', 'Shipping outage four', 'postmortem', '2026-09-01'),
    page('alert_1', 'Shipping latency', 'alert'),
    page('rb_1', 'Restart shipping', 'runbook'),
    page('rb_2', 'Drain shipping', 'runbook'),
  ];
});

describe('KnowledgeSection', () => {
  it('lists up to ten entries newest first, with a wiki link for the rest', () => {
    renderSection('shipping');
    const section = screen.getByTestId('nightshiftKnowledgeSection');
    expect(section).toBeInTheDocument();
    const shown = rows();
    expect(shown).toHaveLength(7);
    // Newest (2026-12-01) first, then by title; then older postmortems.
    expect(shown.slice(0, 3)).toEqual(['page:rb_2', 'page:rb_1', 'page:alert_1']);
    expect(shown.slice(3)).toEqual(['page:pm_2', 'page:pm_1', 'page:pm_3', 'page:pm_4']);
    expect(screen.getByTestId('nightshiftKnowledgeViewInWiki')).toHaveTextContent(
      'View all 7 in the wiki'
    );
  });

  it('a type chip narrows the list and the wiki link, which carries the service and the type', () => {
    renderSection('shipping');
    expect(screen.getByTestId('nightshiftKnowledgeChip-all')).toHaveTextContent('All');
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeChip-postmortem'));
    expect(rows().every((id) => id.startsWith('page:pm_'))).toBe(true);
    expect(rows()).toHaveLength(4);
    const link = screen.getByTestId('nightshiftKnowledgeViewInWiki');
    expect(link).toHaveTextContent('View all 4 in the wiki');
    const params = new URLSearchParams(link.getAttribute('href')!.split('?')[1]);
    expect(params.get('svc')).toBe('shipping');
    expect(params.get('type')).toBe('postmortem');
    expect(params.get('group')).toBe('type');
    expect(screen.queryByTestId('nightshiftKnowledgeChip-dashboard')).not.toBeInTheDocument();
  });

  it('a row opens that entry beside the flyout', () => {
    renderSection('shipping');
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeEntryOpen-page:rb_1'));
    expect(open).toHaveBeenCalledWith({ kind: 'entry', id: 'page:rb_1' });
    // A short time, so the row stays one line; the long form is on hover.
    expect(
      within(screen.getByTestId('nightshiftKnowledgeEntry-page:rb_1')).getByTestId(
        'nightshiftKnowledgeEntryTime'
      ).textContent
    ).toMatch(/^(now|\d+(m|h|d|mo|y))$/);
    expect(screen.getByTestId('nightshiftKnowledgeEntryOpen-page:rb_1')).toHaveAttribute(
      'title',
      'Restart shipping'
    );
  });

  it('type chips are an icon and a count, with the full type name as their accessible name', () => {
    renderSection('shipping');
    const chip = screen.getByTestId('nightshiftKnowledgeChip-postmortem');
    expect(chip).toHaveTextContent(/^4$/);
    expect(chip).toHaveAccessibleName('Postmortems: 4');
    expect(chip).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(chip);
    expect(chip).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('nightshiftKnowledgeChip-all')).toHaveAccessibleName('All: 7');
  });

  it('with nothing, it says so and offers Find knowledge, with no runbook action', () => {
    mockPages = [];
    renderSection('autoops');
    expect(screen.getByTestId('nightshiftKnowledgeEmpty')).toHaveTextContent(
      'Nothing in the wiki about autoops yet'
    );
    expect(screen.queryByTestId('nightshiftKnowledgeAskRunbook')).not.toBeInTheDocument();
    expect(screen.getByTestId('nightshiftKnowledgeFindKnowledge')).toHaveTextContent(
      'Find knowledge'
    );
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeFindKnowledge'));
    expect(mockOpenChat).toHaveBeenCalledWith(
      expect.objectContaining({
        initialMessage: expect.stringContaining('find knowledge about the service autoops'),
      })
    );
    expect(screen.getByTestId('nightshiftKnowledgeViewInWiki')).toBeInTheDocument();
  });

  it('a team counts memories and decision trees too, as the wiki Team filter does', () => {
    mockPages = [];
    mockMemories = [
      {
        id: 'm1',
        title: 'Commerce paging etiquette',
        context: 'How the Commerce team pages',
        tags: [],
        updated_at: '2026-12-01T00:00:00.000Z',
      },
    ];
    mockTrees = [
      {
        tree_id: 't1',
        symptom: 'commerce high latency',
        title: 'Commerce latency triage',
        status: 'established',
        version: 1,
        node_count: 3,
        edge_count: 2,
        learning_count: 0,
        updated_at: '2026-12-02T00:00:00.000Z',
      },
    ];
    renderTeam('commerce', 'Commerce');
    expect(screen.getByTestId('nightshiftKnowledgeSection')).toBeInTheDocument();
    expect(screen.getByTestId('nightshiftKnowledgeChip-all')).toHaveTextContent('All 2');
    expect(screen.queryByTestId('nightshiftKnowledgeEmpty')).not.toBeInTheDocument();
    expect(rows()).toHaveLength(2);
    const params = new URLSearchParams(
      screen.getByTestId('nightshiftKnowledgeViewInWiki').getAttribute('href')!.split('?')[1]
    );
    expect(params.get('teamFilter')).toBe('commerce');
  });
});
