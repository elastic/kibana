/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import type { CoreStart } from '@kbn/core/public';
import { useFetchAutomations } from '../../../data/automations/use_automations';
import type { NightshiftStartDependencies } from '../../../types';
import { useAutomationUsage } from '../hooks/use_automation_usage';
import { AutomationFlyoutHost } from './automation_flyout_host';

jest.mock('../../../data/automations/use_automations');
jest.mock('../hooks/use_automation_usage', () => ({
  useAutomationUsage: jest.fn(() => ({ runRange: {}, usedToday: new Map() })),
}));
jest.mock('../detail_flyout/automation_detail_flyout', () => ({
  HOSTED_FLYOUT_TITLE: 'Automation',
  AutomationDetailFlyout: ({ automation }: { automation: { name: string } }) => (
    <div data-test-subj="automationDetailFlyout">{automation.name}</div>
  ),
}));

const useFetch = useFetchAutomations as jest.MockedFunction<typeof useFetchAutomations>;
const fetched = (value: object) => value as ReturnType<typeof useFetchAutomations>;

const renderHost = (automationId?: string, onClose = jest.fn()) =>
  render(
    <I18nProvider>
      <AutomationFlyoutHost
        automationId={automationId}
        onClose={onClose}
        coreStart={{} as CoreStart}
        pluginsStart={{} as NightshiftStartDependencies}
        ensureEbtEvents={() => Promise.resolve()}
      />
    </I18nProvider>
  );

describe('AutomationFlyoutHost', () => {
  beforeEach(() => jest.clearAllMocks());

  it('says so when the automation is not in the list', async () => {
    useFetch.mockReturnValue(
      fetched({ data: { automations: [{ id: 'a-1', name: 'Payments' }] }, isError: false })
    );
    renderHost('gone');

    expect(await screen.findByTestId('nightshiftAutomationFlyoutError')).toBeInTheDocument();
    expect(screen.queryByTestId('automationDetailFlyout')).not.toBeInTheDocument();
  });

  it('shows the loading flyout while the list has not loaded', async () => {
    useFetch.mockReturnValue(fetched({ data: undefined, isError: false }));
    renderHost('a-1');

    expect(await screen.findByTestId('nightshiftAutomationFlyoutLoading')).toBeInTheDocument();
    expect(screen.queryByTestId('nightshiftAutomationFlyoutError')).not.toBeInTheDocument();
  });

  it('shows the automation and requests usage for that automation only', async () => {
    const payments = { id: 'a-1', name: 'Payments' };
    useFetch.mockReturnValue(
      fetched({ data: { automations: [payments, { id: 'a-2', name: 'Orders' }] }, isError: false })
    );
    renderHost('a-1');

    expect(await screen.findByTestId('automationDetailFlyout')).toHaveTextContent('Payments');
    expect(useAutomationUsage).toHaveBeenLastCalledWith(
      [payments],
      expect.anything(),
      expect.any(Number)
    );
  });
});
