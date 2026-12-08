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
      listTeams: async () => [
        { slug: 'opex-team', name: 'Opex Team' },
        { slug: 'maybe-team', name: 'Maybe Team', status: 'suggested' },
      ],
      setServiceOwner: async () => undefined,
      applyOwnership: async () => undefined,
    });
  });

  it('shows the team by its name', async () => {
    renderChip({ team: 'opex-team', team_status: 'confirmed' });

    expect(await screen.findByText('Opex Team')).toBeInTheDocument();
  });

  // A suggested team says so in the tooltip, next to its dashed border.
  const hoverChip = async () => {
    fireEvent.mouseOver(await screen.findByTestId('investigationCardTeam'));
  };

  it('marks a team suggested when the investigation says so, not when it is accepted', async () => {
    const { unmount } = renderChip({ team: 'opex-team', team_status: 'confirmed' });
    await screen.findByText('Opex Team');
    await hoverChip();
    expect(screen.queryByText('Suggested')).not.toBeInTheDocument();
    unmount();

    renderChip({ team: 'opex-team', team_status: 'suggested' });
    await hoverChip();
    expect(await screen.findByText('Suggested')).toBeInTheDocument();
  });

  it('marks a team suggested when its own record is not accepted yet', async () => {
    renderChip({ team: 'maybe-team', team_status: 'confirmed' });
    await screen.findByText('Maybe Team');
    await hoverChip();

    expect(await screen.findByText('Suggested')).toBeInTheDocument();
  });

  it('shows the first suggested team, marked suggested, when there is no team', async () => {
    renderChip({ team_suggestions: ['opex-team'] });
    await screen.findByText('Opex Team');
    await hoverChip();

    expect(await screen.findByText('Suggested')).toBeInTheDocument();
  });

  it('shows nothing without a team', () => {
    const { container } = renderChip({});

    expect(container).toBeEmptyDOMElement();
  });
});
