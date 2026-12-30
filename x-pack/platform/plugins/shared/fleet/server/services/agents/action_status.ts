/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import moment from 'moment';
import type { ElasticsearchClient } from '@kbn/core/server';

import { SO_SEARCH_LIMIT } from '../../constants';

import type {
  FleetServerAgentAction,
  ActionStatus,
  ActionErrorResult,
  AgentActionType,
  ActionStatusOptions,
} from '../../types';
import {
  AGENT_ACTIONS_INDEX,
  AGENT_ACTIONS_RESULTS_INDEX,
  AGENTS_INDEX,
  AGENT_POLICY_INDEX,
} from '../../../common';
import { appContextService } from '..';
import { addNamespaceFilteringToQuery } from '../spaces/query_namespaces_filtering';
import {
  hasVersionSuffix,
  buildPolicyBaseIdsWithFallbackEsFilter,
} from '../../../common/services/version_specific_policies_utils';

/**
 * Return current bulk actions.
 * These are a combination of agent actions and agent policy change actions, sorted by timestamp.
 * With page=i and perPage=N, this works by:
 * 1. fetching (i+1)*N agent actions
 * 2. fetching (i+1)*N agent policy actions
 * 3. concatenating and sorting those
 * 4. returning the [i*N : (i+1)*N[ slice of the array
 */
export async function getActionStatuses(
  esClient: ElasticsearchClient,
  options: ActionStatusOptions,
  namespace?: string
): Promise<ActionStatus[]> {
  const actionResults = await getActionResults(esClient, options, namespace);
  const policyChangeActions = await getPolicyChangeActions(esClient, options, namespace);
  const actionStatuses = [...actionResults, ...policyChangeActions]
    .sort((a: ActionStatus, b: ActionStatus) => (b.creationTime > a.creationTime ? 1 : -1))
    .slice(getPage(options), getPerPage(options));
  return actionStatuses;
}

async function getActionResults(
  esClient: ElasticsearchClient,
  options: ActionStatusOptions,
  namespace?: string
): Promise<ActionStatus[]> {
  const actions = await getActions(esClient, options, namespace);
  const cancelledActions = await getCancelledActions(esClient);
  let acks: any;

  try {
    acks = await esClient.search({
      index: AGENT_ACTIONS_RESULTS_INDEX,
      ignore_unavailable: true,
      query: {
        bool: {
          // There's some perf/caching advantages to using filter over must
          // See https://www.elastic.co/guide/en/elasticsearch/reference/current/query-filter-context.html#filter-context
          filter: [{ terms: { action_id: actions.map((a) => a.actionId) } }],
        },
      },
      size: 0,
      aggs: {
        ack_counts: {
          terms: { field: 'action_id', size: actions.length || 10 },
          aggs: {
            max_timestamp: { max: { field: '@timestamp' } },
          },
        },
      },
    });
  } catch (err) {
    if (err.statusCode === 404) {
      // .fleet-actions-results does not yet exist
      appContextService.getLogger().debug(err);
    } else {
      throw err;
    }
  }

  const results = [];

  for (const action of actions) {
    const matchingBucket = (acks?.aggregations?.ack_counts as any)?.buckets?.find(
      (bucket: any) => bucket.key === action.actionId
    );
    const nbAgentsActioned = action.nbAgentsActioned || action.nbAgentsActionCreated;
    const docCount = matchingBucket?.doc_count ?? 0;
    const nbAgentsAck = Math.min(docCount, nbAgentsActioned);
    const completionTime = (matchingBucket?.max_timestamp as any)?.value_as_string;
    const complete = nbAgentsAck >= nbAgentsActioned;
    const cancelledAction = cancelledActions.find((a) => a.actionId === action.actionId);

    let errorCount = 0;
    let latestErrors: ActionErrorResult[] = [];
    try {
      // query to find errors in action results, cannot do aggregation on text type
      const errorResults = await esClient.search({
        index: AGENT_ACTIONS_RESULTS_INDEX,
        ignore_unavailable: true,
        track_total_hits: true,
        rest_total_hits_as_int: true,
        query: {
          bool: {
            must: [{ term: { action_id: action.actionId } }],
            should: [
              {
                exists: {
                  field: 'error',
                },
              },
            ],
            minimum_should_match: 1,
          },
        },
        size: 0,
        aggs: {
          top_error_hits: {
            top_hits: {
              sort: [
                {
                  '@timestamp': {
                    order: 'desc',
                  },
                },
              ],
              _source: {
                includes: ['@timestamp', 'agent_id', 'error'],
              },
              size: options.errorSize,
            },
          },
        },
      });
      errorCount = (errorResults.hits.total as number) ?? 0;
      latestErrors = ((errorResults.aggregations?.top_error_hits as any)?.hits.hits ?? []).map(
        (hit: any) => ({
          agentId: hit._source.agent_id,
          error: hit._source.error,
          timestamp: hit._source['@timestamp'],
        })
      );
      if (latestErrors.length > 0) {
        const hostNames = await getHostNames(
          esClient,
          latestErrors.map((errorItem: ActionErrorResult) => errorItem.agentId)
        );
        latestErrors.forEach((errorItem: ActionErrorResult) => {
          errorItem.hostname = hostNames[errorItem.agentId] ?? errorItem.agentId;
        });
      }
    } catch (err) {
      if (err.statusCode === 404) {
        // .fleet-actions-results does not yet exist
        appContextService.getLogger().debug(err);
      } else {
        throw err;
      }
    }
    results.push({
      ...action,
      nbAgentsAck: nbAgentsAck - errorCount,
      nbAgentsFailed: errorCount,
      status: cancelledAction
        ? 'CANCELLED'
        : errorCount > 0 && complete
          ? 'FAILED'
          : complete
            ? 'COMPLETE'
            : action.status,
      nbAgentsActioned,
      cancellationTime: cancelledAction?.timestamp,
      completionTime,
      latestErrors,
    });
  }

  return results;
}

export function getPage(options: ActionStatusOptions) {
  if (options.page === undefined || options.perPage === undefined) {
    return 0;
  }

  return options.page * options.perPage;
}

// `index.max_result_window` default: `from + size` cannot go beyond it.
const MAX_RESULT_WINDOW = 10000;

export function getPerPage(options: ActionStatusOptions) {
  if (options.page === undefined || options.perPage === undefined) {
    return 20;
  }

  return (options.page + 1) * options.perPage;
}

async function getActions(
  esClient: ElasticsearchClient,
  options: ActionStatusOptions,
  namespace?: string
): Promise<ActionStatus[]> {
  const filter: object[] = [];

  if (options.date || options.latest) {
    filter.push({
      range: {
        '@timestamp': {
          // options.date overrides options.latest
          gte: options.date ?? `now-${(options.latest ?? 0) / 1000}s/s`,
          lte: options.date ? moment(options.date).add(1, 'days').toISOString() : 'now/s',
        },
      },
    });
  }

  if (options.scheduledOnly) {
    filter.push({ range: { start_time: { gt: 'now' } } });
  }

  const query = {
    bool: {
      must_not: [{ term: { type: 'CANCEL' } }],
      ...(filter.length > 0 ? { filter } : {}),
    },
  };
  const limit = getPerPage(options);
  const namespacedQuery = await addNamespaceFilteringToQuery(query, namespace);
  // Version specific policy actions (reassigns to `<id>#sentinel` or `<id>#<version>`) are skipped
  // below, and cannot be excluded in the query without an expensive query, so keep reading pages
  // until the limit of other docs is reached. Otherwise they would crowd the other actions out of the
  // limit, and the actions that are left out would be reported with fewer agents than they have.
  const hits: Array<{ _source?: FleetServerAgentAction }> = [];
  // Page through a point in time, so that documents indexed between searches cannot shift the
  // offsets and return the same document on two pages.
  let pitId = (
    await esClient.openPointInTime({
      index: AGENT_ACTIONS_INDEX,
      keep_alive: '1m',
      ignore_unavailable: true,
    })
  ).id;
  try {
    for (let from = 0; hits.length < limit && from + limit <= MAX_RESULT_WINDOW;) {
      const res = await esClient.search<FleetServerAgentAction>({
        pit: { id: pitId, keep_alive: '1m' },
        from,
        size: limit,
        query: namespacedQuery,
        // The action id keeps the order stable between pages when documents share a timestamp.
        sort: [{ '@timestamp': 'desc' }, { action_id: 'asc' }],
      });
      // Elasticsearch can return a new PIT id, which must be used from then on
      pitId = res.pit_id ?? pitId;
      const pageHits = res.hits.hits;
      hits.push(
        ...pageHits.filter((hit) => !hasVersionSuffix(hit._source?.data?.policy_id as string))
      );
      if (pageHits.length < limit) {
        break;
      }
      from += limit;
    }
  } finally {
    await esClient.closePointInTime({ id: pitId }).catch(() => {});
  }

  // Aggregate all the docs read, so that no chunk of a returned action is dropped, and cap the
  // number of actions afterwards. They are in the order of the sort, newest first.
  const actions = Object.values(
    hits.reduce(
      (acc, hit) => {
        if (!hit._source || !hit._source.action_id) {
          return acc;
        }

        const source = hit._source!;

        const newPolicyId = source.data?.policy_id as string;

        if (!acc[source.action_id!]) {
          const isExpired =
            source.expiration && source.type !== 'UPGRADE'
              ? Date.parse(source.expiration) < Date.now()
              : false;
          acc[hit._source.action_id] = {
            actionId: hit._source.action_id,
            nbAgentsActionCreated: 0,
            nbAgentsAck: 0,
            version: hit._source.data?.version as string,
            startTime: source.start_time,
            type: (source.data?.rollback === true ? 'ROLLBACK' : source.type) as AgentActionType,
            nbAgentsActioned: source.total ?? 0,
            status: isExpired
              ? 'EXPIRED'
              : hasRolloutPeriodPassed(source)
                ? 'ROLLOUT_PASSED'
                : 'IN_PROGRESS',
            expiration: source.expiration,
            newPolicyId,
            creationTime: source['@timestamp']!,
            nbAgentsFailed: 0,
            hasRolloutPeriod: !!source.rollout_duration_seconds,
            is_automatic: source.is_automatic,
            policyId: source.policyId,
          };
        }

        acc[hit._source.action_id].nbAgentsActionCreated += hit._source.agents?.length ?? 0;

        return acc;
      },
      {} as { [k: string]: ActionStatus }
    )
  );

  return actions.slice(0, limit);
}

export async function getCancelledActions(
  esClient: ElasticsearchClient,
  { since }: { since?: string } = {}
): Promise<Array<{ actionId: string; cancelActionId?: string; timestamp?: string }>> {
  const res = await esClient.search<FleetServerAgentAction>({
    index: AGENT_ACTIONS_INDEX,
    ignore_unavailable: true,
    size: SO_SEARCH_LIMIT,
    query: {
      bool: {
        filter: [
          {
            term: {
              type: 'CANCEL',
            },
          },
          // The target is in an unindexed field, so a cancel can only be narrowed by when it was made.
          ...(since ? [{ range: { '@timestamp': { gte: since } } }] : []),
        ],
      },
    },
  });

  return res.hits.hits.map((hit) => ({
    actionId: hit._source?.data?.target_id as string,
    cancelActionId: hit._source?.action_id,
    timestamp: hit._source?.['@timestamp'],
  }));
}

/**
 * Returns which of the given agents have an UNINSTALL that may still run: one that has not expired,
 * been answered by the agent, or been cancelled with the agent confirming the cancel. A cancel only
 * reaches an agent at its next check-in, so an agent that has not confirmed it can still run the
 * uninstall, and revoking its keys now would keep the cancel from ever being delivered.
 */
export async function getAgentIdsWithScheduledUninstall(
  esClient: ElasticsearchClient,
  agentIds: string[]
): Promise<Set<string>> {
  if (agentIds.length === 0) return new Set();
  const res = await esClient.search<FleetServerAgentAction>({
    index: AGENT_ACTIONS_INDEX,
    ignore_unavailable: true,
    size: SO_SEARCH_LIMIT,
    _source: ['action_id', 'agents', '@timestamp'],
    query: {
      bool: {
        filter: [
          { term: { type: 'UNINSTALL' } },
          { terms: { agents: agentIds } },
          { range: { expiration: { gt: new Date().toISOString() } } },
        ],
      },
    },
  });
  if (res.hits.hits.length === 0) return new Set();

  const requested = new Set(agentIds);
  const targets = new Map<string, Set<string>>();
  let earliest: string | undefined;
  for (const hit of res.hits.hits) {
    const { action_id: actionId, agents, '@timestamp': timestamp } = hit._source ?? {};
    if (!actionId) continue;
    if (timestamp && (!earliest || timestamp < earliest)) earliest = timestamp;
    const agentsOfAction = targets.get(actionId) ?? new Set<string>();
    for (const agentId of agents ?? []) {
      if (requested.has(agentId)) agentsOfAction.add(agentId);
    }
    targets.set(actionId, agentsOfAction);
  }

  // A cancel can only be made after the action it cancels.
  const cancelActionIdsByTarget = new Map<string, string[]>();
  for (const { actionId, cancelActionId } of await getCancelledActions(esClient, {
    since: earliest,
  })) {
    if (!cancelActionId || !targets.has(actionId)) continue;
    cancelActionIdsByTarget.set(actionId, [
      ...(cancelActionIdsByTarget.get(actionId) ?? []),
      cancelActionId,
    ]);
  }

  // An agent that answered the uninstall, or the cancel of it, is done with it.
  const answered = await esClient.search<{ action_id?: string; agent_id?: string }>({
    index: AGENT_ACTIONS_RESULTS_INDEX,
    ignore_unavailable: true,
    size: SO_SEARCH_LIMIT,
    _source: ['action_id', 'agent_id'],
    query: {
      bool: {
        filter: [
          {
            terms: {
              action_id: [...targets.keys(), ...[...cancelActionIdsByTarget.values()].flat()],
            },
          },
          { terms: { agent_id: agentIds } },
        ],
      },
    },
  });
  const answeredKeys = new Set(
    answered.hits.hits.map((hit) => `${hit._source?.action_id}:${hit._source?.agent_id}`)
  );

  const scheduled = new Set<string>();
  for (const [actionId, agentsOfAction] of targets) {
    const cancelActionIds = cancelActionIdsByTarget.get(actionId) ?? [];
    for (const agentId of agentsOfAction) {
      const isDone =
        answeredKeys.has(`${actionId}:${agentId}`) ||
        cancelActionIds.some((cancelId) => answeredKeys.has(`${cancelId}:${agentId}`));
      if (!isDone) scheduled.add(agentId);
    }
  }
  return scheduled;
}

async function getHostNames(esClient: ElasticsearchClient, agentIds: string[]) {
  const agentsRes = await esClient.search({
    index: AGENTS_INDEX,
    query: {
      bool: {
        filter: {
          terms: {
            'agent.id': agentIds,
          },
        },
      },
    },
    size: agentIds.length,
    _source: ['local_metadata.host.name'],
  });
  const hostNames = agentsRes.hits.hits.reduce((acc: { [key: string]: string }, curr) => {
    if ((curr._source as any).local_metadata?.host?.name) {
      acc[curr._id!] = (curr._source as any).local_metadata.host.name;
    }
    return acc;
  }, {});

  return hostNames;
}

export const hasRolloutPeriodPassed = (source: FleetServerAgentAction) =>
  source.type === 'UPGRADE' && source.rollout_duration_seconds
    ? Date.now() >
      moment(source.start_time ?? Date.now())
        .add(source.rollout_duration_seconds, 'seconds')
        .valueOf()
    : false;

async function getPolicyChangeActions(
  esClient: ElasticsearchClient,
  options: ActionStatusOptions,
  namespace?: string
): Promise<ActionStatus[]> {
  // Policy change actions never have start_time, so exclude them from scheduledOnly queries.
  // option.latest is also skipped because policy change actions do not contain recent errors.
  if (options.latest || options.scheduledOnly) {
    return [];
  }

  const query = {
    bool: {
      filter: [
        {
          range: {
            revision_idx: {
              gt: 1,
            },
          },
        },
        // This filter is for retrieving docs created by Kibana, as opposed to Fleet Server (coordinator_idx: 1).
        // Note: the coordinator will be removed from Fleet Server (https://github.com/elastic/fleet-server/pull/3131),
        // so this filter will eventually not be needed.
        {
          term: {
            coordinator_idx: 0,
          },
        },
        ...(options.date
          ? [
              {
                range: {
                  '@timestamp': {
                    gte: options.date,
                    lte: moment(options.date).add(1, 'days').toISOString(),
                  },
                },
              },
            ]
          : []),
      ],
    },
  };
  const limit = getPerPage(options);
  const namespacedQuery = await addNamespaceFilteringToQuery(query, namespace);
  // Version specific and sentinel docs (`<id>#9.4`, `<id>#sentinel`) are skipped below, and cannot be
  // excluded in the query without an expensive query, so keep reading pages until the limit of base
  // policy docs is reached. Otherwise they would crowd the base policy changes out of the limit.
  const basePolicyHits: Array<{ _source?: unknown }> = [];
  for (let from = 0; basePolicyHits.length < limit && from + limit <= MAX_RESULT_WINDOW;) {
    const agentPoliciesRes = await esClient.search({
      index: AGENT_POLICY_INDEX,
      ignore_unavailable: true,
      from,
      size: limit,
      query: namespacedQuery,
      // Tiebreakers keep the order stable between pages when documents share a timestamp, as
      // they do when a policy is deployed with its `#sentinel` copy.
      sort: [
        { '@timestamp': { order: 'desc' } },
        { policy_id: { order: 'asc' } },
        { revision_idx: { order: 'asc' } },
      ],
      _source: ['revision_idx', '@timestamp', 'policy_id'],
    });
    const hits = agentPoliciesRes.hits.hits;
    basePolicyHits.push(
      ...hits.filter((hit) => !hasVersionSuffix((hit._source as any)?.policy_id))
    );
    if (hits.length < limit) {
      break;
    }
    from += limit;
  }

  interface AgentPolicyRevision {
    policyId: string;
    revision: number;
    timestamp: string;
    agentsAssignedToPolicy: number;
    agentsOnAtLeastThisRevision: number;
  }

  const agentPolicies: { [key: string]: AgentPolicyRevision } = basePolicyHits
    .slice(0, limit)
    .reduce(
      (acc, curr) => {
        const hit = curr._source! as any;
        acc[`${hit.policy_id}:${hit.revision_idx}`] = {
          policyId: hit.policy_id,
          revision: hit.revision_idx,
          timestamp: hit['@timestamp'],
          agentsAssignedToPolicy: 0,
          agentsOnAtLeastThisRevision: 0,
        };
        return acc;
      },
      {} as { [key: string]: AgentPolicyRevision }
    );

  const basePolicyIds = [...new Set(Object.values(agentPolicies).map((p) => p.policyId))];
  if (basePolicyIds.length === 0) {
    return [];
  }

  let agentsPerPolicyRevisionRes;
  let agentPolicyUpdateActions: ActionStatus[];

  try {
    agentsPerPolicyRevisionRes = await esClient.search({
      index: AGENTS_INDEX,
      size: 0,
      // ignore unenrolled agents
      query: {
        bool: {
          filter: [buildPolicyBaseIdsWithFallbackEsFilter(basePolicyIds)],
          must_not: [{ exists: { field: 'unenrolled_at' } }],
        },
      },
      // Agents on `<id>#sentinel` or a version specific policy count for the base policy `<id>`
      aggs: {
        policies: {
          terms: {
            field: 'policy_base_id',
            size: basePolicyIds.length,
          },
          aggs: {
            agents_per_rev: {
              terms: {
                field: 'policy_revision_idx',
                size: 10,
              },
            },
          },
        },
        // Agents enrolled by an older fleet-server do not have `policy_base_id` yet, only the plain
        // policy id is matched for them.
        legacy_policies: {
          filter: { bool: { must_not: [{ exists: { field: 'policy_base_id' } }] } },
          aggs: {
            policies: {
              terms: {
                field: 'policy_id',
                size: basePolicyIds.length,
              },
              aggs: {
                agents_per_rev: {
                  terms: {
                    field: 'policy_revision_idx',
                    size: 10,
                  },
                },
              },
            },
          },
        },
      },
    });
  } catch (err) {
    if (err.statusCode === 404) {
      // .fleet-agents does not yet exist
      appContextService.getLogger().debug(err);
    } else {
      throw err;
    }
  }

  if (!agentsPerPolicyRevisionRes) {
    agentPolicyUpdateActions = Object.entries(agentPolicies).map(
      ([updateKey, updateObj]: [updateKey: string, updateObj: AgentPolicyRevision]) => {
        return {
          actionId: updateKey,
          creationTime: updateObj.timestamp,
          completionTime: updateObj.timestamp,
          type: 'POLICY_CHANGE',
          nbAgentsActioned: updateObj.agentsAssignedToPolicy,
          nbAgentsAck: updateObj.agentsOnAtLeastThisRevision,
          nbAgentsActionCreated: updateObj.agentsAssignedToPolicy,
          nbAgentsFailed: 0,
          status:
            updateObj.agentsAssignedToPolicy === updateObj.agentsOnAtLeastThisRevision
              ? 'COMPLETE'
              : 'IN_PROGRESS',
          policyId: updateObj.policyId,
          revision: updateObj.revision,
        };
      }
    );
    return agentPolicyUpdateActions;
  }

  interface AgentsPerPolicyRev {
    total: number;
    agentsPerRev: Array<{
      revision: number;
      agents: number;
    }>;
  }

  const agentsPerPolicyRevisionMap: { [key: string]: AgentsPerPolicyRev } = [
    ...((agentsPerPolicyRevisionRes.aggregations!.policies as any)?.buckets ?? []),
    ...((agentsPerPolicyRevisionRes.aggregations!.legacy_policies as any)?.policies?.buckets ?? []),
  ].reduce(
    (
      acc: { [key: string]: AgentsPerPolicyRev },
      policyBucket: { key: string; doc_count: number; agents_per_rev: any }
    ) => {
      const policyId = policyBucket.key;
      if (!acc[policyId])
        acc[policyId] = {
          total: 0,
          agentsPerRev: [],
        };
      acc[policyId].total += policyBucket.doc_count;
      acc[policyId].agentsPerRev.push(
        ...policyBucket.agents_per_rev.buckets.map(
          (agentsPerRev: { key: string; doc_count: number }) => {
            return {
              revision: agentsPerRev.key,
              agents: agentsPerRev.doc_count,
            };
          }
        )
      );
      return acc;
    },
    {}
  );

  Object.values(agentPolicies).forEach((agentPolicyRev) => {
    const agentsPerPolicyRev = agentsPerPolicyRevisionMap[agentPolicyRev.policyId];
    if (agentsPerPolicyRev) {
      agentPolicyRev.agentsAssignedToPolicy = agentsPerPolicyRev.total;
      agentsPerPolicyRev.agentsPerRev.forEach((item) => {
        if (agentPolicyRev.revision <= item.revision) {
          agentPolicyRev.agentsOnAtLeastThisRevision += item.agents;
        }
      });
    }
  });

  agentPolicyUpdateActions = Object.entries(agentPolicies).map(
    ([updateKey, updateObj]: [updateKey: string, updateObj: AgentPolicyRevision]) => {
      return {
        actionId: updateKey,
        creationTime: updateObj.timestamp,
        completionTime: updateObj.timestamp,
        type: 'POLICY_CHANGE',
        nbAgentsActioned: updateObj.agentsAssignedToPolicy,
        nbAgentsAck: updateObj.agentsOnAtLeastThisRevision,
        nbAgentsActionCreated: updateObj.agentsAssignedToPolicy,
        nbAgentsFailed: 0,
        status:
          updateObj.agentsAssignedToPolicy === updateObj.agentsOnAtLeastThisRevision
            ? 'COMPLETE'
            : 'IN_PROGRESS',
        policyId: updateObj.policyId,
        revision: updateObj.revision,
      };
    }
  );

  return agentPolicyUpdateActions;
}
