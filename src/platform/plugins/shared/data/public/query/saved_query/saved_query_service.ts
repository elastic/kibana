/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { HttpStart } from '@kbn/core/public';
import { buildPath } from '@kbn/core-http-browser';
import { i18n } from '@kbn/i18n';
import type { SavedQuery } from './types';
import type { SavedQueryAttributes } from '../../../common';
import { SAVED_QUERY_BASE_URL } from '../../../common/constants';

const version = '1';

const savedQueryPath = (id: string): string => {
  if (!id || id === '.' || id === '..') {
    throw new Error(
      i18n.translate('data.savedQuery.invalidIdErrorMessage', {
        defaultMessage: 'Invalid saved query ID.',
      })
    );
  }

  return buildPath(`${SAVED_QUERY_BASE_URL}/{id}`, { id });
};

export const createSavedQueryService = (http: HttpStart) => {
  const isDuplicateTitle = async (title: string, id?: string) => {
    const response = await http.post<{ isDuplicate: boolean }>(
      `${SAVED_QUERY_BASE_URL}/_is_duplicate_title`,
      {
        body: JSON.stringify({ title, id }),
        version,
      }
    );
    return response.isDuplicate;
  };

  const createQuery = async (attributes: SavedQueryAttributes, { overwrite = false } = {}) => {
    const savedQuery = await http.post<SavedQuery>(`${SAVED_QUERY_BASE_URL}/_create`, {
      body: JSON.stringify(attributes),
      version,
    });
    return savedQuery;
  };

  const updateQuery = async (id: string, attributes: SavedQueryAttributes) => {
    const savedQuery = await http.put<SavedQuery>(savedQueryPath(id), {
      body: JSON.stringify(attributes),
      version,
    });
    return savedQuery;
  };

  // findSavedQueries will do a 'match_all' if no search string is passed in
  const findSavedQueries = async (
    search: string = '',
    perPage: number = 50,
    page: number = 1
  ): Promise<{ total: number; queries: SavedQuery[] }> => {
    const { total, savedQueries: queries } = await http.post<{
      savedQueries: SavedQuery[];
      total: number;
    }>(`${SAVED_QUERY_BASE_URL}/_find`, {
      body: JSON.stringify({ page, perPage, search }),
      version,
    });

    return { total, queries };
  };

  const getSavedQuery = async (id: string): Promise<SavedQuery> => {
    return http.get<SavedQuery>(savedQueryPath(id), { version });
  };

  const deleteSavedQuery = async (id: string) => {
    return http.delete<{}>(savedQueryPath(id), { version });
  };

  const getSavedQueryCount = async (): Promise<number> => {
    return http.get<number>(`${SAVED_QUERY_BASE_URL}/_count`, { version });
  };

  return {
    isDuplicateTitle,
    createQuery,
    updateQuery,
    findSavedQueries,
    getSavedQuery,
    deleteSavedQuery,
    getSavedQueryCount,
  };
};
