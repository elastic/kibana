/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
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
      'checkout: Slack #checkout-alerts → #checkout-oncall'
    );
    expect(screen.getByTestId('investigationOwnershipSuggestions')).toHaveTextContent(
      'nightshift-agent · Escalation on 8 Dec used #checkout-oncall'
    );
    expect(list).toHaveBeenCalledWith({ teams: ['checkout'], services: ['payments-api'] });
  });

  it('Accept and Keep current make the two calls', async () => {
    const first = suggestion();
    const second = suggestion({ key: 'move:payments-api:s2', subject: 'payments-api' });
    provide(jest.fn().mockResolvedValue([first, second]));
    renderSection();

    const rows = await screen.findAllByTestId('investigationOwnershipAccept');
    fireEvent.click(rows[0]);
    await waitFor(() => expect(first.accept).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getAllByTestId('investigationOwnershipKeepCurrent')[1]);
    await waitFor(() => expect(second.keepCurrent).toHaveBeenCalledTimes(1));
    expect(first.keepCurrent).not.toHaveBeenCalled();
  });

  it('shows nothing when no suggestion is waiting', async () => {
    const list = jest.fn().mockResolvedValue([]);
    provide(list);
    renderSection();

    await waitFor(() => expect(list).toHaveBeenCalled());
    expect(screen.queryByTestId('investigationOwnershipSuggestions')).not.toBeInTheDocument();
  });
});
