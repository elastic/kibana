/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { I18nProvider } from '@kbn/i18n-react';
import { buildEvidenceRows, EntryEvidence, entryEvidenceCount } from './evidence_section';

jest.mock('../../../hooks/use_kibana', () => ({
  useKibana: () => ({
    services: {
      application: {
        getUrlForApp: (app: string, { path }: { path: string }) => `/app/${app}${path}`,
      },
      http: {
        get: jest.fn(async () => ({
          title: 'Checkout is failing',
          metadata: { severity: 'high', status: 'open' },
        })),
      },
    },
  }),
}));
jest.mock('../../../data/sandbox_connectors/use_fetch_sandbox_connectors', () => ({
  useFetchSandboxConnectors: () => ({
    data: {
      connectors: [
        { id: 'rootly', name: 'rootly', connector_type_id: '.http' },
        { id: 'elastic-pagerduty', name: 'Elastic PagerDuty', connector_type_id: '.http' },
      ],
    },
  }),
}));

const wrap = (ui: React.ReactElement) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <EuiProvider>
        <I18nProvider>{ui}</I18nProvider>
      </EuiProvider>
    </QueryClientProvider>
  );

describe('buildEvidenceRows', () => {
  it('lists each piece of evidence, then the sources that have none', () => {
    expect(
      buildEvidenceRows(
        ['rootly', 'slack'],
        [{ source: 'rootly', label: 'Rootly service', url: 'https://rootly.com/account/services' }]
      ).map(({ source, label }) => [source, label])
    ).toEqual([
      ['rootly', 'Rootly service'],
      ['slack', undefined],
    ]);
  });

  it('includes a source that only appears in the evidence', () => {
    expect(
      buildEvidenceRows([], [{ source: 'elastic-pagerduty', label: 'PagerDuty team' }]).map(
        ({ source }) => source
      )
    ).toEqual(['elastic-pagerduty']);
  });
});

describe('EntryEvidence: Learned in a scan or a chat', () => {
  const scan = {
    kind: 'scan' as const,
    id: 'scan-1',
    label: 'GitHub scan · 9 Dec',
    at: '2026-12-09T10:00:00.000Z',
  };
  const chat = {
    kind: 'chat' as const,
    id: 'chat-1',
    label: 'Chat with Roshan',
    at: '2026-12-02T10:00:00.000Z',
  };

  it('counts a row for each run, and one older investigation id once', () => {
    expect(entryEvidenceCount([], [], [], [scan, chat])).toBe(3);
    expect(
      entryEvidenceCount(
        [],
        [],
        ['conv-1'],
        [{ kind: 'investigation', id: 'conv-1', label: 'x', at: scan.at }]
      )
    ).toBe(2);
  });

  it('shows a scan as a link that filters the wiki to what that scan found', () => {
    const toggle = jest.fn();
    wrap(<EntryEvidence learnedIn={[scan]} filters={{ isActive: () => false, toggle }} />);
    expect(screen.getByTestId('nightshiftEvidenceRow-scan-scan-1')).toHaveTextContent(
      'Learned in a scan'
    );
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeMethodScan-scan-1'));
    expect(toggle).toHaveBeenCalledWith('learned_in', 'scan-1');
  });

  it('shows a chat as a link to its conversation', () => {
    wrap(<EntryEvidence learnedIn={[chat]} />);
    expect(screen.getByTestId('nightshiftKnowledgeMethodChat-chat-1')).toHaveAttribute(
      'href',
      expect.stringContaining('investigationId=chat-1')
    );
  });
});

describe('EntryEvidence (the Evidence tab)', () => {
  it('has a status line even with no sources, and counts it', () => {
    wrap(<EntryEvidence sources={[]} evidence={[]} />);
    expect(screen.getByTestId('nightshiftEvidenceRow-status')).toHaveTextContent(
      'Written by Nightshift · not confirmed yet'
    );
    expect(entryEvidenceCount([], [], [])).toBe(1);
    // Each investigation it was learned in is a row.
    expect(entryEvidenceCount(['slack'], [], ['conv-1'])).toBe(3);
  });

  it('has a Method column: the investigation (linked, with its state), who wrote it, where it was read', async () => {
    wrap(
      <EntryEvidence
        sources={['slack']}
        investigations={['conv-12345678']}
        updatedAt="2026-12-07T00:00:00.000Z"
      />
    );
    const headers = screen.getAllByRole('columnheader').map((cell) => cell.textContent);
    expect(headers).toEqual(['When', 'Source', 'Learned in', 'What', 'Details']);
    expect(screen.getByTestId('nightshiftEvidenceRow-status')).toHaveTextContent(
      'Written by Nightshift'
    );
    const row = screen.getByTestId('nightshiftEvidenceRow-investigation-conv-12345678');
    expect(await within(row).findByText('Checkout is failing')).toBeInTheDocument();
    expect(within(row).getByText('open')).toBeInTheDocument();
    expect(within(row).getByTestId('nightshiftKnowledgeMethodLink-conv-12345678')).toHaveAttribute(
      'href',
      expect.stringContaining('investigationId=conv-12345678')
    );
    expect(screen.getByTestId('nightshiftEvidenceRow-slack-none')).toHaveTextContent('Read from');
  });

  it('times each row: the page updated time for evidence with none, and says so', () => {
    wrap(
      <EntryEvidence
        sources={['slack']}
        evidence={[{ source: 'rootly', label: 'Rootly team' }]}
        updatedAt="2026-12-07T00:00:00.000Z"
      />
    );
    const times = screen.getAllByTestId('nightshiftEvidenceWhen');
    expect(times).toHaveLength(3);
    times.forEach((time) => expect(time).toHaveTextContent('Page updated'));
    cleanup();
    wrap(<EntryEvidence sources={['slack']} />);
    expect(screen.getAllByTestId('nightshiftEvidenceWhen')[1]).toHaveTextContent(
      'Time not recorded'
    );
  });

  it('says who confirmed it', () => {
    wrap(<EntryEvidence confirmation={{ user: 'ana', at: '2026-12-07T00:00:00.000Z' }} />);
    expect(screen.getByTestId('nightshiftEvidenceRow-status')).toHaveTextContent(
      'Confirmed by ana'
    );
    expect(screen.getByTestId('nightshiftEvidenceRow-status')).toHaveTextContent('Edited by ana');
  });

  it('lists each source once, links first, opening the source in a new tab', () => {
    wrap(
      <EntryEvidence
        sources={['slack', 'rootly', 'elastic-pagerduty']}
        evidence={[
          {
            source: 'rootly',
            label: 'Rootly team: Checkout',
            url: 'https://rootly.com/account/teams',
          },
          {
            source: 'elastic-pagerduty',
            label: 'PagerDuty service: checkout',
            url: 'https://elastic.pagerduty.com/service-directory/PNWS05J',
          },
        ]}
      />
    );
    // One row per source, after the status row.
    expect(screen.getAllByTestId(/^nightshiftEvidenceRow-/)).toHaveLength(4);
    expect(screen.getByTestId('nightshiftEvidenceRow-rootly-0')).toHaveTextContent('rootly');
    const rootly = screen.getByTestId('nightshiftEvidenceRow-rootly-0');
    expect(rootly).toHaveTextContent('Rootly team: Checkout');
    const link = within(rootly).getByTestId('nightshiftEvidenceLink');
    expect(link).toHaveAttribute('href', 'https://rootly.com/account/teams');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
    expect(link).toHaveTextContent('Open in rootly');
  });

  it('lists rows without a link plainly', () => {
    wrap(
      <EntryEvidence
        sources={['slack']}
        evidence={[{ source: 'rootly', label: 'Rootly service: checkout' }]}
      />
    );
    expect(screen.queryByText('No link recorded yet')).not.toBeInTheDocument();
    expect(screen.getByTestId('nightshiftEvidenceRow-slack-none')).toHaveTextContent(
      'Read to write this entry'
    );
    expect(screen.queryByTestId('nightshiftEvidenceLink')).not.toBeInTheDocument();
  });

  it('puts rows with a link first in the list of rows, one row per source', () => {
    const rows = buildEvidenceRows(
      ['slack', 'rootly'],
      [
        { source: 'slack', label: 'A thread' },
        { source: 'rootly', label: 'Rootly team', url: 'https://rootly.com' },
      ]
    );
    expect(rows.map(({ source }) => source)).toEqual(['rootly', 'slack']);
  });

  it('has a filter icon on each source row', () => {
    const toggle = jest.fn();
    wrap(
      <EntryEvidence
        sources={['slack', 'rootly']}
        evidence={[{ source: 'rootly', label: 'Rootly team', url: 'https://rootly.com' }]}
        filters={{ isActive: (_key, value) => value === 'slack', toggle }}
      />
    );
    fireEvent.click(screen.getByTestId('nightshiftKnowledgeEvidenceFilter-rootly'));
    expect(toggle).toHaveBeenLastCalledWith('source', 'rootly');
    expect(screen.getByTestId('nightshiftKnowledgeEvidenceFilter-slack')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
  });

  it('does not list the investigations it came from: they are in the entry itself', () => {
    wrap(<EntryEvidence investigations={['conv-12345678']} investigationTitle="Checkout down" />);
    expect(
      screen.queryByTestId('nightshiftEvidenceRow-investigation:conv-12345678')
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('nightshiftKnowledgeEvidence')).not.toHaveTextContent(
      'Checkout down'
    );
  });
});
