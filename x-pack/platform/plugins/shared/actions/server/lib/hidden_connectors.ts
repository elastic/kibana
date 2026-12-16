/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { ElasticsearchClient, KibanaRequest, SecurityServiceStart } from '@kbn/core/server';
import type { CoreScopedOlsService } from '@kbn/core-security-server';
import { ALERTING_CASES_SAVED_OBJECT_INDEX } from '@kbn/core-saved-objects-server';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import type { SpacesServiceSetup } from '@kbn/spaces-plugin/server';

import { ACTION_SAVED_OBJECT_TYPE } from '../constants/saved_objects';

const RAW_ID_PREFIX = `${ACTION_SAVED_OBJECT_TYPE}:`;
const PAGE_SIZE = 1000;
const POINT_IN_TIME_KEEP_ALIVE = '1m';

/**
 * What the hidden connector lookup needs from the Actions client context.
 */
interface ConnectorAccessContext {
  /** The request of the caller that the lookup decides for. */
  request: KibanaRequest;
  /** Core's security service. Object-level security is off when its `ols` delegate is `null`. */
  securityService?: { authz: Pick<SecurityServiceStart['authz'], 'ols'> };
  /** The space of the request's connectors, when it isn't the request's space. */
  spaceId?: string;
  /** The Spaces service, which knows the request's space. */
  spaces?: Pick<SpacesServiceSetup, 'getSpaceId'>;
}

/**
 * Returns the IDs of the connectors in the given spaces that the caller cannot view. Only these
 * IDs leave the system read, never connector content.
 *
 * @param params.esClient A client that reads the connector index as the internal user.
 * @param params.ols The caller's object-level security service.
 * @param params.spaceIds The spaces to look in.
 * @returns The hidden connector IDs, or an empty array when the caller can view every connector.
 * @throws When the read filter or the connector read fails, or the read returns partial results,
 *   so that a caller never gets unfiltered results.
 */
const getHiddenConnectorIds = async ({
  esClient,
  ols,
  spaceIds,
}: {
  esClient: ElasticsearchClient;
  ols: Pick<CoreScopedOlsService, 'getReadFilter'>;
  spaceIds: string[];
}): Promise<string[]> => {
  const visible = await ols.getReadFilter({ type: ACTION_SAVED_OBJECT_TYPE, spaceIds });
  if (!visible) {
    return [];
  }

  const query: estypes.QueryDslQueryContainer = {
    bool: {
      filter: [{ term: { type: ACTION_SAVED_OBJECT_TYPE } }, { terms: { namespaces: spaceIds } }],
      must_not: [visible],
    },
  };

  const { id: pitId } = await esClient.openPointInTime({
    index: ALERTING_CASES_SAVED_OBJECT_INDEX,
    keep_alive: POINT_IN_TIME_KEEP_ALIVE,
  });

  const ids: string[] = [];
  let pit = { id: pitId, keep_alive: POINT_IN_TIME_KEEP_ALIVE };
  let searchAfter: estypes.SortResults | undefined;
  try {
    while (true) {
      const response = await esClient.search({
        query,
        pit,
        size: PAGE_SIZE,
        sort: ['_shard_doc'],
        _source: false,
        allow_partial_search_results: false,
        ...(searchAfter && { search_after: searchAfter }),
      });

      // A partial page would look like the last one and leave hidden connectors visible.
      if (response.timed_out || response._shards.failed > 0) {
        throw new Error('Failed to read every connector that the caller cannot view.');
      }

      // Connectors are isolated to one space, so their raw IDs carry no namespace prefix.
      const { hits } = response.hits;
      ids.push(
        ...hits.flatMap(({ _id: rawId }) => (rawId ? [rawId.slice(RAW_ID_PREFIX.length)] : []))
      );

      if (hits.length < PAGE_SIZE) {
        return ids;
      }

      searchAfter = hits[hits.length - 1].sort;
      pit = { ...pit, id: response.pit_id ?? pit.id };
    }
  } finally {
    await esClient.closePointInTime({ id: pit.id });
  }
};

/**
 * Returns the IDs of the connectors whose events an execution log query leaves out: the connectors
 * that the caller cannot view in the query's spaces.
 *
 * Records follow the connector's current access control list (ACL). Events of a deleted connector
 * stay visible, and events under a reused ID follow the new connector's ACL.
 *
 * @param context The Actions client context, with a client that reads as the internal user.
 * @param params.namespaces The spaces of the query. The request's space applies when it's empty.
 * @returns The connector IDs to leave out, or an empty array when nothing is hidden. It's
 *   `undefined` while object-level security is disabled or isn't enforced for the request.
 * @throws When the hidden connectors can't be read, so the query never runs unfiltered.
 */
export const getExcludedConnectorIds = async (
  context: ConnectorAccessContext & { esClient: ElasticsearchClient },
  { namespaces }: { namespaces?: Array<string | undefined> }
): Promise<string[] | undefined> => {
  const { esClient, request, securityService, spaceId, spaces } = context;
  // Object-level security is disabled in configuration when Core provides no OLS service, and it
  // isn't enforced for the request when Elasticsearch security is disabled.
  const ols = securityService?.authz.ols?.asScoped(request);
  if (!ols?.enabled) {
    return undefined;
  }

  const spaceIds =
    namespaces && namespaces.length > 0
      ? namespaces.map((namespace) => namespace ?? DEFAULT_SPACE_ID)
      : [spaceId ?? spaces?.getSpaceId(request) ?? DEFAULT_SPACE_ID];
  return getHiddenConnectorIds({ esClient, ols, spaceIds });
};
