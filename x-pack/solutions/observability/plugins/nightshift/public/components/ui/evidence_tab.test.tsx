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
import {
  EVIDENCE_DETAIL_CLAMP,
  EvidenceTab,
  evidenceRows,
  type EvidenceItem,
} from './evidence_tab';

const GITHUB = { id: 'github', label: 'GitHub', icon: 'logoGithub' };
const ES = { id: 'elasticsearch', label: 'Elasticsearch', icon: 'logoElasticsearch' };
const row = (key: string, source: EvidenceItem['source'], extra: Partial<EvidenceItem> = {}) =>
  ({ key, title: key, source, ...extra }) as EvidenceItem;
const link = { label: 'Open in GitHub', href: 'https://github.com/x', external: true };
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const wrap = (ui: React.ReactElement) =>
  render(
    <EuiProvider>
      <I18nProvider>{ui}</I18nProvider>
    </EuiProvider>
  );

const order = () =>
  screen
    .getAllByTestId(/^nightshiftEvidenceRow-/)
    .map((node) => node.getAttribute('data-test-subj')!.replace('nightshiftEvidenceRow-', ''));

describe('evidenceRows', () => {
  const items = [
    row('old', GITHUB, { at: '2026-01-01T00:00:00Z' }),
    row('none', ES),
    row('new', GITHUB, { at: '2026-12-01T00:00:00Z', detail: 'Known as Checkout' }),
    row('mid', ES, { at: '2026-06-01T00:00:00Z' }),
  ];

  it('is newest first by default with rows that have no time last, whichever way it sorts', () => {
    expect(evidenceRows(items).map(({ key }) => key)).toEqual(['new', 'mid', 'old', 'none']);
    expect(
      evidenceRows(items, { sort: { field: 'at', direction: 'asc' } }).map(({ key }) => key)
    ).toEqual(['old', 'mid', 'new', 'none']);
  });

  it('sorting by source groups rows by source name, newest first inside', () => {
    expect(
      evidenceRows(items, { sort: { field: 'source', direction: 'asc' } }).map(({ key }) => key)
    ).toEqual(['mid', 'none', 'new', 'old']);
    expect(
      evidenceRows(items, { sort: { field: 'source', direction: 'desc' } }).map(({ key }) => key)
    ).toEqual(['new', 'old', 'mid', 'none']);
  });

  it('filters by source and by text', () => {
    expect(evidenceRows(items, { source: 'github' }).map(({ key }) => key)).toEqual(['new', 'old']);
    expect(evidenceRows(items, { query: 'checkout' }).map(({ key }) => key)).toEqual(['new']);
  });
});

describe('EvidenceTab', () => {
  it('is one table, newest first, and every row has a time cell', () => {
    wrap(
      <EvidenceTab
        items={[
          row('older', GITHUB, { at: ago(60) }),
          row('newest', ES, { at: ago(2) }),
          row('unknown', GITHUB),
          row('middle', GITHUB, { at: ago(10) }),
        ]}
      />
    );
    expect(order()).toEqual(['newest', 'middle', 'older', 'unknown']);
    const times = screen.getAllByTestId('nightshiftEvidenceWhen');
    expect(times).toHaveLength(4);
    expect(times[0]).toHaveTextContent('2 min ago');
    expect(times[3]).toHaveTextContent('Time not recorded');
    expect(screen.getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(
      expect.arrayContaining([expect.stringContaining('When'), expect.stringContaining('Source')])
    );
  });

  it('shows the exact local time in a tooltip and the muted note under it', async () => {
    const at = '2026-12-08T09:30:00Z';
    wrap(<EvidenceTab items={[row('a', GITHUB, { at, timeNote: 'Page updated' })]} />);
    const when = screen.getByTestId('nightshiftEvidenceWhen');
    expect(when).toHaveAttribute('title', at);
    expect(when).toHaveTextContent('Page updated');
    fireEvent.mouseOver(when);
    expect(await screen.findByText(new Date(at).toLocaleString())).toBeInTheDocument();
  });

  it('names the source with its logo and name only, and links to open it', () => {
    wrap(<EvidenceTab items={[row('Owner: Risk', GITHUB, { at: ago(5), links: [link] })]} />);
    expect(screen.getByTestId('nightshiftEvidenceSource')).toHaveTextContent('GitHub');
    expect(screen.queryByTestId('nightshiftEvidenceVia')).not.toBeInTheDocument();
    expect(screen.getByTestId('nightshiftEvidenceSource')).not.toHaveTextContent('via');
    expect(screen.getByTestId('nightshiftEvidenceLink')).toHaveTextContent('Open in GitHub');
  });

  it('sorts by Source when its header is clicked', () => {
    wrap(
      <EvidenceTab items={[row('es', ES, { at: ago(1) }), row('gh', GITHUB, { at: ago(2) })]} />
    );
    expect(order()).toEqual(['es', 'gh']);
    fireEvent.click(within(screen.getByTestId('nightshiftEvidenceTable')).getByText('Source'));
    expect(order()).toEqual(['es', 'gh']);
    fireEvent.click(within(screen.getByTestId('nightshiftEvidenceTable')).getByText('Source'));
    expect(order()).toEqual(['gh', 'es']);
  });

  it('has no Investigations or Wiki section or filter tab', () => {
    wrap(<EvidenceTab items={[row('a', GITHUB, { at: ago(1) })]} />);
    const tab = screen.getByTestId('nightshiftEvidence');
    expect(tab).not.toHaveTextContent('Investigations');
    expect(tab).not.toHaveTextContent('Wiki');
    expect(screen.getByTestId('nightshiftEvidenceControls')).toBeInTheDocument();
  });

  it('folds the long text under Details, clamped to about 400 characters until Show more', () => {
    const text = `start ${'x'.repeat(600)} end`;
    wrap(<EvidenceTab items={[row('r', GITHUB, { at: ago(1), detail: text })]} />);
    expect(screen.queryByTestId('nightshiftEvidenceDetails-r')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('nightshiftEvidenceDetailsToggle-r'));
    const details = screen.getByTestId('nightshiftEvidenceDetails-r');
    expect(details.textContent!.length).toBeLessThan(EVIDENCE_DETAIL_CLAMP + 30);
    expect(details).not.toHaveTextContent('end');
    fireEvent.click(screen.getByTestId('nightshiftEvidenceShowMore-r'));
    expect(screen.getByTestId('nightshiftEvidenceDetails-r')).toHaveTextContent('end');
  });

  it('above eight rows, a source filter and a search box narrow the table', () => {
    const items = [
      ...Array.from({ length: 5 }, (_, i) => row(`gh-${i}`, GITHUB, { at: ago(i + 1) })),
      ...Array.from({ length: 4 }, (_, i) => row(`es-${i}`, ES, { at: ago(i + 10) })),
    ];
    wrap(<EvidenceTab items={items} />);
    const select = screen.getByTestId('nightshiftEvidenceSourceFilter');
    expect(
      within(select)
        .getAllByRole('option')
        .map((o) => o.textContent)
    ).toEqual(['All sources (9)', 'GitHub (5)', 'Elasticsearch (4)']);
    fireEvent.change(select, { target: { value: 'elasticsearch' } });
    expect(order()).toEqual(['es-0', 'es-1', 'es-2', 'es-3']);
    fireEvent.change(select, { target: { value: '' } });
    fireEvent.change(screen.getByTestId('nightshiftEvidenceSearch'), {
      target: { value: 'gh-3' },
    });
    expect(order()).toEqual(['gh-3']);
  });

  it('shows controls even with a short list so source can still be filtered', () => {
    wrap(<EvidenceTab items={Array.from({ length: 3 }, (_, i) => row(`gh-${i}`, GITHUB))} />);
    expect(screen.getByTestId('nightshiftEvidenceControls')).toBeInTheDocument();
  });

  it('says when there is nothing, with the reason when known', () => {
    wrap(<EvidenceTab items={[]} emptyReason="This was added by hand" />);
    expect(screen.getByTestId('nightshiftEvidenceEmpty')).toHaveTextContent(
      'No evidence recorded yet · This was added by hand'
    );
  });
});

describe('EvidenceTab in a narrow flyout', () => {
  const long = 'A very long learned in label that would run over the next column when narrow';
  it('truncates the flexible columns with a tooltip, and hides a Connector that repeats the Source', () => {
    wrap(
      <div style={{ width: 360 }}>
        <EvidenceTab
          items={[
            row('a', GITHUB, {
              at: ago(5),
              method: long,
              connector: 'GitHub',
              title: 'Owner: Risk, from OWNERS.yaml in the fraud-detection repository',
              links: [link],
            }),
          ]}
        />
      </div>
    );
    expect(screen.queryByTestId('nightshiftEvidenceConnector')).not.toBeInTheDocument();
    expect(screen.getByTestId('nightshiftEvidenceMethod')).toHaveAttribute('title', long);
    expect(screen.getByTestId('nightshiftEvidenceMethod')).toHaveStyle('white-space: nowrap');
    expect(screen.getByTestId('nightshiftEvidenceRow-a')).toHaveTextContent('fraud-detection');
  });

  it('shows the Connector when it names a different instance than the Source', () => {
    wrap(<EvidenceTab items={[row('a', GITHUB, { connector: 'GitHub (prod org)' })]} />);
    expect(screen.getByTestId('nightshiftEvidenceConnector')).toHaveAttribute(
      'title',
      'GitHub (prod org)'
    );
  });
});
