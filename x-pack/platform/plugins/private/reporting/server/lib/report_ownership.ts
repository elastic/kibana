/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import type { estypes } from '@elastic/elasticsearch';
import type { IClusterClient, KibanaRequest, Logger } from '@kbn/core/server';
import type { ReportSource } from '@kbn/reporting-common/types';
import type { ReportingUser } from '../types';
import type { ReportingUserIdentity } from './user_identity';
import { getReportingUserIdentity } from './user_identity';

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

/** Resolves the requesting user's identity and the ownership fields for a report they create. */
export const resolveReportOwnership = async ({
  user,
  request,
  esClient,
}: {
  user: ReportingUser;
  request: KibanaRequest;
  esClient: IClusterClient;
}): Promise<ReportOwnership> =>
  getReportOwnership(await getReportingUserIdentity({ user, request, esClient }));

type StoredReportOwnership = ReportOwnership &
  Pick<ReportSource, 'created_by' | 'jobtype' | 'space_id'> & { _id: string };

/** Warns when a report created by a user was stored without realm-aware owner IDs. */
export const logUnresolvedReportOwner = (report: StoredReportOwnership, logger: Logger): void => {
  const {
    _id: id,
    created_by: createdBy,
    created_by_id: createdById,
    created_by_api_key_id: apiKeyId,
    jobtype,
    space_id: spaceId,
  } = report;

  if (!createdBy || createdById?.length) {
    return;
  }

  const reportDescription = `report ${id} (job type: ${jobtype}, space: ${spaceId})`;
  // API keys whose creator can't be looked up (such as cloud-managed keys) own their reports alone.
  logger.warn(
    apiKeyId
      ? `Could not resolve the creator of the API key that generated ${reportDescription}, so only that API key can access the report.`
      : `Could not determine a realm-aware owner for ${reportDescription}, so it is matched by username only.`,
    { tags: [id] }
  );
};

// Matches both the keyword mapping from the Elasticsearch template and the dynamic text mapping.
// The bare field only matches under the keyword mapping; under the dynamic mapping it is analyzed
// text, and the exact match comes from its `.keyword` sub-field.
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
