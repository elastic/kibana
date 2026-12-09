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

const setup = (flyoutDeps?: () => Promise<never>) => {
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
    { http: {}, application } as unknown as CoreStart,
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
