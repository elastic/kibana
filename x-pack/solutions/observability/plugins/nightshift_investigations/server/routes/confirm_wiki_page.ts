/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { badRequest, notFound } from '@hapi/boom';
import { z, lazySchema } from '@kbn/zod/v4';
import { getWikiNotEnabledMessage, getWikiPageNotFoundMessage } from './error_messages';
import { MAX_KEYWORD_LENGTH } from '../../common';
import { createNightshiftInvestigationsServerRoute } from './create_server_route';
import { wikiWritePrivileges, withVersionConflict } from './write_wiki_page';

const confirmParams = lazySchema(() =>
  z.object({
    path: z.object({
      id: z.string().min(1).max(MAX_KEYWORD_LENGTH),
    }),
  })
);

const NO_USER_MESSAGE = 'A confirmation needs a signed-in user.';

export const confirmWikiPageRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'POST /internal/nightshift/wiki/pages/{id}/_confirm',
  options: {
    access: 'internal',
    summary: 'Confirm a Wiki page',
    description:
      'Records that the current user says this page is correct, once per user. It is its own signal: the page keeps its status and corroborations, and it does not count as an independent investigation.',
  },
  security: {
    authz: { requiredPrivileges: wikiWritePrivileges },
  },
  params: confirmParams,
  handler: async ({ request, params, context, getWikiPageStore, isWikiEnabled }) => {
    if (!isWikiEnabled()) throw notFound(getWikiNotEnabledMessage());

    const user = (await context.core).security.authc.getCurrentUser()?.username;
    if (!user) throw badRequest(NO_USER_MESSAGE);

    const store = getWikiPageStore(request);
    await store.pruneDuplicates();
    const existing = await store.get(params.path.id);
    const page =
      existing && (await withVersionConflict(existing.id, () => store.confirm(existing.id, user)));
    if (!page) {
      throw notFound(getWikiPageNotFoundMessage(params.path.id));
    }
    return { page };
  },
});

export const withdrawWikiConfirmationRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'DELETE /internal/nightshift/wiki/pages/{id}/_confirm',
  options: {
    access: 'internal',
    summary: 'Withdraw a confirmation of a Wiki page',
    description: "Removes the current user's confirmation of this page, if they gave one.",
  },
  security: {
    authz: { requiredPrivileges: wikiWritePrivileges },
  },
  params: confirmParams,
  handler: async ({ request, params, context, getWikiPageStore, isWikiEnabled }) => {
    if (!isWikiEnabled()) throw notFound(getWikiNotEnabledMessage());

    const user = (await context.core).security.authc.getCurrentUser()?.username;
    if (!user) throw badRequest(NO_USER_MESSAGE);

    const store = getWikiPageStore(request);
    await store.pruneDuplicates();
    const existing = await store.get(params.path.id);
    const page =
      existing &&
      (await withVersionConflict(existing.id, () => store.withdrawConfirmation(existing.id, user)));
    if (!page) {
      throw notFound(getWikiPageNotFoundMessage(params.path.id));
    }
    return { page };
  },
});
