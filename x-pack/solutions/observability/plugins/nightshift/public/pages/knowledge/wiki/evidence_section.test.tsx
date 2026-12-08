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
import { buildEvidenceRows, EntryEvidence, entryEvidenceCount } from './evidence_section';

jest.mock('../../../hooks/use_kibana', () => ({
  useKibana: () => ({
    services: {
      application: {
        getUrlForApp: (app: string, { path }: { path: string }) => `/app/${app}${path}`,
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
    <EuiProvider>
      <I18nProvider>{ui}</I18nProvider>
    </EuiProvider>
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

describe('EntryEvidence (the Evidence tab)', () => {
  it('has a status line even with no sources, and counts it', () => {
    wrap(<EntryEvidence sources={[]} evidence={[]} />);
    expect(screen.getByTestId('nightshiftEvidenceRow-status')).toHaveTextContent(
      'Written by Nightshift · not confirmed yet'
    );
    expect(entryEvidenceCount([], [], [])).toBe(1);
    expect(entryEvidenceCount(['slack'], [], ['conv-1'])).toBe(3);
  });

  it('says who confirmed it', () => {
    wrap(<EntryEvidence confirmation={{ user: 'ana', at: '2026-12-07T00:00:00.000Z' }} />);
    expect(screen.getByTestId('nightshiftEvidenceRow-status')).toHaveTextContent(
      'Confirmed by ana'
    );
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
    const section = screen.getByTestId('nightshiftKnowledgeEvidenceSection-sources');
    expect(section).toHaveTextContent('Where we found it (3)');
    const rows = within(section)
      .getAllByTestId(/^nightshiftEvidenceRow-/)
      .map((row) => row.getAttribute('data-test-subj'));
    expect(rows[rows.length - 1]).toBe('nightshiftEvidenceRow-slack-none');
    const rootly = screen.getByTestId('nightshiftEvidenceRow-rootly-0');
    expect(rootly).toHaveTextContent('Rootly team: Checkout');
    const link = within(rootly).getByTestId('nightshiftEvidenceLink');
    expect(link).toHaveAttribute('href', 'https://rootly.com/account/teams');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
    expect(link).toHaveTextContent('View in rootly');
  });

  it('lists rows without a link plainly, with one line at the end that says how many', () => {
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
    expect(screen.getByTestId('nightshiftKnowledgeEvidenceNoLinks')).toHaveTextContent(
      'No links were recorded for 2 of these sources'
    );
    expect(screen.queryByTestId('nightshiftEvidenceLink')).not.toBeInTheDocument();
  });

  it('puts rows with a link first, one row per source', () => {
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
    expect(screen.getByTestId('nightshiftKnowledgeEvidenceNoLinks')).toHaveTextContent(
      'No link was recorded for 1 of these sources'
    );
  });

  it('lists the investigations it came from', () => {
    wrap(<EntryEvidence investigations={['conv-12345678']} investigationTitle="Checkout down" />);
    expect(
      screen.getByTestId('nightshiftEvidenceRow-investigation:conv-12345678')
    ).toHaveTextContent('Checkout down');
  });
});
