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
        graph={graph}
        node={node}
        onOpen={onOpen}
        onAsk={jest.fn()}
        summary="The ingress proxy returned 502s in us-east-2."
        content={'## Alert\n\nRead the proxy logs.'}
        investigations={['conv-12345678']}
        details={[{ key: 'usefulness', label: 'Usefulness', value: '67%' }]}
        actions={[{ key: 'archive', label: 'Archive', icon: 'archive', onClick: onArchive }]}
      />
    );

    // The name is the header's only title; the body's own headings are content.
    expect(
      within(screen.getByTestId('nightshiftKnowledgeEntryHeader'))
        .getAllByRole('heading')
        .map((heading) => heading.textContent)
    ).toEqual(['Proxy 502s']);
    expect(screen.getByTestId('nightshiftKnowledgeEntryType')).toHaveTextContent('Memory');
    expect(screen.getByTestId('nightshiftKnowledgeConfidence')).toHaveAttribute(
      'data-confidence',
      'low'
    );
    expect(screen.getByTestId('nightshiftKnowledgeEntryMeta')).toHaveTextContent('Learned in');
    expect(screen.getByTestId('nightshiftKnowledgeEntryContent')).toHaveTextContent(
      'Read the proxy logs.'
    );
    expect(screen.getByTestId('nightshiftKnowledgeEntryDetails')).toHaveTextContent('67%');

    // The proxy is only named in the text, so it is a "possibly related" name match, collapsed.
    expect(screen.queryByTestId('nightshiftKnowledgeRelated-service:ingress-proxy')).toBeNull();
    fireEvent.click(screen.getByTestId('nightshiftKnowledgePossiblyToggle'));
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeRelated-service:ingress-proxy'));
    expect(onOpen).toHaveBeenCalledWith(
      expect.objectContaining({ id: serviceNodeId('ingress-proxy') })
    );

    // Archive and the like live in the overflow menu, not in the content.
    expect(screen.queryByText('Archive')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeEntryMore'));
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeEntryAction-archive'));
    expect(onArchive).toHaveBeenCalled();
  });

  it('has Overview and Evidence tabs; Evidence holds the status, the sources and the investigations', () => {
    const node = graph.byId.get(memoryNodeId('m1'))!;
    wrap(
      <EntryLayout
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
    // Status, two sources, one investigation.
    expect(tab).toHaveTextContent('Evidence (4)');
    fireEvent.click(tab);
    const evidence = screen.getByTestId('nightshiftKnowledgeEvidence');
    expect(
      Array.from(evidence.querySelectorAll('[data-section]')).map((el) =>
        el.getAttribute('data-section')
      )
    ).toEqual(['status', 'sources', 'investigations']);
    expect(screen.getByTestId('nightshiftKnowledgeEvidenceNoLinks')).toHaveTextContent(
      'No link was recorded for 1 of these sources'
    );
  });

  it('has a footer to confirm or report, and the report goes to Nightshift with the note', () => {
    const onConfirm = jest.fn();
    const onReport = jest.fn();
    const node = graph.byId.get(memoryNodeId('m1'))!;
    wrap(
      <EntryLayout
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
    expect(screen.getByTestId('nightshiftKnowledgeConfirmedBy')).toHaveTextContent(
      'Confirmed by ana'
    );
    expect(screen.getByTestId('nightshiftKnowledgeConfidence')).toHaveAttribute(
      'data-confidence',
      'high'
    );
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeConfirm'));
    expect(onConfirm).toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('nightshiftKnowledgeReport'));
    expect(screen.getByTestId('nightshiftKnowledgeReportSend')).toBeDisabled();
    fireEvent.change(screen.getByTestId('nightshiftKnowledgeReportNote'), {
      target: { value: 'The cluster moved to us-east-1' },
    });
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeReportSend'));
    expect(onReport).toHaveBeenCalledWith('The cluster moved to us-east-1');
  });

  it('puts the title on its own row and has no previous/next buttons', () => {
    const node = graph.byId.get(memoryNodeId('m1'))!;
    wrap(
      <EntryLayout
        graph={graph}
        node={node}
        onOpen={jest.fn()}
        investigations={[]}
        details={[]}
        actions={[]}
      />
    );
    expect(screen.getByTestId('nightshiftKnowledgeEntryTitle')).toHaveTextContent('Proxy 502s');
    expect(screen.queryByTestId('nightshiftKnowledgeReader-previous')).not.toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftKnowledgeReader-next')).not.toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftKnowledgeEntryFooter')).not.toBeInTheDocument();
  });
});
