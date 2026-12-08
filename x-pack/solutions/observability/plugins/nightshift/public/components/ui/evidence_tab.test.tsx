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
import { EvidenceTab, evidenceSections, type EvidenceItem } from './evidence_tab';

const item = (key: string, kind: EvidenceItem['kind'], extra: Partial<EvidenceItem> = {}) => ({
  key,
  kind,
  title: key,
  ...extra,
});
const link = { label: 'View in PagerDuty', href: 'https://pd.example/x', external: true };

const wrap = (ui: React.ReactElement) =>
  render(
    <EuiProvider>
      <I18nProvider>{ui}</I18nProvider>
    </EuiProvider>
  );

const sectionsShown = () =>
  Array.from(document.querySelectorAll('[data-section]')).map((node) =>
    node.getAttribute('data-section')
  );

describe('evidenceSections', () => {
  it('keeps the fixed order, newest first, sources with links first, five investigations at most', () => {
    const items: EvidenceItem[] = [
      item('wiki-1', 'wiki'),
      item('old-source', 'sources', { at: '2026-01-01', links: [link] }),
      item('new-source', 'sources', { at: '2026-12-01' }),
      item('linked-new', 'sources', { at: '2026-11-01', links: [link] }),
      item('mark', 'status'),
      ...Array.from({ length: 7 }, (_, i) =>
        item(`inv-${i}`, 'investigations', { at: `2026-12-0${i + 1}` })
      ),
    ];
    const sections = evidenceSections(items);
    expect(sections.map(({ kind }) => kind)).toEqual([
      'status',
      'sources',
      'investigations',
      'wiki',
    ]);
    expect(sections[1].items.map(({ key }) => key)).toEqual([
      'linked-new',
      'old-source',
      'new-source',
    ]);
    expect(sections[1].withoutLink).toBe(1);
    expect(sections[2].items.map(({ key }) => key)).toEqual([
      'inv-6',
      'inv-5',
      'inv-4',
      'inv-3',
      'inv-2',
    ]);
    expect(sections[2].total).toBe(7);
  });

  it('filters by kind and by text', () => {
    const items = [item('a', 'sources', { detail: 'Known as Checkout' }), item('b', 'data')];
    expect(evidenceSections(items, { kind: 'data' }).map(({ kind }) => kind)).toEqual(['data']);
    expect(evidenceSections(items, { query: 'checkout' })[0].items[0].key).toBe('a');
  });
});

describe('EvidenceTab', () => {
  it('shows each section with a heading and count, and one shared "no links" line', () => {
    wrap(
      <EvidenceTab
        items={[
          item('mark', 'status', { title: 'Confirmed by elastic in the UI · today' }),
          item('pd', 'sources', { links: [link] }),
          item('rootly', 'sources'),
          item('slack', 'sources'),
        ]}
      />
    );
    expect(sectionsShown()).toEqual(['status', 'sources']);
    expect(screen.getByTestId('nightshiftEvidenceSection-sources')).toHaveTextContent(
      'Where we found it (3)'
    );
    expect(screen.getByTestId('nightshiftEvidenceNoLinks')).toHaveTextContent(
      'No links were recorded for 2 of these sources'
    );
    expect(screen.getAllByTestId('nightshiftEvidenceLink')).toHaveLength(1);
    expect(screen.queryByTestId('nightshiftEvidenceControls')).not.toBeInTheDocument();
  });

  it('above eight items, a type filter and a search box narrow the list', () => {
    const items = [
      ...Array.from({ length: 5 }, (_, i) => item(`source-${i}`, 'sources')),
      ...Array.from({ length: 4 }, (_, i) => item(`data-${i}`, 'data')),
    ];
    wrap(<EvidenceTab items={items} />);
    expect(screen.getByTestId('nightshiftEvidenceControls')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('nightshiftEvidenceFilter-data'));
    expect(sectionsShown()).toEqual(['data']);
    fireEvent.click(screen.getByTestId('nightshiftEvidenceFilter-all'));
    fireEvent.change(screen.getByTestId('nightshiftEvidenceSearch'), {
      target: { value: 'source-3' },
    });
    expect(
      within(screen.getByTestId('nightshiftEvidence')).getAllByTestId(/^nightshiftEvidenceRow-/)
    ).toHaveLength(1);
  });

  it('says when there is nothing, with the reason when known', () => {
    wrap(<EvidenceTab items={[]} emptyReason="This was added by hand" />);
    expect(screen.getByTestId('nightshiftEvidenceEmpty')).toHaveTextContent(
      'No evidence recorded yet · This was added by hand'
    );
  });
});
