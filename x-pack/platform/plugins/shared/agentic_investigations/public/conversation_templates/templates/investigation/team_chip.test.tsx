/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { refreshTeams, registerTeamProvider } from '../../../investigations/team_provider';
import { TeamChip } from './team_chip';

const renderChip = (metadata: React.ComponentProps<typeof TeamChip>['metadata']) =>
  render(
    <EuiProvider>
      <I18nProvider>
        <TeamChip metadata={metadata} />
      </I18nProvider>
    </EuiProvider>
  );

describe('TeamChip', () => {
  beforeEach(() => {
    refreshTeams();
    registerTeamProvider({
      listTeams: async () => [{ slug: 'opex-team', name: 'Opex Team' }],
      setServiceOwner: async () => undefined,
      applyOwnership: async () => undefined,
    });
  });

  it('shows the team by its name, plain', async () => {
    renderChip({ team: 'opex-team' });

    const chip = await screen.findByTestId('investigationCardTeam');
    expect(chip).toHaveTextContent('Opex Team');
    expect(chip).not.toHaveStyle({ borderStyle: 'dashed' });
    fireEvent.mouseOver(chip);
    expect(screen.queryByText('Suggested')).not.toBeInTheDocument();
  });

  it('shows nothing without a team, even when suggestions are stored', () => {
    const { container } = renderChip({});

    expect(container).toBeEmptyDOMElement();
  });
});
