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
import { buildEvidenceRows, EvidenceSection } from './evidence_section';

jest.mock('../../../hooks/use_kibana', () => ({
  useKibana: () => ({ services: {} }),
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

describe('EvidenceSection', () => {
  it('renders nothing when the entry has neither sources nor evidence', () => {
    wrap(<EvidenceSection sources={[]} evidence={[]} />);
    expect(screen.queryByTestId('nightshiftKnowledgeEvidence')).not.toBeInTheDocument();
  });

  it('is collapsed with a count, and opens to links that go to the source in a new tab', () => {
    wrap(
      <EvidenceSection
        sources={['rootly', 'elastic-pagerduty', 'slack']}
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
    const section = screen.getByTestId('nightshiftKnowledgeEvidence');
    expect(section).toHaveTextContent('Evidence');
    expect(section).toHaveTextContent('3');
    expect(screen.getByRole('button', { name: /evidence/i })).toHaveAttribute(
      'aria-expanded',
      'false'
    );

    fireEvent.click(screen.getByRole('button', { name: /evidence/i }));
    const rootly = screen.getByTestId('nightshiftKnowledgeEvidenceItem-rootly');
    expect(rootly).toHaveTextContent('Rootly team: Checkout');
    const link = within(rootly).getByTestId('nightshiftKnowledgeEvidenceLink');
    expect(link).toHaveAttribute('href', 'https://rootly.com/account/teams');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
    expect(link).toHaveTextContent('View in rootly');

    const pagerduty = screen.getByTestId('nightshiftKnowledgeEvidenceItem-elastic-pagerduty');
    expect(within(pagerduty).getByTestId('nightshiftKnowledgeEvidenceLink')).toHaveAttribute(
      'href',
      'https://elastic.pagerduty.com/service-directory/PNWS05J'
    );
  });

  it('says so for a source with no recorded link, and for evidence without one', () => {
    wrap(
      <EvidenceSection
        sources={['slack']}
        evidence={[{ source: 'rootly', label: 'Rootly service: checkout' }]}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /evidence/i }));
    expect(screen.getAllByTestId('nightshiftKnowledgeEvidenceNoLink')).toHaveLength(2);
    expect(screen.queryByTestId('nightshiftKnowledgeEvidenceLink')).not.toBeInTheDocument();
  });
});
