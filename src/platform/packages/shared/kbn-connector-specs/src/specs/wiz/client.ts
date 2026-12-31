/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AxiosError } from 'axios';
import type { ActionContext } from '../../connector_spec';
import { ADD_COMMENT, UPDATE_ISSUE } from './queries';

export interface GraphQlBody<T> {
  data?: T | null;
  errors?: Array<{ message: string }>;
}

/**
 * Sends one GraphQL document to the configured API endpoint and returns the reply body.
 * Wiz refuses an invalid document with HTTP 400 and errors[]. Their messages are added to the
 * error in place, because the executor reads the HTTP status from it.
 */
export const postGraphQl = async <T>(
  ctx: ActionContext,
  query: string,
  variables?: Record<string, unknown>
): Promise<GraphQlBody<T>> => {
  try {
    const { data } = await ctx.client.post<GraphQlBody<T>>(ctx.config?.apiUrl as string, {
      query,
      variables,
    });
    return data;
  } catch (error) {
    const errors = (error as AxiosError<GraphQlBody<T>>).response?.data?.errors;
    if (errors?.length) {
      error.message = `${error.message}: ${errors.map(({ message }) => message).join('; ')}`;
    }
    throw error;
  }
};

/** Wiz reports permission and input value failures as HTTP 200 with errors[]. */
export const toError = (action: string, errors: Array<{ message: string }>): Error =>
  new Error(`${action}: ${errors.map(({ message }) => message).join('; ')}`);

/** Runs a document and returns its data. Any errors[] entry fails the action. */
export const wizRequest = async <T>(
  ctx: ActionContext,
  action: string,
  query: string,
  variables?: Record<string, unknown>
): Promise<T> => {
  const { data, errors } = await postGraphQl<T>(ctx, query, variables);
  if (errors?.length) {
    throw toError(action, errors);
  }
  return data as T;
};

/** Changes the given fields of one issue. A threat is an issue too, so threats use the same mutation. */
export const updateIssue = async (
  ctx: ActionContext,
  action: string,
  id: string,
  patch: Record<string, string | undefined>
): Promise<unknown> => {
  const data = await wizRequest<{ updateIssue: unknown }>(ctx, action, UPDATE_ISSUE, {
    input: { id, patch },
  });
  return data.updateIssue;
};

/** Adds a comment to one issue or threat. */
export const addComment = async (
  ctx: ActionContext,
  action: string,
  subjectId: string,
  body: string
): Promise<unknown> => {
  const data = await wizRequest<{ createCommentThreadComment: unknown }>(ctx, action, ADD_COMMENT, {
    input: { subjectType: 'ISSUE', subjectId, body },
  });
  return data.createCommentThreadComment;
};
