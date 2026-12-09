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
import { registerNightshiftTeamProvider } from './team_provider';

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
    { http, application } as unknown as CoreStart,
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

  it('lists ownership suggestions from the records, without the search of the data', async () => {
    const http = {
      get: jest.fn(async (path: string) =>
        path === '/internal/ownership/teams' ? { teams: [] } : { services: [] }
      ),
    };
    const { provider } = setup(undefined, http);

    await provider.listOwnershipSuggestions!({ teams: ['web'], services: ['frontend'] });

    expect(http.get).toHaveBeenCalledWith('/internal/ownership/services', {
      query: { seen_in_data: 'false' },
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
