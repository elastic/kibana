/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import type { OwnershipTeam, ServiceRecord } from '@kbn/nightshift-investigations-plugin/common';
import { useOwnershipApiActions } from '../../data/ownership/use_ownership_api';
import { buildEvidenceRows } from './evidence_rows';
import { resolveObservationSource } from './observation_source';
import { sameAsRowsFor, type SameAsRow, serviceSameAsRows, teamSameAsRows } from './same_as';
import { SameAsGroup } from './same_as_group';
import { SuggestionsTab } from './suggestions_tab';
import { buildServiceRows } from './ownership_model';

const mockAddSuccess = jest.fn();
jest.mock('../../data/ownership/use_ownership_api');
jest.mock('../../data/sandbox_connectors/use_fetch_sandbox_connectors', () => ({
  useFetchSandboxConnectors: () => ({
    data: { connectors: [{ id: 'c-pd', name: 'PagerDuty', connector_type_id: '.pagerduty_mcp' }] },
  }),
}));
jest.mock('../../hooks/use_kibana', () => ({
  useKibana: () => ({
    services: {
      application: { capabilities: { nightshift: { show: true, manage: true } } },
      notifications: { toasts: { addSuccess: mockAddSuccess, addDanger: jest.fn() } },
      http: { basePath: { get: () => '' } },
    },
  }),
}));

const github: ServiceRecord = {
  id: 'checkout-api',
  name: 'checkout-api',
  status: 'suggested',
  source: 'GitHub',
  seen_in_data: { last_seen: '2026-12-09T00:00:00Z' },
  same_as_suggestions: [
    {
      id: 'checkout api (prod)',
      name: 'checkout api (prod)',
      kind: 'service',
      sources: ['pagerduty'],
      reason: 'Names match after ignoring prod and dash differences',
      score: 1,
      suggested_at: '2026-12-09T00:00:00Z',
    },
  ],
};
const pagerduty: ServiceRecord = {
  id: 'checkout api (prod)',
  name: 'checkout api (prod)',
  status: 'suggested',
  source: 'PagerDuty',
};

const mutations = () => {
  const acceptSameAs = {
    mutateAsync: jest
      .fn()
      .mockResolvedValue({ kept_name: 'checkout-api', linked_name: 'checkout api (prod)' }),
  };
  const dismissSameAs = { mutateAsync: jest.fn().mockResolvedValue({ dismissed: true }) };
  (useOwnershipApiActions as jest.Mock).mockReturnValue({ acceptSameAs, dismissSameAs });
  return { acceptSameAs, dismissSameAs };
};

const renderIn = (node: React.ReactNode) =>
  render(
    <EuiProvider>
      <I18nProvider>{node}</I18nProvider>
    </EuiProvider>
  );

beforeEach(() => {
  mockAddSuccess.mockReset();
});

describe('same as rows', () => {
  it('pairs each suggestion with the record it is on, with the sources of both sides', () => {
    const rows = serviceSameAsRows([github, pagerduty]);
    expect(rows).toEqual([
      expect.objectContaining({
        key: 'services:checkout-api:checkout api (prod)',
        kind: 'services',
        holder: { id: 'checkout-api', name: 'checkout-api', sources: ['elasticsearch', 'github'] },
        other: expect.objectContaining({ id: 'checkout api (prod)', sources: ['pagerduty'] }),
      }),
    ]);
    expect(sameAsRowsFor(rows, 'checkout api (prod)')).toHaveLength(1);
    expect(sameAsRowsFor(rows, 'billing')).toHaveLength(0);
  });

  it('names the other team by its current name', () => {
    const teams = [
      {
        slug: 'search',
        name: 'Search',
        status: 'accepted',
        aliases: [],
        history: [],
        services: [],
        same_as_suggestions: [
          {
            id: 'search-team',
            name: 'old name',
            kind: 'team',
            sources: [],
            reason: 'r',
            score: 1,
            suggested_at: '',
          },
        ],
      },
      {
        slug: 'search-team',
        name: 'Search Team',
        status: 'accepted',
        aliases: [],
        history: [],
        services: [],
      },
    ] as OwnershipTeam[];
    expect(teamSameAsRows(teams)[0].other.name).toBe('Search Team');
  });
});

describe('SameAsGroup', () => {
  it('renders a row per pair with both sides, the reason and the source logos', () => {
    mutations();
    renderIn(<SameAsGroup rows={serviceSameAsRows([github])} canManage testSubject="sa" />);
    const row = screen.getByTestId('sa-row-services:checkout-api:checkout api (prod)');
    expect(row).toHaveTextContent('checkout-api');
    expect(row).toHaveTextContent('checkout api (prod)');
    expect(row).toHaveTextContent('Names match after ignoring prod and dash differences');
    expect(
      within(row).getByTestId('sa-other-services:checkout-api:checkout api (prod)-pagerduty')
    ).toBeInTheDocument();
    expect(screen.getByTestId('sa-count')).toHaveTextContent('1');
  });

  it('accepting merges through the API and says what was merged into what', async () => {
    const { acceptSameAs } = mutations();
    renderIn(<SameAsGroup rows={serviceSameAsRows([github])} canManage testSubject="sa" />);
    fireEvent.click(
      screen.getByTestId('nightshiftSuggestionAdd-sameAs-services:checkout-api:checkout api (prod)')
    );
    await waitFor(() =>
      expect(mockAddSuccess).toHaveBeenCalledWith({
        title: 'Merged checkout api (prod) into checkout-api',
      })
    );
    expect(acceptSameAs.mutateAsync).toHaveBeenCalledWith({
      kind: 'services',
      id: 'checkout-api',
      otherId: 'checkout api (prod)',
    });
  });

  it('dismissing keeps them apart', async () => {
    const { dismissSameAs } = mutations();
    renderIn(<SameAsGroup rows={serviceSameAsRows([github])} canManage testSubject="sa" />);
    fireEvent.click(
      screen.getByTestId(
        'nightshiftSuggestionDismiss-sameAs-services:checkout-api:checkout api (prod)'
      )
    );
    await waitFor(() => expect(dismissSameAs.mutateAsync).toHaveBeenCalledTimes(1));
  });

  describe('paging', () => {
    const many = (count: number): SameAsRow[] =>
      Array.from({ length: count }, (_, i) => ({
        key: `services:a${i}:b${i}`,
        kind: 'services' as const,
        holder: { id: `a${i}`, name: `a${i}`, sources: ['github'] },
        other: { id: `b${i}`, name: `b${i}`, sources: ['pagerduty'], kind: 'service' as const },
        reason: 'r',
        // Row 0 scores lowest, so score order is the reverse of the input order.
        score: i / 100,
      }));
    const shown = () =>
      screen
        .getAllByTestId(/^sa-row-/)
        .map((row) => row.getAttribute('data-test-subj')!.replace('sa-row-services:', ''));
    const open = () => fireEvent.click(screen.getByRole('button', { name: /Same as\?/ }));

    beforeEach(() => window.sessionStorage.clear());

    it('is collapsed by default and the badge counts every pair', () => {
      mutations();
      renderIn(<SameAsGroup rows={many(12)} canManage testSubject="sa" />);
      expect(screen.getByRole('button', { name: /Same as\?/ })).toHaveAttribute(
        'aria-expanded',
        'false'
      );
      expect(screen.getByTestId('sa-count')).toHaveTextContent('12');
    });

    it('shows five rows a page, highest score first, and keeps the group open when paging', () => {
      mutations();
      renderIn(<SameAsGroup rows={many(12)} canManage testSubject="sa" />);
      open();
      expect(shown()).toEqual(['a11:b11', 'a10:b10', 'a9:b9', 'a8:b8', 'a7:b7']);
      fireEvent.click(screen.getByTestId('pagination-button-next'));
      expect(shown()).toEqual(['a6:b6', 'a5:b5', 'a4:b4', 'a3:b3', 'a2:b2']);
      fireEvent.click(screen.getByTestId('pagination-button-next'));
      expect(shown()).toEqual(['a1:b1', 'a0:b0']);
      expect(screen.getByRole('button', { name: /Same as\?/ })).toHaveAttribute(
        'aria-expanded',
        'true'
      );
      expect(screen.getByTestId('sa-count')).toHaveTextContent('12');
    });

    it('starts collapsed again after it was opened', () => {
      mutations();
      const first = renderIn(<SameAsGroup rows={many(2)} canManage testSubject="sa" />);
      open();
      first.unmount();
      renderIn(<SameAsGroup rows={many(2)} canManage testSubject="sa" />);
      expect(screen.getByRole('button', { name: /Same as\?/ })).toHaveAttribute(
        'aria-expanded',
        'false'
      );
    });

    it('accepting or dismissing a row keeps the page, and clamps when it empties', async () => {
      const { acceptSameAs } = mutations();
      const all = many(6);
      const view = renderIn(<SameAsGroup rows={all} canManage testSubject="sa" />);
      fireEvent.click(screen.getByTestId('pagination-button-next'));
      expect(shown()).toEqual(['a0:b0']);
      fireEvent.click(screen.getByTestId('nightshiftSuggestionAdd-sameAs-services:a0:b0'));
      await waitFor(() => expect(acceptSameAs.mutateAsync).toHaveBeenCalledTimes(1));
      view.rerender(
        <EuiProvider>
          <I18nProvider>
            <SameAsGroup rows={all.slice(1)} canManage testSubject="sa" />
          </I18nProvider>
        </EuiProvider>
      );
      expect(shown()).toEqual(['a5:b5', 'a4:b4', 'a3:b3', 'a2:b2', 'a1:b1']);
    });

    it('Accept these 5 merges only the rows on the page', async () => {
      const { acceptSameAs } = mutations();
      renderIn(<SameAsGroup rows={many(8)} canManage testSubject="sa" />);
      fireEvent.click(screen.getByTestId('sa-acceptPage'));
      await waitFor(() => expect(acceptSameAs.mutateAsync).toHaveBeenCalledTimes(5));
      expect(acceptSameAs.mutateAsync.mock.calls.map(([call]) => call.id)).toEqual([
        'a7',
        'a6',
        'a5',
        'a4',
        'a3',
      ]);
      await waitFor(() =>
        expect(mockAddSuccess).toHaveBeenLastCalledWith({ title: 'Merged 5 pairs' })
      );
      expect(screen.queryByText(/Accept all/)).not.toBeInTheDocument();
    });

    it('the flyout Suggestions tab pages the same way', () => {
      mutations();
      renderIn(
        <SuggestionsTab
          target={{ kind: 'service', id: 'a0' }}
          suggestions={[]}
          canManage
          sameAs={many(7)}
        />
      );
      const group = screen.getByTestId('nightshiftSameAs-service');
      expect(within(group).getByRole('button', { name: /Same as\?/ })).toHaveAttribute(
        'aria-expanded',
        'false'
      );
      expect(within(group).getAllByTestId(/^nightshiftSameAs-service-row-/)).toHaveLength(5);
      expect(within(group).getByTestId('nightshiftSameAs-service-count')).toHaveTextContent('7');
    });
  });

  it('shows no buttons without the right to manage, and nothing without rows', () => {
    mutations();
    const { container } = renderIn(<SameAsGroup rows={[]} canManage testSubject="sa" />);
    expect(container).toBeEmptyDOMElement();
    renderIn(<SameAsGroup rows={serviceSameAsRows([github])} canManage={false} testSubject="sa" />);
    expect(screen.queryByTestId('sa-acceptPage')).not.toBeInTheDocument();
  });

  it('is the first group of a Suggestions tab, even with no other suggestion', () => {
    mutations();
    renderIn(
      <SuggestionsTab
        target={{ kind: 'service', id: 'checkout-api' }}
        suggestions={[]}
        canManage
        sameAs={serviceSameAsRows([github])}
      />
    );
    expect(screen.getByTestId('nightshiftSameAs-service')).toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftSuggestionsEmpty')).not.toBeInTheDocument();
  });
});

describe('linked records in lists and evidence', () => {
  it('a service linked from another source shows both sources', () => {
    const [row] = buildServiceRows(
      [
        {
          ...pagerduty,
          aliases: ['GitHub: checkout-api'],
          linked_observations: [
            {
              field: 'same_as',
              value: 'checkout-api',
              source: 'Nightshift',
              evidence_source: 'nightshift',
              seen_at: '2026-12-09T00:00:00Z',
            },
          ],
        },
      ],
      (source) => source.toLowerCase()
    );
    expect(row.sources).toEqual(['PagerDuty', 'GitHub']);
  });

  it('the Evidence tab says Nightshift linked it and why', () => {
    const rows = buildEvidenceRows({
      record: { status: 'suggested' } as never,
      linked: [
        {
          field: 'same_as',
          value: 'checkout-api',
          source: 'Nightshift',
          evidence_source: 'nightshift',
          summary: 'Linked by Nightshift: names match',
          evidence: 'Names match after ignoring prod',
          seen_at: '2026-12-09T00:00:00Z',
        },
        {
          field: 'name',
          value: 'checkout-api',
          from: 'checkout-api',
          source: 'GitHub',
          evidence_source: 'github',
          evidence: 'https://github.com/elastic/checkout-api',
          seen_at: '2026-12-08T00:00:00Z',
        },
      ],
    });
    const linked = rows.filter(({ key }) => key.startsWith('linked:'));
    expect(linked[0]).toMatchObject({
      source: 'Nightshift',
      observed: { summary: 'Linked by Nightshift: names match', evidenceSource: 'nightshift' },
    });
    expect(linked[1].links[0].url).toBe('https://github.com/elastic/checkout-api');
    expect(
      resolveObservationSource({ source: 'Nightshift', evidence_source: 'nightshift' })
    ).toMatchObject({ id: 'nightshift', label: 'Nightshift', icon: 'sparkles' });
  });
});
