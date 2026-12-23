/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import { ProposalDecidedEventAvatar } from './proposal_decided_event_avatar';

jest.mock('@kbn/kibana-react-plugin/public', () => ({ useKibana: jest.fn() }));

const bulkGet = jest.fn();

const renderAvatar = (props: React.ComponentProps<typeof ProposalDecidedEventAvatar>) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ProposalDecidedEventAvatar {...props} />
    </QueryClientProvider>
  );

describe('ProposalDecidedEventAvatar', () => {
  beforeEach(() => {
    bulkGet.mockReset();
    (useKibana as jest.Mock).mockReturnValue({ services: { userProfile: { bulkGet } } });
  });

  it("shows the author's profile avatar", async () => {
    bulkGet.mockResolvedValue([
      { uid: 'u_nick', user: { username: 'nick', full_name: 'Nick C' }, data: {} },
    ]);

    renderAvatar({ uid: 'u_nick', name: 'Nick C' });

    // The initials stand in until the profile arrives, then the profile's avatar replaces them.
    await waitFor(() =>
      expect(screen.queryByTestId('proposalDecidedEventInitials')).not.toBeInTheDocument()
    );
    expect(bulkGet).toHaveBeenCalledWith({ uids: new Set(['u_nick']), dataPath: 'avatar' });
  });

  it('shows initials for an author without a profile, without looking one up', () => {
    renderAvatar({ name: 'Nick C' });

    expect(screen.getByTestId('proposalDecidedEventInitials')).toBeInTheDocument();
    expect(bulkGet).not.toHaveBeenCalled();
  });
});
