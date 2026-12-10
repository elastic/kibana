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
import type { InvestigationRoutingView } from '../../../../../common';
import { registerTeamProvider, type TeamProvider } from '../../../../investigations/team_provider';
import { affectedWhy, WhoIsInvolved } from './responsible_blocks';

jest.mock('@kbn/kibana-react-plugin/public', () => ({
  useKibana: () => ({ services: { application: { navigateToUrl: jest.fn() } } }),
}));

const role = (overrides: Partial<InvestigationRoutingView['responsible'][number]>) => ({
  team_id: 'billing',
  name: 'Platform Billing',
  role: 'responsible' as const,
  reason: 'alerted_on' as const,
  set_by: 'rule' as const,
  set_at: '2026-12-09T10:00:00.000Z',
  service: 'frontend',
  ...overrides,
});

const view = (overrides: Partial<InvestigationRoutingView>): InvestigationRoutingView => ({
  state: 'routed',
  service: 'frontend',
  responsible: [],
  affected: [],
  suggested: [],
  ...overrides,
});

const wrap = (ui: React.ReactElement) =>
  render(
    <EuiProvider>
      <I18nProvider>{ui}</I18nProvider>
    </EuiProvider>
  );

describe("Who's involved", () => {
  it('says who is responsible and affected in plain sentences, with links that open flyouts', () => {
    const teams = {
      listTeams: async () => [],
      setServiceOwner: jest.fn(),
      applyOwnership: jest.fn(),
      openObject: jest.fn(),
    } as TeamProvider;
    registerTeamProvider(teams);
    wrap(
      <WhoIsInvolved
        routing={view({
          responsible: [role({})],
          affected: [
            role({
              team_id: 'payments',
              name: 'Payments',
              role: 'affected',
              reason: 'impact',
              service: 'checkout-api',
            }),
          ],
        })}
      />
    );

    expect(screen.getByTestId('whoResponsibleLine')).toHaveTextContent(
      'Platform Billing is responsible because the alert fired on frontend, which they own.'
    );
    expect(screen.getByTestId('whoAffectedLine')).toHaveTextContent(
      "Payments is impacted because checkout-api was impacted (from the investigation's findings)."
    );
    fireEvent.click(screen.getByTestId('whoService-frontend'));
    expect(teams.openObject).toHaveBeenCalledWith({ kind: 'service', id: 'frontend' });
  });

  it('says nobody is responsible yet when the owner is not confirmed', () => {
    wrap(<WhoIsInvolved routing={view({ state: 'no_owner' })} />);

    expect(screen.getByTestId('whoResponsibleLine')).toHaveTextContent(
      'Nobody is responsible yet: nobody has confirmed an owner of frontend.'
    );
  });
});

describe('affectedWhy', () => {
  it('says who added a team by hand, and what the findings say otherwise', () => {
    expect(affectedWhy(role({ role: 'affected', reason: 'person', set_by_user: 'Roshan' }))).toBe(
      'Added by Roshan, for information'
    );
    expect(
      affectedWhy(role({ role: 'affected', reason: 'impact', service: 'checkout-api' }), 'frontend')
    ).toBe("Owns checkout-api, impacted by frontend · from the investigation's findings");
  });
});
