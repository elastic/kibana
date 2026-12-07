/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { badRequest, notFound } from '@hapi/boom';
import type { WikiPage } from '../../common/wiki';
import { confirmWikiPageRoute, withdrawWikiConfirmationRoute } from './confirm_wiki_page';

const { handler: confirm } =
  confirmWikiPageRoute['POST /internal/nightshift/wiki/pages/{id}/_confirm'];
const { handler: withdraw } =
  withdrawWikiConfirmationRoute['DELETE /internal/nightshift/wiki/pages/{id}/_confirm'];

const page: WikiPage = {
  id: 'wiki_service_checkout',
  slug: 'checkout',
  title: 'Checkout',
  entity_type: 'service',
  status: 'tentative',
  corroborations: 0,
  updated_at: '2026-09-26T12:00:00.000Z',
  content: '## Overview',
};

const confirmed: WikiPage = {
  ...page,
  confirmed_by: [{ user: 'elastic', at: '2026-09-26T13:00:00.000Z' }],
};

const setup = (
  options: { existing?: WikiPage | null; enabled?: boolean; username?: string | null } = {}
) => {
  // `null` means "none"; an omitted option falls back to a page and a signed-in user.
  const existing = options.existing === undefined ? page : (options.existing ?? undefined);
  const username = options.username === undefined ? 'elastic' : options.username;
  const enabled = options.enabled ?? true;
  const store = {
    pruneDuplicates: jest.fn().mockResolvedValue(0),
    get: jest.fn().mockResolvedValue(existing),
    confirm: jest.fn().mockResolvedValue(confirmed),
    withdrawConfirmation: jest.fn().mockResolvedValue(page),
  };
  const context = {
    request: { spaceId: 'default' },
    params: { path: { id: 'wiki_service_checkout' } },
    context: {
      core: Promise.resolve({
        security: { authc: { getCurrentUser: () => (username ? { username } : null) } },
      }),
    },
    isWikiEnabled: () => enabled,
    getWikiPageStore: () => store,
  } as never;
  return { store, context };
};

describe('confirmWikiPageRoute', () => {
  it('throws when Wiki is disabled', async () => {
    const { context } = setup({ enabled: false });
    await expect(confirm(context)).rejects.toEqual(notFound('Wiki is not enabled'));
  });

  it('records the signed-in user and returns the page', async () => {
    const { store, context } = setup();

    await expect(confirm(context)).resolves.toEqual({ page: confirmed });

    expect(store.confirm).toHaveBeenCalledWith('wiki_service_checkout', 'elastic');
    // A confirmation is never written as a corroboration or a status change.
    expect(Object.keys(store).filter((name) => name.startsWith('corroborate'))).toEqual([]);
  });

  it('refuses a request without a signed-in user', async () => {
    const { store, context } = setup({ username: null });

    await expect(confirm(context)).rejects.toEqual(
      badRequest('A confirmation needs a signed-in user.')
    );
    expect(store.confirm).not.toHaveBeenCalled();
  });

  it('is not found when the page does not exist', async () => {
    const { context } = setup({ existing: null });

    await expect(confirm(context)).rejects.toMatchObject({ output: { statusCode: 404 } });
  });
});

describe('withdrawWikiConfirmationRoute', () => {
  it("removes the signed-in user's confirmation", async () => {
    const { store, context } = setup({ existing: confirmed });

    await expect(withdraw(context)).resolves.toEqual({ page });

    expect(store.withdrawConfirmation).toHaveBeenCalledWith('wiki_service_checkout', 'elastic');
  });

  it('is not found when the page does not exist', async () => {
    const { context } = setup({ existing: null });

    await expect(withdraw(context)).rejects.toMatchObject({ output: { statusCode: 404 } });
  });
});
