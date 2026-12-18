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
import { AutomationFlyoutHost } from './automation_flyout_host';

jest.mock('../../../data/automations/use_automations');
jest.mock('../hooks/use_automation_usage', () => ({
  useAutomationUsage: () => ({ runRange: {}, usedToday: new Map() }),
}));
jest.mock('../detail_flyout/automation_detail_flyout', () => ({
  HOSTED_FLYOUT_TITLE: 'Automation',
  AutomationDetailFlyout: ({ automation }: { automation: { name: string } }) => (
    <div data-test-subj="automationDetailFlyout">{automation.name}</div>
  ),
}));
jest.mock('@kbn/flyout-template', () => {
  const FlyoutTemplate = ({ children, ...props }: { children: React.ReactNode }) => (
    <div data-test-subj={(props as Record<string, string>)['data-test-subj']}>{children}</div>
  );
  FlyoutTemplate.Body = ({ children }: { children: React.ReactNode }) => <div>{children}</div>;
  return { FlyoutTemplate };
});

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
});
