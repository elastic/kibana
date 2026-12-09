/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { useOwnershipApiActions } from '../../../data/ownership/use_ownership_api';
import { WikiOnlyTeamFlyout } from './wiki_only_team';

jest.mock('../../../data/ownership/use_ownership_api');
jest.mock('../../ownership/team_flyout', () => ({
  TeamFlyout: ({ id }: { id: string }) => <div data-test-subj="teamFlyout">{id}</div>,
}));

describe('WikiOnlyTeamFlyout', () => {
  it('records the team as suggested once, then shows the same team flyout', async () => {
    const mutateAsync = jest.fn().mockResolvedValue({});
    (useOwnershipApiActions as jest.Mock).mockReturnValue({ recordSeenTeam: { mutateAsync } });
    const { rerender } = render(
      <EuiProvider>
        <I18nProvider>
          <WikiOnlyTeamFlyout id="platform-sre" name="Platform SRE" onClose={jest.fn()} />
        </I18nProvider>
      </EuiProvider>
    );
    expect(await screen.findByTestId('teamFlyout')).toHaveTextContent('platform-sre');
    rerender(
      <EuiProvider>
        <I18nProvider>
          <WikiOnlyTeamFlyout id="platform-sre" name="Platform SRE" onClose={jest.fn()} />
        </I18nProvider>
      </EuiProvider>
    );
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    expect(mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Platform SRE', source: 'Nightshift wiki' })
    );
  });

  it('still shows the flyout when the write fails', async () => {
    const mutateAsync = jest.fn().mockRejectedValue(new Error('no'));
    (useOwnershipApiActions as jest.Mock).mockReturnValue({ recordSeenTeam: { mutateAsync } });
    render(
      <EuiProvider>
        <I18nProvider>
          <WikiOnlyTeamFlyout id="x" name="X" onClose={jest.fn()} />
        </I18nProvider>
      </EuiProvider>
    );
    expect(await screen.findByTestId('teamFlyout')).toBeInTheDocument();
  });
});
