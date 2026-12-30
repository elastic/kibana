/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import type { SaveErrorAttributes } from '../../common/types';

/** Elasticsearch rejects a lookup the user has no index privileges for instead of listing nothing. */
export const emptyIfForbidden = async <T>(request: Promise<T>, empty: T): Promise<T> => {
  try {
    return await request;
  } catch (error) {
    if (error instanceof errors.ResponseError && error.statusCode === 403) {
      return empty;
    }
    throw error;
  }
};

export interface SaveError {
  statusCode: 400 | 409;
  message: string;
  attributes: SaveErrorAttributes;
}

// Elasticsearch names the rule a saved rule ties with in the reason only.
const TIE_REASON = /conflicts with existing boost rule \[(.+?)\] with index_pattern \[/;

/**
 * The save errors the flyouts show on a field: a rule name already in use, which Elasticsearch
 * reports as a 400, and a priority that ties with another rule.
 */
export const toSaveError = (error: unknown): SaveError | undefined => {
  if (!(error instanceof errors.ResponseError)) {
    return undefined;
  }
  const { type, reason } = error.body?.error ?? {};
  const message = typeof reason === 'string' ? reason : error.message;
  if (type === 'resource_already_exists_exception') {
    return { statusCode: 409, message, attributes: { code: 'name_in_use' } };
  }
  const tiedRuleName = typeof reason === 'string' ? TIE_REASON.exec(reason)?.[1] : undefined;
  return tiedRuleName
    ? { statusCode: 400, message, attributes: { code: 'priority_tie', tiedRuleName } }
    : undefined;
};
