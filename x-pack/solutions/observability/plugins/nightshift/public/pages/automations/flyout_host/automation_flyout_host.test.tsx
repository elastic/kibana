/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { CONVERSATION_DETAILS_FLYOUT_HISTORY_KEY } from '@kbn/agent-builder-browser';
import type { CoreStart } from '@kbn/core/public';
import { useFetchAutomations } from '../../../data/automations/use_automations';
import type { NightshiftStartDependencies } from '../../../types';
import { AutomationFlyoutHost } from './automation_flyout_host';

jest.mock('../../../data/automations/use_automations');
jest.mock('../hooks/use_automation_permissions', () => ({
  useAutomationPermissions: () => ({ canManage: true }),
}));
const mockEmbeddedFlyout = jest.fn();
jest.mock('../detail_flyout/embedded_automation_flyout', () => ({
  EmbeddedAutomationFlyout: (props: { automation: { name: string } }) => {
    mockEmbeddedFlyout(props);
    return <div data-test-subj="embeddedAutomationFlyout">{props.automation.name}</div>;
  },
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

const renderHost = (automationId?: string, onClose = jest.fn()) => {
  const ui = () => (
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
  const { rerender } = render(ui());
  return { rerenderHost: () => rerender(ui()) };
};

describe('AutomationFlyoutHost', () => {
  beforeEach(() => jest.clearAllMocks());

  it('stacks the automation in the conversation flyout history', async () => {
    useFetch.mockReturnValue(
      fetched({ data: { automations: [{ id: 'a-1', name: 'Payments' }] }, isError: false })
    );
    renderHost('a-1');

    expect(await screen.findByTestId('embeddedAutomationFlyout')).toHaveTextContent('Payments');
    expect(mockEmbeddedFlyout.mock.calls[0][0].historyKey).toBe(
      CONVERSATION_DETAILS_FLYOUT_HISTORY_KEY
    );
  });

  it('says so when the automation is not in the list', async () => {
    useFetch.mockReturnValue(
      fetched({ data: { automations: [{ id: 'a-1', name: 'Payments' }] }, isError: false })
    );
    renderHost('gone');

    expect(await screen.findByTestId('nightshiftAutomationFlyoutError')).toBeInTheDocument();
    expect(screen.queryByTestId('embeddedAutomationFlyout')).not.toBeInTheDocument();
  });

  it('closes instead of showing the error when the shown automation is deleted', async () => {
    useFetch.mockReturnValue(
      fetched({ data: { automations: [{ id: 'a-1', name: 'Payments' }] }, isError: false })
    );
    const onClose = jest.fn();
    const { rerenderHost } = renderHost('a-1', onClose);
    await screen.findByTestId('embeddedAutomationFlyout');

    useFetch.mockReturnValue(fetched({ data: { automations: [] }, isError: false }));
    rerenderHost();

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(screen.queryByTestId('nightshiftAutomationFlyoutError')).not.toBeInTheDocument();
  });
});
