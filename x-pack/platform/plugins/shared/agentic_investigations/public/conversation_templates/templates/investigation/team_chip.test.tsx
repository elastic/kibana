/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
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

  it('shows the team by its name', async () => {
    renderChip({ team: 'opex-team', team_status: 'confirmed' });

    expect(await screen.findByText('Opex Team')).toBeInTheDocument();
  });

  it('shows nothing without a team', () => {
    const { container } = renderChip({});

    expect(container).toBeEmptyDOMElement();
  });
});
