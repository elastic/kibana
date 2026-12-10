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
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import type { Team } from '@kbn/nightshift-investigations-plugin/common';
import { buildKnowledgeGraph, memoryNodeId } from './knowledge_graph';
import { EntryLayout } from './entry_layout';
import { FilterChip, type FilterActions } from './filter_chips';
import { InvestigationMethod } from './evidence_section';

jest.mock('../../../hooks/use_kibana', () => ({
  useKibana: () => ({
    services: {
      application: {
        getUrlForApp: (_app: string, { path }: { path: string }) => `/app/nightshift${path}`,
      },
      http: {
        get: jest.fn(async () => ({
          title: 'Checkout is failing',
          metadata: { severity: 'high' },
        })),
      },
    },
  }),
}));
jest.mock('../../../data/sandbox_connectors/use_fetch_sandbox_connectors', () => ({
  useFetchSandboxConnectors: () => ({ data: { connectors: [] } }),
}));

const wrap = (ui: React.ReactElement) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <EuiProvider>
        <I18nProvider>{ui}</I18nProvider>
      </EuiProvider>
    </QueryClientProvider>
  );

/** A tiny stand-in for the wiki's filter state. */
const filterState = (initial: Record<string, string[]> = {}) => {
  const state: Record<string, string[]> = { ...initial };
  const toggle = jest.fn((key: string, value: string) => {
    const current = state[key] ?? [];
    state[key] = current.includes(value) ? current.filter((v) => v !== value) : [...current, value];
  });
  const actions: FilterActions = {
    isActive: (key, value) => (state[key] ?? []).includes(value),
    toggle: toggle as FilterActions['toggle'],
  };
  return { state, actions, toggle };
};

describe('FilterChip', () => {
  it('toggles the filter when clicked, and shows when it is applied', () => {
    const onToggle = jest.fn();
    const { rerender } = wrap(
      <FilterChip
        label="customer-0"
        tooltip="Filter"
        active={false}
        onToggle={onToggle}
        testSubj="chip"
      />
    );
    expect(screen.getByTestId('chip')).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByTestId('chip'));
    expect(onToggle).toHaveBeenCalledTimes(1);
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <EuiProvider>
          <I18nProvider>
            <FilterChip
              label="customer-0"
              tooltip="Filter"
              active
              onToggle={onToggle}
              testSubj="chip"
            />
          </I18nProvider>
        </EuiProvider>
      </QueryClientProvider>
    );
    expect(screen.getByTestId('chip')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('chip'));
    expect(onToggle).toHaveBeenCalledTimes(2);
  });

  it('has a separate button to open the thing itself', () => {
    wrap(
      <FilterChip
        label="Checkout is failing"
        tooltip="Filter"
        active={false}
        onToggle={jest.fn()}
        href="/app/nightshift/investigations?investigationId=x"
        testSubj="chip"
      />
    );
    expect(screen.getByTestId('chip-open')).toHaveAttribute(
      'href',
      expect.stringContaining('investigationId=x')
    );
  });
});

describe('InvestigationMethod', () => {
  it('shows the investigation title with a way to open it, and filters from its own button', async () => {
    const { actions, toggle } = filterState();
    wrap(<InvestigationMethod id="conv-12345678" filters={actions} />);
    // Until the title arrives it shows a short id; then the title.
    expect(await screen.findByText('Checkout is failing')).toBeInTheDocument();
    expect(screen.getByTestId('nightshiftKnowledgeMethodLink-conv-12345678')).toHaveAttribute(
      'href',
      expect.stringContaining('investigationId=conv-12345678')
    );
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeMethodFilter-conv-12345678'));
    expect(toggle).toHaveBeenLastCalledWith('learned_in', 'conv-12345678');
    expect(actions.isActive('learned_in', 'conv-12345678')).toBe(true);
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeMethodFilter-conv-12345678'));
    expect(actions.isActive('learned_in', 'conv-12345678')).toBe(false);
  });
});

describe('EntryLayout actions', () => {
  const teams: Team[] = [];
  const graph = buildKnowledgeGraph({
    teams,
    pages: [],
    serviceCounts: [],
    memories: [
      {
        id: 'm1',
        title: 'Proxy 502s',
        context: 'Seen in us-east-2.',
        tags: ['memory', 'ingress'],
        archived: false,
        conversation_id: 'conv-12345678',
        updated_at: '2026-12-06T00:00:00.000Z',
        confidence: 0.5,
        usefulness: 0.5,
      } as never,
    ],
  });
  const node = graph.byId.get(memoryNodeId('m1'))!;
  const layout = (props: Partial<React.ComponentProps<typeof EntryLayout>> = {}) => (
    <EntryLayout
      onClose={jest.fn()}
      graph={graph}
      node={node}
      onOpen={jest.fn()}
      investigations={['conv-12345678']}
      sources={['slack']}
      details={[]}
      actions={[]}
      {...props}
    />
  );

  it('has no Found in section: the investigation is a row on the Evidence tab, with its Method', async () => {
    const { actions, toggle } = filterState();
    wrap(layout({ filters: actions }));
    // Sources and investigations are on the Evidence tab, not sections of the Overview.
    expect(
      screen.queryByTestId('nightshiftKnowledgeRelatedSection-foundIn')
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('nightshiftKnowledgeRelatedSection-sources')
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeEntryTab-evidence'));
    const evidence = screen.getByTestId('nightshiftKnowledgeEvidence');
    expect(await screen.findByText('Checkout is failing')).toBeInTheDocument();
    expect(evidence).toHaveTextContent('Slack');
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeMethodFilter-conv-12345678'));
    expect(toggle).toHaveBeenLastCalledWith('learned_in', 'conv-12345678');
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeEvidenceFilter-slack'));
    expect(toggle).toHaveBeenLastCalledWith('source', 'slack');
  });

  it('has no back link of its own (EUI draws Back), and no Show in list or Filter by this', () => {
    wrap(layout());
    expect(screen.queryByTestId('nightshiftKnowledgeBackTo')).not.toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftKnowledgeShowRelated')).not.toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftKnowledgeFilterByThis')).not.toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftKnowledgeJumpToRelated')).not.toBeInTheDocument();
  });

  it('has "Help me update" in the footer menu, which opens the agent with exactly that text', async () => {
    const onAskGap = jest.fn();
    wrap(layout({ onAskGap, onReport: jest.fn() }));
    const footer = screen.getByTestId('nightshiftKnowledgeEntryFooter');
    fireEvent.click(within(footer).getByTestId('nightshiftKnowledgeEntryActions'));
    expect(screen.getByTestId('nightshiftKnowledgeHelpUpdate')).toHaveTextContent('Help me update');
    expect(screen.queryByTestId('nightshiftKnowledgeArticleAsk')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeHelpUpdate'));
    fireEvent.click(await screen.findByTestId('nightshiftAgentAction-talk'));
    expect(onAskGap).toHaveBeenCalledWith('Help me populate details for Proxy 502s');
  });
});
