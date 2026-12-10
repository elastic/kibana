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
import { buildKnowledgeGraph, memoryNodeId, serviceNodeId } from './knowledge_graph';
import { EntryLayout, withoutLeadingTitle } from './entry_layout';
import { FlyoutMenuActionsContext } from '../../ownership/flyout_stack';

jest.mock('../../../hooks/use_kibana', () => ({
  useKibana: () => ({
    services: {
      application: {
        getUrlForApp: (_app: string, { path }: { path: string }) => `/app/nightshift${path}`,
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

const teams: Team[] = [
  {
    slug: 'sre',
    name: 'SRE',
    status: 'confirmed',
    aliases: [],
    history: [],
    services: [{ name: 'ingress-proxy', status: 'confirmed' }],
  },
];

const graph = buildKnowledgeGraph({
  teams,
  pages: [],
  serviceCounts: [],
  memories: [
    {
      id: 'm1',
      title: 'Proxy 502s',
      context: 'The ingress proxy returned 502s in us-east-2.',
      tags: ['memory'],
      archived: false,
      conversation_id: 'conv-12345678',
      updated_at: '2026-12-06T00:00:00.000Z',
      confidence: 0.26,
      usefulness: 0.67,
    } as never,
  ],
});

describe('withoutLeadingTitle', () => {
  it('drops a first H1 and keeps the rest', () => {
    expect(withoutLeadingTitle('# Proxy 502s (observed 2026-12-07)\n\n## Alert\nBody')).toBe(
      '## Alert\nBody'
    );
    expect(withoutLeadingTitle('## Alert\nBody')).toBe('## Alert\nBody');
  });
});

describe('EntryLayout', () => {
  it('shows one title, confidence with its reason, recency, content, related and details', () => {
    const onOpen = jest.fn();
    const onArchive = jest.fn();
    const node = graph.byId.get(memoryNodeId('m1'))!;
    wrap(
      <EntryLayout
        onClose={jest.fn()}
        graph={graph}
        node={node}
        onOpen={onOpen}
        summary="The ingress proxy returned 502s in us-east-2."
        content={'## Alert\n\nRead the proxy logs.'}
        investigations={['conv-12345678']}
        details={[{ key: 'usefulness', label: 'Usefulness', value: '67%' }]}
        actions={[{ key: 'archive', label: 'Archive', icon: 'archive', onClick: onArchive }]}
      />
    );

    // The name is the header's only title; the body's own headings are content.
    const headings = within(screen.getByTestId('nightshiftKnowledgeEntryHeader')).getAllByRole(
      'heading'
    );
    expect(headings).toHaveLength(1);
    expect(screen.getByTestId('nightshiftKnowledgeEntryName')).toHaveTextContent('Proxy 502s');
    // The small type label sits above the name, in the same title.
    const typeLabel = screen.getByTestId('nightshiftKnowledgeEntryTypeLabel');
    expect(
      typeLabel.compareDocumentPosition(screen.getByTestId('nightshiftKnowledgeEntryName')) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(screen.getByTestId('nightshiftKnowledgeEntryTypeLabel')).toHaveTextContent('Memory');
    expect(screen.getByTestId('nightshiftKnowledgeConfidence')).toHaveAttribute(
      'data-confidence',
      'low'
    );
    // Where it was learned is in the Evidence Method column, not the header.
    expect(screen.getByTestId('nightshiftKnowledgeEntryMeta')).not.toHaveTextContent('Learned in');
    expect(screen.queryByTestId('nightshiftKnowledgeLearnedIn')).not.toBeInTheDocument();
    expect(screen.getByTestId('nightshiftKnowledgeEntryContent')).toHaveTextContent(
      'Read the proxy logs.'
    );
    expect(screen.getByTestId('nightshiftKnowledgeEntryDetails')).toHaveTextContent('67%');

    // Related is its own tab (entries only in its count); the proxy, named only in the text, is a
    // "name match" row under Applies to, not in a "Possibly related" section.
    expect(screen.queryByTestId('nightshiftKnowledgeRelated-service:ingress-proxy')).toBeNull();
    expect(screen.getByTestId('nightshiftKnowledgeEntryTabCount-related')).toHaveTextContent('0');
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeEntryTab-related'));
    expect(screen.queryByTestId('nightshiftKnowledgePossiblyToggle')).not.toBeInTheDocument();
    expect(
      screen.getByTestId('nightshiftKnowledgeRelatedRow-service:ingress-proxy')
    ).toHaveTextContent('name match');
    // Applies-to rows carry the kind's icon and a state mark; a team or service opens on a click.
    expect(screen.getByTestId('nightshiftEntryState-service:ingress-proxy')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeRelated-service:ingress-proxy'));
    expect(onOpen).toHaveBeenCalledWith(
      expect.objectContaining({ id: serviceNodeId('ingress-proxy') })
    );

    // Archive and the like live in the overflow menu, not in the content.
    expect(screen.queryByText('Archive')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeEntryActions'));
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeEntryAction-archive'));
    expect(onArchive).toHaveBeenCalled();
  });

  it('has Overview, Related and Evidence tabs; Evidence holds the status, the sources and the investigations as Method', () => {
    const node = graph.byId.get(memoryNodeId('m1'))!;
    wrap(
      <EntryLayout
        onClose={jest.fn()}
        graph={graph}
        node={node}
        onOpen={jest.fn()}
        investigations={['conv-12345678']}
        sources={['slack']}
        evidence={[
          { source: 'rootly', label: 'Rootly team: SRE', url: 'https://rootly.com/account/teams' },
        ]}
        details={[]}
        actions={[]}
      />
    );
    // Overview first, with no Evidence section left in it.
    expect(screen.getByTestId('nightshiftKnowledgeEntryTab-overview')).toHaveAttribute(
      'aria-selected',
      'true'
    );
    expect(screen.queryByTestId('nightshiftKnowledgeEvidence')).not.toBeInTheDocument();
    const tab = screen.getByTestId('nightshiftKnowledgeEntryTab-evidence');
    // Status, two sources and the investigation it was learned in (its Method).
    expect(tab).toHaveTextContent(/^Evidence/);
    expect(screen.getByTestId('nightshiftKnowledgeEntryTabCount-evidence')).toHaveTextContent('4');
    fireEvent.click(tab);
    const evidence = screen.getByTestId('nightshiftKnowledgeEvidence');
    expect(within(evidence).getAllByTestId(/^nightshiftEvidenceRow-/)).toHaveLength(4);
    expect(evidence).not.toHaveTextContent('Investigations');
    expect(evidence).not.toHaveTextContent('Wiki');
  });

  it('has an Actions menu to confirm or report, and the report goes to Nightshift with the note', () => {
    const onConfirm = jest.fn();
    const onReport = jest.fn();
    const node = graph.byId.get(memoryNodeId('m1'))!;
    wrap(
      <EntryLayout
        onClose={jest.fn()}
        graph={graph}
        node={{ ...node, confirmedBy: [{ user: 'ana', at: '2026-12-07T00:00:00.000Z' }] }}
        onOpen={jest.fn()}
        investigations={[]}
        details={[]}
        actions={[]}
        onConfirm={onConfirm}
        onReport={onReport}
      />
    );
    // Who confirmed it is on the Evidence tab; the header has no state for an entry.
    expect(screen.queryByTestId('nightshiftKnowledgeConfirmedBy')).not.toBeInTheDocument();
    expect(screen.getByTestId('nightshiftKnowledgeConfidence')).toHaveAttribute(
      'data-confidence',
      'high'
    );
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeEntryActions'));
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeEntryAction-confirm'));
    expect(onConfirm).toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('nightshiftKnowledgeEntryActions'));
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeEntryAction-report'));
    expect(screen.getByTestId('nightshiftKnowledgeReportSend')).toBeDisabled();
    fireEvent.change(screen.getByTestId('nightshiftKnowledgeReportNote'), {
      target: { value: 'The cluster moved to us-east-1' },
    });
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeReportSend'));
    expect(onReport).toHaveBeenCalledWith('The cluster moved to us-east-1');
  });

  it('uses the shared object header (type label, title) and has no previous/next buttons', () => {
    const node = graph.byId.get(memoryNodeId('m1'))!;
    wrap(
      <EntryLayout
        onClose={jest.fn()}
        graph={graph}
        node={node}
        onOpen={jest.fn()}
        investigations={[]}
        details={[]}
        actions={[]}
      />
    );
    expect(screen.getByTestId('nightshiftKnowledgeEntryName')).toHaveTextContent('Proxy 502s');
    expect(screen.queryByTestId('nightshiftKnowledgeReader-previous')).not.toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftKnowledgeReader-next')).not.toBeInTheDocument();
    // Without Agent Builder the footer still offers Help me update, with Talk disabled.
    expect(screen.getByTestId('nightshiftKnowledgeEntryFooter')).toBeInTheDocument();
  });

  it('puts Show relationships in the menu bar, not the header, and keeps one even meta row', () => {
    const onShowRelationships = jest.fn();
    const setMenuActions = jest.fn();
    const node = graph.byId.get(memoryNodeId('m1'))!;
    wrap(
      <FlyoutMenuActionsContext.Provider value={setMenuActions}>
        <EntryLayout
          onClose={jest.fn()}
          graph={graph}
          node={{ ...node, confirmedBy: [{ user: 'ana', at: '2026-12-07T00:00:00.000Z' }] }}
          onOpen={jest.fn()}
          onShowRelationships={onShowRelationships}
          investigations={[]}
          sources={['slack']}
          details={[]}
          actions={[]}
        />
      </FlyoutMenuActionsContext.Provider>
    );
    const header = screen.getByTestId('nightshiftKnowledgeEntryHeader');
    expect(
      within(header).queryByTestId('nightshiftKnowledgeEntryShowRelationships')
    ).not.toBeInTheDocument();
    expect(screen.queryByText('Show relationships')).not.toBeInTheDocument();
    const [actions] = setMenuActions.mock.calls[setMenuActions.mock.calls.length - 1];
    expect(actions).toHaveLength(1);
    expect(actions[0]).toEqual(
      expect.objectContaining({
        'aria-label': 'Show relationships',
        toolTipContent: 'Show relationships',
        iconType: 'graphApp',
        'data-test-subj': 'nightshiftKnowledgeEntryShowRelationships',
      })
    );
    actions[0].onClick();
    expect(onShowRelationships).toHaveBeenCalled();

    // The heading names the entry only: the type line above it is hidden from assistive tech.
    expect(within(header).getByRole('heading')).toHaveAccessibleName('Proxy 502s');
    expect(screen.getByTestId('nightshiftKnowledgeEntryTypeLine')).toHaveAttribute(
      'aria-hidden',
      'true'
    );
    // One row of badges with no labels: confidence, the sources as icons, then Updated as text.
    const row = screen.getByTestId('nightshiftKnowledgeEntryMetaRow');
    expect(Array.from(row.children).map((item) => item.getAttribute('data-test-subj'))).toEqual([
      'nightshiftKnowledgeEntryMeta',
      'nightshiftKnowledgeEntryMeta-sources',
      'nightshiftKnowledgeEntryMeta-updated',
    ]);
    expect(screen.getByTestId('nightshiftKnowledgeConfidence')).toHaveTextContent(/confidence$/);
    expect(screen.getByTestId('nightshiftKnowledgeConfidence')).toHaveClass('euiBadge');
    expect(screen.getByTestId('nightshiftHeaderSource-slack')).toHaveAccessibleName('Slack');
    expect(row).not.toHaveTextContent('Sources');
    expect(screen.getByTestId('nightshiftKnowledgeEntryMeta-updated')).toHaveTextContent(
      /^Updated /
    );
  });

  it('leaves out meta items with no value', () => {
    const node = graph.byId.get(memoryNodeId('m1'))!;
    wrap(
      <EntryLayout
        onClose={jest.fn()}
        graph={graph}
        node={{ ...node, updatedAt: undefined }}
        onOpen={jest.fn()}
        investigations={[]}
        details={[]}
        actions={[]}
      />
    );
    expect(screen.getByTestId('nightshiftKnowledgeEntryMeta')).toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftKnowledgeEntryMeta-updated')).not.toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftKnowledgeEntryMeta-sources')).not.toBeInTheDocument();
  });
});
