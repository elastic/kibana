/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart } from '@kbn/core/public';
import type {
  AgenticInvestigationsPublicPluginSetup,
  TeamProvider,
} from '@kbn/agentic-investigations-plugin/public';
import { I18nProvider } from '@kbn/i18n-react';
import { createElement } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { registerNightshiftTeamProvider } from './team_provider';

const mockOpenOwnershipObject = jest.fn();
jest.mock('./pages/ownership/ownership_flyout_host', () => ({
  openOwnershipObject: (...args: unknown[]) => mockOpenOwnershipObject(...args),
}));
const mockCopyToClipboard = jest.fn();
jest.mock('@elastic/eui', () => ({
  ...jest.requireActual('@elastic/eui'),
  copyToClipboard: (text: string) => mockCopyToClipboard(text),
}));
jest.mock('@kbn/react-kibana-mount', () => ({ toMountPoint: (node: unknown) => node }));

const addSuccess = jest.fn();

const setup = (flyoutDeps?: () => Promise<never>, http: Record<string, unknown> = {}) => {
  let provider: TeamProvider | undefined;
  const agenticInvestigations = {
    registerTeamProvider: (next: TeamProvider) => {
      provider = next;
    },
  } as unknown as AgenticInvestigationsPublicPluginSetup;
  const application = {
    getUrlForApp: jest.fn((_id: string, { path }: { path: string }) => `/app/nightshift${path}`),
    navigateToUrl: jest.fn(),
  };
  registerNightshiftTeamProvider(
    agenticInvestigations,
    { http, application, notifications: { toasts: { addSuccess } } } as unknown as CoreStart,
    flyoutDeps
  );
  return { provider: provider!, application };
};

describe('registerNightshiftTeamProvider openObject', () => {
  it('is offered only when the flyout dependencies are supplied', () => {
    expect(setup().provider.openObject).toBeUndefined();
    expect(setup(async () => ({}) as never).provider.openObject).toBeDefined();
  });

  it('falls back to the object page when the flyout cannot load', async () => {
    const { provider, application } = setup(() => Promise.reject(new Error('boom')));

    provider.openObject!({ kind: 'service', id: 'shipping' });

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(application.navigateToUrl).toHaveBeenCalledWith(
      expect.stringContaining('service=shipping')
    );
  });
});

describe('registerNightshiftTeamProvider routing', () => {
  it('reads and answers routing through the investigation routes', async () => {
    const http = { get: jest.fn().mockResolvedValue({ state: 'routed' }), post: jest.fn() };
    const { provider } = setup(undefined, http);

    await provider.getRouting!('c 1');
    expect(http.get).toHaveBeenCalledWith('/internal/nightshift/investigations/c%201/routing');

    await provider.setResponsible!('c1', {
      team: 'billing',
      service: 'frontend',
      confirmLink: true,
    });
    expect(http.post).toHaveBeenCalledWith('/internal/nightshift/investigations/c1/_responsible', {
      body: JSON.stringify({ team: 'billing', service: 'frontend', confirm_link: true }),
    });

    await provider.decideHandover!('c1', false);
    expect(http.post).toHaveBeenCalledWith('/internal/nightshift/investigations/c1/_handover', {
      body: JSON.stringify({ accept: false }),
    });

    await provider.setAffected!('c1', { add: ['pay'], remove: [] });
    expect(http.post).toHaveBeenCalledWith('/internal/nightshift/investigations/c1/_affected', {
      body: JSON.stringify({ add: ['pay'] }),
    });

    await provider.addService!('frontend');
    expect(http.post).toHaveBeenCalledWith('/internal/ownership/services', {
      body: JSON.stringify({ name: 'frontend' }),
    });
  });

  it("lists services with their state and sets an investigation's services", async () => {
    const http = {
      get: jest.fn().mockResolvedValue({
        services: [
          { id: 'a', name: 'checkout', status: 'accepted' },
          { id: 'b', name: 'cart', status: 'suggested', seen_in_data: { last_seen: 'x' } },
          { id: 'c', name: 'search', status: 'suggested' },
          { id: 'd', name: 'old', status: 'dismissed' },
        ],
      }),
      post: jest.fn(),
    };
    const { provider } = setup(undefined, http);

    await expect(provider.listServices!()).resolves.toEqual([
      { name: 'checkout', state: 'confirmed' },
      { name: 'cart', state: 'known' },
      { name: 'search', state: 'suggested' },
    ]);

    await provider.setServices!('c1', { causal: ['checkout'], impacted: ['cart'] });
    expect(http.post).toHaveBeenCalledWith('/internal/nightshift/investigations/c1/_services', {
      body: JSON.stringify({ causal: ['checkout'], impacted: ['cart'] }),
    });

    await provider.addService!('new-one', { suggested: true });
    expect(http.post).toHaveBeenCalledWith('/internal/ownership/services', {
      body: JSON.stringify({ name: 'new-one', status: 'suggested' }),
    });
  });

  it('asks the agent with a drafted message, not sent', async () => {
    const openChat = jest.fn();
    const { provider } = setup(
      async () => ({ pluginsStart: { agentBuilder: { openChat } } }) as never
    );

    provider.askAgent!('Help me find the owner of frontend');
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(openChat).toHaveBeenCalledWith(
      expect.objectContaining({
        newConversation: true,
        autoSendInitialMessage: false,
        initialMessage: 'Help me find the owner of frontend',
      })
    );
  });
});

describe('registerNightshiftTeamProvider confirm', () => {
  beforeEach(() => addSuccess.mockClear());

  it('accepts a suggested team and says so with a short toast', async () => {
    const http = { post: jest.fn().mockResolvedValue({}) };
    const { provider } = setup(undefined, http);

    await provider.confirmTeam!('control plane', 'Control Plane');

    expect(http.post).toHaveBeenCalledWith('/internal/ownership/teams/control%20plane/_accept', {
      body: '{}',
    });
    expect(addSuccess).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Confirmed Control Plane' })
    );
  });

  it('opens the flyout in place from the toast link, without navigating', async () => {
    const http = { post: jest.fn().mockResolvedValue({}) };
    const { provider, application } = setup(async () => ({}) as never, http);

    await provider.confirmTeam!('checkout', 'Checkout');
    render(createElement(I18nProvider, null, addSuccess.mock.calls[0][0].text));
    fireEvent.click(screen.getByTestId('nightshiftConfirmedToastLink'));

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mockOpenOwnershipObject).toHaveBeenCalledWith(
      { kind: 'team', id: 'checkout' },
      expect.anything()
    );
    expect(application.navigateToUrl).not.toHaveBeenCalled();
  });

  it('accepts a suggested service', async () => {
    const http = { post: jest.fn().mockResolvedValue({}) };
    const { provider } = setup(undefined, http);

    await provider.confirmService!('payments-api');

    expect(http.post).toHaveBeenCalledWith('/internal/ownership/services/payments-api/_accept', {
      body: '{}',
    });
    expect(addSuccess).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Confirmed payments-api' })
    );
  });

  it('does not toast when the call fails', async () => {
    const http = { post: jest.fn().mockRejectedValue(new Error('no')) };
    const { provider } = setup(undefined, http);

    await expect(provider.confirmTeam!('a')).rejects.toThrow('no');
    expect(addSuccess).not.toHaveBeenCalled();
  });

  it('copies instructions for a local harness, naming this Kibana, and says so', () => {
    const { provider } = setup(undefined, { basePath: { get: () => '/s/ops' } });

    provider.copyInstructions!('Help me find the owner of frontend');

    expect(mockCopyToClipboard).toHaveBeenCalledWith(
      expect.stringContaining(`${window.location.origin}/s/ops`)
    );
    expect(mockCopyToClipboard).toHaveBeenCalledWith(
      expect.stringContaining('Help me find the owner of frontend')
    );
    expect(addSuccess).toHaveBeenCalledWith('Instructions copied');
  });
});
