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
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { useInvestigation } from '../../../../investigations/hooks/use_investigation';
import {
  registerTeamProvider,
  type OwnershipSuggestion,
  type TeamProvider,
} from '../../../../investigations/team_provider';
import { OwnershipSuggestionsSection } from './ownership_suggestions';

jest.mock('../../../../investigations/hooks/use_investigation');

const renderSection = () =>
  render(
    <EuiProvider>
      <I18nProvider>
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          <OwnershipSuggestionsSection conversationId="conv-1" />
        </QueryClientProvider>
      </I18nProvider>
    </EuiProvider>
  );

const suggestion = (overrides: Partial<OwnershipSuggestion> = {}): OwnershipSuggestion => ({
  key: 'field:checkout:s1',
  subject: 'checkout',
  field: 'Slack',
  current: '#checkout-alerts',
  suggested: '#checkout-oncall',
  source: 'nightshift-agent',
  evidence: 'Escalation on 8 Dec used #checkout-oncall',
  accept: jest.fn().mockResolvedValue(undefined),
  keepCurrent: jest.fn().mockResolvedValue(undefined),
  ...overrides,
});

const provide = (list: TeamProvider['listOwnershipSuggestions']) =>
  registerTeamProvider({
    listTeams: async () => [],
    setServiceOwner: async () => undefined,
    applyOwnership: async () => undefined,
    listOwnershipSuggestions: list,
  });

beforeEach(() => {
  (useInvestigation as jest.Mock).mockReturnValue({
    data: { metadata: { team: 'checkout', services: ['payments-api'] } },
  });
});

describe('OwnershipSuggestionsSection', () => {
  it("asks the provider about the investigation's team and services and shows both values and the evidence", async () => {
    const list = jest.fn().mockResolvedValue([suggestion()]);
    provide(list);
    renderSection();

    expect(await screen.findByTestId('investigationOwnershipSuggestions')).toHaveTextContent(
      '#checkout-alerts'
    );
    expect(screen.getByTestId('investigationOwnershipSuggestions')).toHaveTextContent(
      'Escalation on 8 Dec used #checkout-oncall'
    );
    expect(list).toHaveBeenCalledWith({ teams: ['checkout'], services: ['payments-api'] });
  });

  it('renders one row per suggestion with the buttons inside it', async () => {
    const first = suggestion({ key: 'a', subject: 'checkout', subjectKind: 'service' });
    const second = suggestion({ key: 'b', subject: 'payments-api', subjectKind: 'team' });
    provide(jest.fn().mockResolvedValue([first, second]));
    renderSection();

    const rowA = await screen.findByTestId('investigationOwnershipSuggestion-a');
    const rowB = screen.getByTestId('investigationOwnershipSuggestion-b');
    expect(rowA).toHaveTextContent('checkout');
    expect(rowA).toHaveTextContent('Service');
    expect(rowB).toHaveTextContent('Team');
    expect(within(rowA).getAllByRole('button')).toHaveLength(2);
    expect(within(rowB).getByTestId('investigationOwnershipAccept')).toBeInTheDocument();
    expect(within(rowA).getByTestId('investigationOwnershipChange')).toHaveTextContent(
      'Slack#checkout-alerts→#checkout-oncall'
    );
  });

  it('says "Set owner to" when there was no old value', async () => {
    provide(
      jest
        .fn()
        .mockResolvedValue([suggestion({ field: 'Owner', current: undefined, suggested: 'SRE' })])
    );
    renderSection();
    expect(await screen.findByTestId('investigationOwnershipChange')).toHaveTextContent(
      'Set owner toSRE'
    );
  });

  it('shows a short link label instead of the raw URL', async () => {
    const url = 'https://elastic.pagerduty.com/teams/PWLTMC4';
    const gh =
      'https://github.com/elastic/elasticsearch-autoscaler/blob/308fdded/.github/CODEOWNERS';
    provide(
      jest
        .fn()
        .mockResolvedValue([
          suggestion({ key: 'a', source: 'PagerDuty', evidence: `PagerDuty team: SRE ${url}` }),
          suggestion({ key: 'b', source: 'GitHub', evidence: gh }),
        ])
    );
    renderSection();

    const root = await screen.findByTestId('investigationOwnershipSuggestions');
    expect(root).not.toHaveTextContent('https://');
    const link = screen.getByRole('link', { name: /PagerDuty team: SRE/ });
    expect(link).toHaveAttribute('href', url);
    expect(link).toHaveAttribute('target', '_blank');
    const ghLink = screen.getByRole('link', {
      name: /GitHub repo elastic\/elasticsearch-autoscaler · CODEOWNERS/,
    });
    expect(ghLink).toHaveAttribute('href', gh);
  });

  it('Accept and Keep current make the two calls, then collapse the row', async () => {
    const first = suggestion();
    const second = suggestion({ key: 'move:payments-api:s2', subject: 'payments-api' });
    provide(jest.fn().mockResolvedValue([first, second]));
    renderSection();

    const rows = await screen.findAllByTestId('investigationOwnershipAccept');
    fireEvent.click(rows[0]);
    await waitFor(() => expect(first.accept).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(/Updated: checkout/)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('investigationOwnershipKeepCurrent'));
    await waitFor(() => expect(second.keepCurrent).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(/Kept current: payments-api/)).toBeInTheDocument();
    expect(first.keepCurrent).not.toHaveBeenCalled();
  });

  it('shows the first three and expands with Show more', async () => {
    provide(
      jest
        .fn()
        .mockResolvedValue(
          ['a', 'b', 'c', 'd', 'e'].map((k) => suggestion({ key: k, subject: `svc-${k}` }))
        )
    );
    renderSection();

    expect(await screen.findAllByTestId('investigationOwnershipAccept')).toHaveLength(3);
    fireEvent.click(screen.getByTestId('investigationOwnershipShowMore'));
    expect(screen.getAllByTestId('investigationOwnershipAccept')).toHaveLength(5);
    expect(screen.getByTestId('investigationOwnershipShowMore')).toHaveTextContent('Show fewer');
  });

  it('shows nothing when no suggestion is waiting', async () => {
    const list = jest.fn().mockResolvedValue([]);
    provide(list);
    renderSection();

    await waitFor(() => expect(list).toHaveBeenCalled());
    expect(screen.queryByTestId('investigationOwnershipSuggestions')).not.toBeInTheDocument();
  });
});
