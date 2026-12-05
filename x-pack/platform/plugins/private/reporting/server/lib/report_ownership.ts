/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import type { estypes } from '@elastic/elasticsearch';
import type { ReportSource } from '@kbn/reporting-common/types';
import type { ReportingUser } from '../types';
import type { ReportingUserIdentity } from './user_identity';

const CREATED_BY_FIELD = 'created_by';
const CREATED_BY_ID_FIELD = 'created_by_id';
const CREATED_BY_API_KEY_ID_FIELD = 'created_by_api_key_id';

/**
 * Backing indices created before Elasticsearch maps these fields as keywords map them dynamically,
 * and the dynamic `.keyword` sub-field skips values longer than this.
 */
const MAX_INDEXED_ID_LENGTH = 256;

type ReportOwnership = Pick<ReportSource, 'created_by_id' | 'created_by_api_key_id'>;

/** Keeps an ownership ID short enough to be indexed under either mapping. */
export const toReportOwnerId = (id: string): string =>
  id.length <= MAX_INDEXED_ID_LENGTH
    ? id
    : `sha256:${createHash('sha256').update(id).digest('hex')}`;

/** The ownership fields to store on a report document created by the given identity. */
export const getReportOwnership = ({
  ids,
  apiKeyId,
}: Pick<ReportingUserIdentity, 'ids' | 'apiKeyId'>): ReportOwnership => {
  const createdById = [...new Set(ids.map(toReportOwnerId))];
  return {
    ...(createdById.length > 0 ? { created_by_id: createdById } : {}),
    // API key IDs are short, fixed-length identifiers, so they are stored as is.
    ...(apiKeyId ? { created_by_api_key_id: apiKeyId } : {}),
  };
};

// Matches both the keyword mapping from the Elasticsearch template and the dynamic text mapping.
const termsOnEitherMapping = (
  field: string,
  values: string[]
): estypes.QueryDslQueryContainer[] => [
  { terms: { [field]: values } },
  { terms: { [`${field}.keyword`]: values } },
];

/**
 * Restricts a report search to reports the user owns. API keys match only reports they created;
 * people match reports created under any of their IDs, including through their API keys. Reports
 * without ownership IDs, created before they were recorded, still match by username.
 */
export const buildReportOwnedByQuery = (
  user: ReportingUser,
  identity: ReportingUserIdentity
): estypes.QueryDslQueryContainer => {
  if (!user) {
    // Security is disabled, and reports are stored with `created_by: false`.
    return { term: { [CREATED_BY_FIELD]: false } };
  }

  const { ids, apiKeyId, username } = identity;
  const should: estypes.QueryDslQueryContainer[] =
    apiKeyId !== undefined
      ? termsOnEitherMapping(CREATED_BY_API_KEY_ID_FIELD, [apiKeyId])
      : ids.length > 0
        ? termsOnEitherMapping(CREATED_BY_ID_FIELD, ids.map(toReportOwnerId))
        : [];

  if (username !== undefined) {
    should.push({
      bool: {
        filter: [{ term: { [CREATED_BY_FIELD]: username } }],
        must_not: [
          { exists: { field: CREATED_BY_ID_FIELD } },
          { exists: { field: CREATED_BY_API_KEY_ID_FIELD } },
        ],
      },
    });
  }

  // An identity with nothing to match on owns no reports.
  return should.length > 0
    ? { bool: { should, minimum_should_match: 1 } }
    : { bool: { must_not: { match_all: {} } } };
};
