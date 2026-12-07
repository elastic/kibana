/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  SearchRequest,
  QueryDslQueryContainer,
  QueryDslBoolQuery,
  SearchTotalHits,
} from '@elastic/elasticsearch/lib/api/types';
import { fromKueryExpression, toElasticsearchQuery } from '@kbn/es-query';
import { PACKAGE_POLICY_SAVED_OBJECT_TYPE } from '@kbn/fleet-plugin/common';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';

import {
  ENDPOINT_ACTIONS_INDEX,
  type LogsEndpointAction,
  type endpoint_service_response_actions_constants_ResponseActionAgentType as ResponseActionAgentType,
  type endpoint_service_response_actions_constants_ResponseActionsApiCommandNames as ResponseActionsApiCommandNames,
  type endpoint_service_response_actions_constants_ResponseActionType as ResponseActionType,
} from '@kbn/security-solution-endpoint-common';
import { buildOriginSpaceIdFilter } from './build_origin_space_id_filter';
import { fetchOrphanActionsSpaceId } from './fetch_orphan_actions_space_id';
import { ALLOWED_ACTION_REQUEST_TAGS } from '../constants';
import type {
  EndpointAppContextService,
  ScopedEndpointServices,
} from '../../../endpoint_app_context_services';
import { CROWDSTRIKE_INDEX_PATTERNS_BY_INTEGRATION } from '../../../../../common/endpoint/service/response_actions/crowdstrike';
import type { EndpointInternalFleetServicesInterface } from '../../fleet';
import { stringify } from '../../../utils/stringify';
import { getDateFilters } from '../..';
import { catchAndWrapError } from '../../../utils';

import { MICROSOFT_DEFENDER_INDEX_PATTERNS_BY_INTEGRATION } from '../../../../../common/endpoint/service/response_actions/microsoft_defender';

export interface FetchActionRequestsOptions {
  spaceId: string;
  endpointService: EndpointAppContextService;
  /** Required for the read to fan out under CPS; without it the read is origin-only */
  scoped?: ScopedEndpointServices;
  from?: number;
  size?: number;
  startDate?: string;
  endDate?: string;
  agentTypes?: ResponseActionAgentType[];
  commands?: ResponseActionsApiCommandNames[];
  elasticAgentIds?: string[];
  userIds?: string[];
  unExpiredOnly?: boolean;
  types?: ResponseActionType[];
}

interface FetchActionRequestsResponse {
  data: LogsEndpointAction[];
  total: number;
  from: number;
  size: number;
}

/**
 * Fetches a list of Action Requests from the Endpoint action request index (not fleet)
 * @param logger
 * @param agentTypes
 * @param commands
 * @param elasticAgentIds
 * @param esClient
 * @param endDate
 * @param from
 * @param size
 * @param startDate
 * @param userIds
 * @param unExpiredOnly
 * @param types
 */
export const fetchActionRequests = async ({
  endpointService,
  spaceId,
  scoped,
  from = 0,
  size = 10,
  agentTypes,
  commands,
  elasticAgentIds,
  endDate,
  startDate,
  userIds,
  unExpiredOnly = false,
  types,
}: FetchActionRequestsOptions): Promise<FetchActionRequestsResponse> => {
  const cpsRead = scoped?.isCpsRead() ?? false;
  const esClient = cpsRead && scoped ? scoped.getEsClient() : endpointService.getInternalEsClient();
  const logger = endpointService.createLogger('FetchActionRequests');
  const fleetServices = endpointService.getInternalFleetServices(spaceId);
  const additionalFilters = [];
  const orphanActionsSpaceId = await fetchOrphanActionsSpaceId(endpointService);

  if (commands?.length) {
    additionalFilters.push({ terms: { 'data.command': commands } });
  }

  if (agentTypes?.length) {
    additionalFilters.push({ terms: { input_type: agentTypes } });
  }

  if (elasticAgentIds?.length) {
    additionalFilters.push({ terms: { agents: elasticAgentIds } });
  }

  if (unExpiredOnly) {
    additionalFilters.push({ range: { expiration: { gte: 'now' } } });
  }

  const must: QueryDslQueryContainer[] = [];

  // Under CPS, an action is visible if its originSpaceId matches OR its integration policy is shared
  // into the active space. The Fleet round trip comes back (previously skipped) because sharing a
  // policy into a new space should make its actions visible even when their originSpaceId differs.
  const matchSpace: QueryDslQueryContainer = cpsRead
    ? {
        bool: {
          should: [
            buildOriginSpaceIdFilter(spaceId, { matchMissingOriginSpaceId: false }),
            {
              terms: {
                'agent.policy.integrationPolicyId': await fetchIntegrationPolicyIds(fleetServices),
              },
            },
          ],
          minimum_should_match: 1,
        },
      }
    : {
        terms: {
          'agent.policy.integrationPolicyId': await fetchIntegrationPolicyIds(fleetServices),
        },
      };

  logger.debug(
    () =>
      `Narrowing results to only response actions visible in space [${spaceId}] using ${
        cpsRead ? 'originSpaceId and integration policy ids' : 'local integration policy ids'
      }`
  );

  const matchOrphanActions: QueryDslQueryContainer | undefined =
    orphanActionsSpaceId && orphanActionsSpaceId === spaceId
      ? { term: { tags: ALLOWED_ACTION_REQUEST_TAGS.integrationPolicyDeleted } }
      : undefined;

  if (matchOrphanActions) {
    must.push({
      bool: {
        filter: {
          bool: {
            should: [matchSpace, matchOrphanActions],
            minimum_should_match: 1,
          },
        },
      },
    });
  } else {
    must.push({ bool: { filter: matchSpace } });
  }

  // Add the date filters
  must.push({
    bool: {
      filter: [...getDateFilters({ startDate, endDate }), ...additionalFilters],
    },
  });

  if (userIds?.length) {
    const userIdsKql = userIds.map((userId) => `user_id:${userId}`).join(' or ');
    const mustClause = toElasticsearchQuery(fromKueryExpression(userIdsKql));
    must.push(mustClause);
  }

  const isNotASingleActionType = !types || (types && types.length > 1);

  const actionsSearchQuery: SearchRequest = {
    index: ENDPOINT_ACTIONS_INDEX,
    size,
    from,
    query: {
      bool: {
        must,
        ...(isNotASingleActionType ? {} : getActionTypeFilter(types[0])),
      },
    },
    sort: [{ '@timestamp': { order: 'desc' } }],
  };

  const actionRequests = await esClient
    .search<LogsEndpointAction>(actionsSearchQuery, { ignore: [404] })
    .catch(catchAndWrapError);

  const total = (actionRequests.hits?.total as SearchTotalHits)?.value;

  logger.debug(
    `Searching for action requests found a total of [${total}] records using search query:\n${stringify(
      actionsSearchQuery,
      15
    )}`
  );

  return {
    data: (actionRequests?.hits?.hits ?? []).map((esHit) => {
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
      const action = esHit._source!;

      // Ensure `agent.policy` is an array (associated with spaces)
      if (!Array.isArray(action.agent.policy)) {
        action.agent.policy = action.agent.policy ? [action.agent.policy] : [];
      }

      // Ensure `tags` is an array
      if (!Array.isArray(action.tags)) {
        action.tags = action.tags ? [action.tags] : [];
      }

      // Ensure that `originSpaceId` is populated (associated with spaces)
      if (!action.originSpaceId) {
        action.originSpaceId = DEFAULT_SPACE_ID;
      }

      return action;
    }),
    size,
    from,
    total,
  };
};

/** @internal */
const getActionTypeFilter = (actionType: string): QueryDslBoolQuery => {
  return actionType === 'manual'
    ? {
        must_not: {
          exists: {
            field: 'data.alert_id',
          },
        },
      }
    : actionType === 'automated'
      ? {
          filter: {
            exists: {
              field: 'data.alert_id',
            },
          },
        }
      : {};
};

/**
 * Retrieves a list of all integration policy IDs in the active space for integrations that
 * support responses actions.
 * @internal
 * @param fleetServices
 */
const fetchIntegrationPolicyIds = async (
  fleetServices: EndpointInternalFleetServicesInterface
): Promise<string[]> => {
  const packageNames: string[] = [
    'endpoint',
    'sentinel_one',
    ...Object.keys(CROWDSTRIKE_INDEX_PATTERNS_BY_INTEGRATION),
    ...Object.keys(MICROSOFT_DEFENDER_INDEX_PATTERNS_BY_INTEGRATION),
  ];
  const kuery = `${PACKAGE_POLICY_SAVED_OBJECT_TYPE}.package.name: (${packageNames.join(' OR ')})`;

  fleetServices.logger.debug(
    () => `fetchIntegrationPolicyIds(): fetching from fleet using kuery:\n${kuery}`
  );

  const packagePolicyIterable = await fleetServices.packagePolicy.fetchAllItemIds(
    fleetServices.getSoClient(),
    { kuery }
  );
  const response: string[] = [];

  for await (const idList of packagePolicyIterable) {
    response.push(...idList);
  }

  fleetServices.logger.debug(() => `fetchIntegrationPolicyIds() found:\n${stringify(response)}`);

  return response;
};
