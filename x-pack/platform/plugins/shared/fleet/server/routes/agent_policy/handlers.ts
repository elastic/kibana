/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TypeOf } from '@kbn/config-schema';
import type {
  KibanaRequest,
  RequestHandler,
  ResponseHeaders,
  SavedObjectsClientContract,
} from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { fromKueryExpression, toElasticsearchQuery } from '@kbn/es-query';

import { isEmpty, pick, uniq } from 'lodash';

import yaml from 'yaml';

import { ALL_SPACES_ID, FIPS_AGENT_KUERY, inputsFormat } from '../../../common/constants';
import {
  removeVersionSuffixFromPolicyId,
  buildPolicyIdOrVariantsKuery,
} from '../../../common/services/version_specific_policies_utils';

import { fullAgentPolicyToYaml, overridesRequireSettingsPrivilege } from '../../../common/services';
import { redactProxySecretsFromPolicy } from '../../services/agent_policies/full_agent_policy';
import { listFleetProxies } from '../../services/fleet_proxies';
import {
  appContextService,
  agentPolicyService,
  packagePolicyService,
  licenseService,
} from '../../services';
import { removeSOAttributes, type AgentClient } from '../../services/agents';
import { logLegacyAgentlessWriteDeprecation } from '../../services/utils/agentless';
import { UNPRIVILEGED_AGENT_KUERY } from '../../constants';
import { buildAgentVersionConditionAgentsFilter } from '../../services/package_policies/agent_version_guard';
import type {
  GetAgentPoliciesRequestSchema,
  GetOneAgentPolicyRequestSchema,
  CreateAgentPolicyRequestSchema,
  UpdateAgentPolicyRequestSchema,
  CopyAgentPolicyRequestSchema,
  DeleteAgentPolicyRequestSchema,
  GetFullAgentPolicyRequestSchema,
  GetK8sManifestRequestSchema,
  FleetRequestHandler,
  BulkGetAgentPoliciesRequestSchema,
  AgentPolicy,
  FleetRequestHandlerContext,
  GetAgentPolicyOutputsRequestSchema,
  GetListAgentPolicyOutputsRequestSchema,
  GetAutoUpgradeAgentsStatusRequestSchema,
  CreateAgentAndPackagePolicyRequestSchema,
  RunAgentPolicyRevisionsCleanupTaskRequestSchema,
  RunAgentPolicyRevisionsCleanupTaskResponseSchema,
  GetAgentPoliciesPackagePoliciesSummaryRequestSchema,
} from '../../types';

import type {
  GetAgentPoliciesResponse,
  GetAgentPoliciesResponseItem,
  GetOneAgentPolicyResponse,
  CreateAgentPolicyRequest,
  CreateAgentPolicyResponse,
  UpdateAgentPolicyResponse,
  CopyAgentPolicyResponse,
  DeleteAgentPolicyResponse,
  GetFullAgentPolicyResponse,
  GetFullAgentConfigMapResponse,
  GetFullAgentManifestResponse,
  BulkGetAgentPoliciesResponse,
  GetAgentPoliciesPackagePoliciesSummaryResponse,
  GetAgentPolicyOutputsResponse,
  GetListAgentPolicyOutputsResponse,
  CreatePackagePolicyRequest,
  FullAgentPolicy,
} from '../../../common/types';
import {
  AgentPolicyNotFoundError,
  FleetUnauthorizedError,
  FleetError,
  defaultFleetErrorHandler,
} from '../../errors';
import { createAgentPolicyWithPackages } from '../../services/agent_policy_create';
import { assertOnboardingAccess } from '../../services/package_policies/onboarding_access';
import { updateAgentPolicySpaces } from '../../services/spaces/agent_policy';
import { packagePolicyToSimplifiedPackagePolicy } from '../../../common/services/simplified_package_policy_helper';
import { FLEET_API_PRIVILEGES } from '../../constants/api_privileges';
import { getAutoUpgradeAgentsStatus } from '../../services/agents';
import { cleanupPolicyRevisions } from '../../tasks/fleet_policy_revisions_cleanup/cleanup_policy_revisions';

import { createPackagePolicyHandler } from '../package_policy/handlers';
import { runWithCache } from '../../services/epm/packages/cache';
import { getLatestAgentAvailableDockerImageVersion } from '../../services/agents';

const deduplicateIds = (ids: string[]) => uniq(ids);

/**
 * The outputs/fleet/agent.download override keys correspond to settings-managed configuration, so
 * over REST they require Settings: All on top of Agent policies: All. `SETTINGS.ALL` is declared as
 * an `extendedPrivileges` on these routes, so it is surfaced in `request.authzResult` without being
 * enforced for every request; we enforce it here only when one of those override keys is set.
 * Preconfiguration uses a different schema and is unaffected.
 */
function assertCanSetGatedOverrides(
  request: { authzResult?: Record<string, boolean> },
  overrides?: Record<string, unknown> | null
) {
  if (
    overridesRequireSettingsPrivilege(overrides) &&
    request.authzResult?.[FLEET_API_PRIVILEGES.SETTINGS.ALL] !== true
  ) {
    throw new FleetUnauthorizedError(
      'Setting outputs, fleet, or agent.download agent policy overrides requires Settings All privilege'
    );
  }
}

interface AssignedAgentsCountAggregation {
  buckets: Record<
    string,
    {
      doc_count: number;
      unprivileged?: { doc_count: number };
      fips?: { doc_count: number };
      versions?: { buckets: Array<{ key: string; doc_count: number }> };
    }
  >;
}

interface ActiveAgentsCountAggregation {
  buckets: Record<string, { versions?: { buckets: Array<{ key: string; doc_count: number }> } }>;
}

/** The fields set by {@link populateAssignedAgentsCount}. */
const ASSIGNED_AGENTS_COUNT_FIELDS = [
  'agents',
  'unprivileged_agents',
  'fips_agents',
  'agents_per_version',
  'active_agents_per_version',
] as const;

export async function populateAssignedAgentsCount(
  agentClient: AgentClient,
  agentPolicies: AgentPolicy[]
) {
  if (agentPolicies.length === 0) {
    return;
  }

  // Compute the per-policy agent counts with a single bucketed aggregation rather than issuing
  // several agent searches per policy. A `filters` aggregation produces one bucket per policy
  // (keyed by policy id), each with sub-aggregations for the unprivileged/FIPS counts and the
  // per-version breakdown. This keeps the work to one ES request regardless of page size.
  const policyKueryById = new Map(
    agentPolicies.map((agentPolicy) => [
      agentPolicy.id,
      buildPolicyIdOrVariantsKuery(agentPolicy.id),
    ])
  );

  const { aggregations } = await agentClient.listAgents({
    showInactive: true,
    perPage: 0,
    page: 1,
    kuery: [...policyKueryById.values()].join(' or '),
    aggregations: {
      policies: {
        filters: {
          filters: Object.fromEntries(
            [...policyKueryById].map(([id, kuery]) => [
              id,
              toElasticsearchQuery(fromKueryExpression(kuery)),
            ])
          ),
        },
        aggs: {
          unprivileged: {
            filter: toElasticsearchQuery(
              fromKueryExpression(removeSOAttributes(UNPRIVILEGED_AGENT_KUERY))
            ),
          },
          fips: {
            filter: toElasticsearchQuery(fromKueryExpression(removeSOAttributes(FIPS_AGENT_KUERY))),
          },
          versions: { terms: { field: 'agent.version', size: 1000 } },
        },
      },
      // The agents a package-level agent version condition applies to, filtered by status with the
      // same rules as Fleet's check, which depend on each policy's inactivity timeout. Unlike that
      // check, agents are matched to their policy with the same `policy_id` kuery as the counts
      // above, so the counts can differ in edge cases: the UI then relies on Fleet's response.
      active_policies: {
        filters: {
          filters: Object.fromEntries(
            agentPolicies.map(({ id, inactivity_timeout: inactivityTimeout }) => {
              const { filter, must_not: mustNot } =
                buildAgentVersionConditionAgentsFilter(inactivityTimeout);
              return [
                id,
                {
                  bool: {
                    filter: [
                      toElasticsearchQuery(fromKueryExpression(buildPolicyIdOrVariantsKuery(id))),
                      ...filter,
                    ],
                    must_not: mustNot,
                  },
                },
              ];
            })
          ),
        },
        aggs: { versions: { terms: { field: 'agent.version', size: 1000 } } },
      },
    },
  });

  const buckets =
    (aggregations?.policies as AssignedAgentsCountAggregation | undefined)?.buckets ?? {};
  const activeBuckets =
    (aggregations?.active_policies as ActiveAgentsCountAggregation | undefined)?.buckets ?? {};

  for (const agentPolicy of agentPolicies as GetAgentPoliciesResponseItem[]) {
    const bucket = buckets[agentPolicy.id];
    agentPolicy.agents = bucket?.doc_count ?? 0;
    agentPolicy.unprivileged_agents = bucket?.unprivileged?.doc_count ?? 0;
    agentPolicy.fips_agents = bucket?.fips?.doc_count ?? 0;
    agentPolicy.agents_per_version = (bucket?.versions?.buckets ?? []).map((version) => ({
      version: version.key,
      count: version.doc_count,
    }));
    agentPolicy.active_agents_per_version = (
      activeBuckets[agentPolicy.id]?.versions?.buckets ?? []
    ).map((version) => ({ version: version.key, count: version.doc_count }));
  }
}

function sanitizeItemForReadAgentOnly(item: AgentPolicy): AgentPolicy {
  return {
    id: item.id,
    name: item.name,
    description: item.description,
    revision: item.revision,
    namespace: item.namespace,
    is_managed: item.is_managed,
    is_protected: item.is_protected,
    supports_agentless: item.supports_agentless,
    status: item.status,
    updated_at: item.updated_at,
    updated_by: item.updated_by,
    has_fleet_server: item.has_fleet_server,
    monitoring_enabled: item.monitoring_enabled,
    package_policies: [],
  };
}

export async function getAuthorizedSpacesWithAgentPoliciesAllPrivileges(
  request: KibanaRequest,
  context: FleetRequestHandlerContext
) {
  const security = appContextService.getSecurity();
  const spaces = await (await context.fleet).getAllSpaces();

  const allSpaceId = [...spaces.map(({ id }) => id), ALL_SPACES_ID];
  const res = await security.authz.checkPrivilegesWithRequest(request).atSpaces(allSpaceId, {
    kibana: [security.authz.actions.api.get(`fleet-agent-policies-all`)],
  });

  const authorizedSpaces = allSpaceId.filter(
    (id) =>
      res.privileges.kibana.find((privilege) => privilege.resource === id)?.authorized ?? false
  );

  return authorizedSpaces;
}

export const getAgentPoliciesHandler: FleetRequestHandler<
  undefined,
  TypeOf<typeof GetAgentPoliciesRequestSchema.query>
> = async (context, request, response) => {
  const [coreContext, fleetContext] = await Promise.all([context.core, context.fleet]);

  const authzFleetReadAgentPolicies =
    request.authzResult?.[FLEET_API_PRIVILEGES.AGENT_POLICIES.READ] === true;
  const authzFleetAgentRead = request.authzResult?.[FLEET_API_PRIVILEGES.AGENTS.READ] === true;

  const soClient =
    authzFleetReadAgentPolicies || authzFleetAgentRead
      ? coreContext.savedObjects.client
      : fleetContext.internalSoClient;
  const esClient = coreContext.elasticsearch.client.asInternalUser;

  const {
    full: withPackagePolicies = false,
    noAgentCount,
    withAgentCount,
    format,
    ...restOfQuery
  } = request.query;
  if (!authzFleetReadAgentPolicies && withPackagePolicies) {
    throw new FleetUnauthorizedError(
      'full query parameter require agent policies read permissions'
    );
  }
  const agentPoliciesResponse = await agentPolicyService.list(soClient, {
    withPackagePolicies,
    esClient,
    ...restOfQuery,
  });
  let { items } = agentPoliciesResponse;
  const { total, page, perPage } = agentPoliciesResponse;

  if (authzFleetAgentRead && (noAgentCount === false || withAgentCount)) {
    await populateAssignedAgentsCount(fleetContext.agentClient.asCurrentUser, items);
  }

  if (!authzFleetReadAgentPolicies) {
    items = items.map(sanitizeItemForReadAgentOnly);
  } else if (withPackagePolicies && format === inputsFormat.Simplified) {
    items.map((item) => {
      if (isEmpty(item.package_policies)) {
        return item;
      }
      return {
        ...item,
        package_policies: item.package_policies!.map((packagePolicy) =>
          packagePolicyToSimplifiedPackagePolicy(packagePolicy)
        ),
      };
    });
  }

  const body: GetAgentPoliciesResponse = {
    items,
    total,
    page,
    perPage,
  };
  return response.ok({ body });
};

export const bulkGetAgentPoliciesHandler: FleetRequestHandler<
  undefined,
  TypeOf<typeof BulkGetAgentPoliciesRequestSchema.query>,
  TypeOf<typeof BulkGetAgentPoliciesRequestSchema.body>
> = async (context, request, response) => {
  try {
    const [coreContext, fleetContext] = await Promise.all([context.core, context.fleet]);
    const authzFleetReadAgentPolicies =
      request.authzResult?.[FLEET_API_PRIVILEGES.AGENT_POLICIES.READ] === true;
    const authzFleetAgentRead = request.authzResult?.[FLEET_API_PRIVILEGES.AGENTS.READ] === true;

    const soClient =
      authzFleetReadAgentPolicies || authzFleetAgentRead
        ? coreContext.savedObjects.client
        : fleetContext.internalSoClient;

    const { full: withPackagePolicies = false, ignoreMissing = false } = request.body;
    const ids = deduplicateIds(request.body.ids);
    if (!authzFleetReadAgentPolicies && withPackagePolicies) {
      throw new FleetUnauthorizedError(
        'full query parameter require agent policies read permissions'
      );
    }
    let items = await agentPolicyService.getByIds(soClient, ids, {
      withPackagePolicies,
      ignoreMissing,
    });
    // Count before sanitizing: the counts depend on each policy's inactivity timeout
    if (authzFleetAgentRead) {
      await populateAssignedAgentsCount(fleetContext.agentClient.asCurrentUser, items);
    }
    if (!authzFleetReadAgentPolicies) {
      items = items.map((item) => ({
        ...sanitizeItemForReadAgentOnly(item),
        ...pick(item, ASSIGNED_AGENTS_COUNT_FIELDS),
      }));
    } else if (withPackagePolicies && request.query.format === inputsFormat.Simplified) {
      items.map((item) => {
        if (isEmpty(item.package_policies)) {
          return item;
        }
        return {
          ...item,
          package_policies: item.package_policies!.map((packagePolicy) =>
            packagePolicyToSimplifiedPackagePolicy(packagePolicy)
          ),
        };
      });
    }

    const body: BulkGetAgentPoliciesResponse = {
      items,
    };

    return response.ok({ body });
  } catch (error) {
    if (error instanceof AgentPolicyNotFoundError) {
      return response.notFound({
        body: {
          message: error.message,
        },
      });
    }

    throw error;
  }
};

export const getOneAgentPolicyHandler: FleetRequestHandler<
  TypeOf<typeof GetOneAgentPolicyRequestSchema.params>,
  TypeOf<typeof GetOneAgentPolicyRequestSchema.query>
> = async (context, request, response) => {
  const [coreContext, fleetContext] = await Promise.all([context.core, context.fleet]);
  const soClient = coreContext.savedObjects.client;

  // Version-specific policy ids (e.g. policy1#9.3) are not saved objects; resolve to base policy
  const resolvedPolicyId = removeVersionSuffixFromPolicyId(request.params.agentPolicyId);
  const agentPolicy = await agentPolicyService.get(soClient, resolvedPolicyId);
  if (agentPolicy) {
    if (fleetContext.authz.fleet.readAgents) {
      await populateAssignedAgentsCount(fleetContext.agentClient.asCurrentUser, [agentPolicy]);
    }
    let item: any = agentPolicy;
    if (!fleetContext.authz.fleet.readAgentPolicies) {
      item = sanitizeItemForReadAgentOnly(agentPolicy);
    } else if (
      request.query.format === inputsFormat.Simplified &&
      !isEmpty(agentPolicy.package_policies)
    ) {
      item = {
        ...agentPolicy,
        package_policies: agentPolicy.package_policies!.map((packagePolicy) =>
          packagePolicyToSimplifiedPackagePolicy(packagePolicy)
        ),
      };
    }
    const body: GetOneAgentPolicyResponse = {
      item,
    };
    return response.ok({
      body,
    });
  } else {
    return response.customError({
      statusCode: 404,
      body: { message: 'Agent policy not found' },
    });
  }
};

export const getAutoUpgradeAgentsStatusHandler: FleetRequestHandler<
  TypeOf<typeof GetAutoUpgradeAgentsStatusRequestSchema.params>,
  undefined
> = async (context, request, response) => {
  const [_, fleetContext] = await Promise.all([context.core, context.fleet]);

  const agentClient = fleetContext.agentClient.asCurrentUser;

  if (!licenseService.isEnterprise()) {
    throw new FleetUnauthorizedError(
      'Auto-upgrade agents feature requires at least Enterprise license'
    );
  }

  const body = await getAutoUpgradeAgentsStatus(agentClient, request.params.agentPolicyId);
  return response.ok({
    body,
  });
};

export const createAgentPolicyHandler: FleetRequestHandler<
  undefined,
  TypeOf<typeof CreateAgentPolicyRequestSchema.query>,
  TypeOf<typeof CreateAgentPolicyRequestSchema.body>
> = async (context, request, response) => {
  const coreContext = await context.core;
  const fleetContext = await context.fleet;
  const soClient = fleetContext.internalSoClient;
  const esClient = coreContext.elasticsearch.client.asInternalUser;
  const user = appContextService.getSecurityCore().authc.getCurrentUser(request) || undefined;
  const withSysMonitoring = request.query.sys_monitoring ?? false;
  const monitoringEnabled = request.body.monitoring_enabled;
  const logger = appContextService.getLogger().get('httpCreateAgentPolicyHandler');

  const { has_fleet_server: hasFleetServer, force, ...newPolicy } = request.body;
  const spaceId = fleetContext.spaceId;
  const { space_ids: spaceIds } = request.body;

  logger.debug(`Creating agent policy [${newPolicy.name}]`);

  try {
    // Also covers the create-with-package-policies route, which delegates here with the same body.
    assertCanSetGatedOverrides(request, request.body.overrides);

    let authorizedSpaces: string[] | undefined;
    if (spaceIds?.length) {
      logger.debug(`Checking privileges for spaces [${spaceIds.join(', ')}] `);

      authorizedSpaces = await getAuthorizedSpacesWithAgentPoliciesAllPrivileges(request, context);
      for (const requestedSpaceId of spaceIds) {
        if (!authorizedSpaces.includes(requestedSpaceId)) {
          throw new FleetError(
            `Not enough permissions to create policies in space ${requestedSpaceId}`
          );
        }
      }
    }

    // The cheap `supports_agentless` detection runs regardless of the flag so
    // legacy agentless usage is measurable (deprecation warn) before the flag is
    // flipped fleet-wide — the flip is what starts rejecting these callers.
    if (request.body.supports_agentless) {
      if (appContextService.getExperimentalFeatures().disableAgentlessLegacyAPI) {
        throw new FleetError('To create managed integrations, use the managed integrations API.');
      }
      logLegacyAgentlessWriteDeprecation('create agent policy');
    }

    const agentPolicy = await createAgentPolicyWithPackages({
      soClient,
      esClient,
      agentPolicyService,
      newPolicy,
      hasFleetServer,
      withSysMonitoring,
      monitoringEnabled,
      spaceId,
      user,
      request,
      force,
    });

    const body: CreateAgentPolicyResponse = {
      item: agentPolicy,
    };
    // Update spaces if there is more than one space ID assigned to that policy or if there the space that policy is created is different than the current space
    if (
      spaceIds &&
      authorizedSpaces &&
      (spaceIds.length > 1 || (spaceIds.length === 0 && spaceIds[0]) !== spaceId)
    ) {
      await updateAgentPolicySpaces({
        agentPolicy: {
          ...agentPolicy,
          space_ids: spaceIds,
        },
        currentSpaceId: spaceId,
        authorizedSpaces,
        options: { force },
      });
    }

    return response.ok({
      body,
    });
  } catch (error) {
    if (error.statusCode) {
      return response.customError({
        statusCode: error.statusCode,
        body: { message: error.message },
      });
    }
    throw error;
  }
};

export const createAgentAndPackagePoliciesHandler: FleetRequestHandler<
  undefined,
  TypeOf<typeof CreateAgentAndPackagePolicyRequestSchema.query>,
  TypeOf<typeof CreateAgentAndPackagePolicyRequestSchema.body>
> = async (context, request, response) => {
  const coreContext = await context.core;
  const logger = appContextService.getLogger().get('httpCreateAgentAndPackagePoliciesHandler');
  logger.debug('Creating agent and package policies');

  // Try to create the agent policy
  const { package_policies: packagePolicies, ...agentPolicyWithoutPackagePolicies } = request.body;
  const agentPolicyRequest = {
    ...request,
    body: agentPolicyWithoutPackagePolicies,
    query: request.query satisfies CreateAgentPolicyRequest['query'],
  };
  const agentPolicyResult = await createAgentPolicyHandler(context, agentPolicyRequest, response);
  const createdAgentPolicy: CreateAgentPolicyResponse['item'] = agentPolicyResult.options.body.item;
  const createdPackagePolicyIds = [];

  if (agentPolicyRequest.body.id && agentPolicyRequest.body.id !== createdAgentPolicy.id) {
    logger.warn(
      `Agent policy created with id ${createdAgentPolicy.id} instead of requested id ${agentPolicyRequest.body.id}`
    );
  }

  // Try to create the package policies
  try {
    for (const packagePolicy of packagePolicies) {
      // Extract the original agent policy ID from the request in order to replace it with the created agent policy ID
      const {
        policy_id: agentPolicyId,
        policy_ids: agentPolicyIds,
        ...restOfPackagePolicy
      } = packagePolicy;

      // Warn if the requested agent policy ID does not match the created agent policy ID
      if (agentPolicyId && agentPolicyId !== createdAgentPolicy.id) {
        logger.warn(
          `Creating package policy with agent policy ID ${createdAgentPolicy.id} instead of requested id ${agentPolicyId}`
        );
      }
      if (
        agentPolicyIds &&
        agentPolicyIds.length > 0 &&
        (!agentPolicyIds.includes(createdAgentPolicy.id) || agentPolicyIds.length > 1)
      ) {
        logger.warn(
          `Creating package policy with agent policy ID ${
            createdAgentPolicy.id
          } instead of requested id(s) ${agentPolicyIds.join(',')}`
        );
      }

      const packagePolicyRequest = {
        ...request,
        body: {
          ...restOfPackagePolicy,
          policy_ids: [createdAgentPolicy.id],
        },
        query: request.query satisfies CreatePackagePolicyRequest['query'],
      };
      const packagePolicyResult = await createPackagePolicyHandler(
        context,
        packagePolicyRequest,
        response
      );
      createdPackagePolicyIds.push(packagePolicyResult.options.body.item.id);
    }

    // Return the created agent policy with full package policy details
    return getOneAgentPolicyHandler(
      context,
      {
        ...request,
        body: {},
        params: { agentPolicyId: createdAgentPolicy.id },
      },
      response
    );
  } catch (e) {
    // If there is an error creating package policies, delete any created package policy
    // and the parent agent policy
    if (createdPackagePolicyIds.length > 0) {
      await packagePolicyService.delete(
        coreContext.savedObjects.client,
        coreContext.elasticsearch.client.asInternalUser,
        createdPackagePolicyIds,
        {
          force: true,
          skipUnassignFromAgentPolicies: true,
        }
      );
    }
    if (createdAgentPolicy) {
      await agentPolicyService.delete(
        coreContext.savedObjects.client,
        coreContext.elasticsearch.client.asInternalUser,
        createdAgentPolicy.id,
        {
          force: true,
        }
      );
    }

    // Rethrow
    throw e;
  }
};

const _updateAgentPolicyHandler: FleetRequestHandler<
  TypeOf<typeof UpdateAgentPolicyRequestSchema.params>,
  TypeOf<typeof UpdateAgentPolicyRequestSchema.query>,
  TypeOf<typeof UpdateAgentPolicyRequestSchema.body>
> = async (context, request, response) => {
  const logger = appContextService.getLogger().get('httpUpdateAgentPolicyHandler');
  const coreContext = await context.core;
  const fleetContext = await context.fleet;
  const esClient = coreContext.elasticsearch.client.asInternalUser;
  const user = appContextService.getSecurityCore().authc.getCurrentUser(request) || undefined;
  const { force, bumpRevision, id: bodyId, ...data } = request.body;

  // The agent policy id is immutable: reject a body id that differs from the path id and never
  // persist it, so it cannot end up in the saved object attributes.
  if (bodyId !== undefined && bodyId !== request.params.agentPolicyId) {
    return response.badRequest({
      body: {
        message: `Cannot change agent policy ID: body id does not match path agentPolicyId "${request.params.agentPolicyId}"`,
      },
    });
  }

  const spaceIds = data.space_ids;
  let spaceId = fleetContext.spaceId;

  logger.debug(`updating policy [${request.params.agentPolicyId}] in space [${spaceId}]`);

  try {
    assertCanSetGatedOverrides(request, data.overrides);

    const authzFleetAgentsAll = fleetContext.authz.fleet.allAgents;

    const requestSpaceId = spaceId;

    // Validate before any side effect: the space update below is applied immediately, so rejecting
    // after it would report an error while the space change has already been persisted.
    const existingAgentPolicy = await agentPolicyService.get(
      appContextService.getInternalUserSOClientForSpaceId(requestSpaceId),
      request.params.agentPolicyId,
      false
    );
    if (existingAgentPolicy?.supports_agentless || data.supports_agentless) {
      throw new FleetError('To update managed integrations, use the managed integrations API.');
    }

    if (spaceIds?.length) {
      const authorizedSpaces = await getAuthorizedSpacesWithAgentPoliciesAllPrivileges(
        request,
        context
      );
      await updateAgentPolicySpaces({
        agentPolicy: { ...data, id: request.params.agentPolicyId },
        currentSpaceId: spaceId,
        authorizedSpaces,
        options: { force },
      });

      spaceId = spaceIds[0];

      logger.debug(
        `spaceId now set to [${spaceId}] for updating agent policy [${request.params.agentPolicyId}]`
      );
    }

    const agentPolicy = await agentPolicyService.update(
      appContextService.getInternalUserSOClientForSpaceId(spaceId),
      esClient,
      request.params.agentPolicyId,
      data,
      {
        force,
        bumpRevision,
        user,
        spaceId,
        requestSpaceId,
        isRequiredVersionsAuthorized: authzFleetAgentsAll,
        // The UI reads the policy back by ID after a save
        skipRefreshWait: true,
      }
    );

    let item: any = agentPolicy;
    if (
      request.query.format === inputsFormat.Simplified &&
      !isEmpty(agentPolicy.package_policies)
    ) {
      item = {
        ...agentPolicy,
        package_policies: agentPolicy.package_policies!.map((packagePolicy) =>
          packagePolicyToSimplifiedPackagePolicy(packagePolicy)
        ),
      };
    }

    const body: UpdateAgentPolicyResponse = { item };
    return response.ok({
      body,
    });
  } catch (error) {
    if (error.statusCode) {
      return response.customError({
        statusCode: error.statusCode,
        body: { message: error.message },
      });
    }
    throw error;
  }
};

// One cache session for the whole save, so each package's info is read once
export const updateAgentPolicyHandler: FleetRequestHandler<
  TypeOf<typeof UpdateAgentPolicyRequestSchema.params>,
  TypeOf<typeof UpdateAgentPolicyRequestSchema.query>,
  TypeOf<typeof UpdateAgentPolicyRequestSchema.body>
> = (context, request, response) =>
  runWithCache(async () => _updateAgentPolicyHandler(context, request, response));

export const copyAgentPolicyHandler: RequestHandler<
  TypeOf<typeof CopyAgentPolicyRequestSchema.params>,
  TypeOf<typeof CopyAgentPolicyRequestSchema.query>,
  TypeOf<typeof CopyAgentPolicyRequestSchema.body>
> = async (context, request, response) => {
  const coreContext = await context.core;
  const soClient = coreContext.savedObjects.client;
  const esClient = coreContext.elasticsearch.client.asInternalUser;
  const user = appContextService.getSecurityCore().authc.getCurrentUser(request) || undefined;
  try {
    if (appContextService.getExperimentalFeatures().disableAgentlessLegacyAPI) {
      const sourceAgentPolicy = await agentPolicyService.get(
        soClient,
        request.params.agentPolicyId,
        false
      );
      // A missing source falls through to `copy`, which reports the not-found error.
      if (sourceAgentPolicy?.supports_agentless) {
        throw new FleetError(
          `Managed integrations cannot be copied. To create a managed integration, use the managed integrations API. Offending ID: ${request.params.agentPolicyId}.`
        );
      }
    }

    const agentPolicy = await agentPolicyService.copy(
      soClient,
      esClient,
      request.params.agentPolicyId,
      request.body,
      { user }
    );

    let item: any = agentPolicy;
    if (
      request.query.format === inputsFormat.Simplified &&
      !isEmpty(agentPolicy.package_policies)
    ) {
      item = {
        ...agentPolicy,
        package_policies: agentPolicy.package_policies!.map((packagePolicy) =>
          packagePolicyToSimplifiedPackagePolicy(packagePolicy)
        ),
      };
    }

    const body: CopyAgentPolicyResponse = { item };
    return response.ok({
      body,
    });
  } catch (error) {
    throw error;
  }
};

export const deleteAgentPoliciesHandler: RequestHandler<
  unknown,
  unknown,
  TypeOf<typeof DeleteAgentPolicyRequestSchema.body>
> = async (context, request, response) => {
  const coreContext = await context.core;
  const soClient = coreContext.savedObjects.client;
  const esClient = coreContext.elasticsearch.client.asInternalUser;
  const user = appContextService.getSecurityCore().authc.getCurrentUser(request) || undefined;

  // agentless policies are managed by Elastic; `force` is the escape hatch
  if (!request.body.force) {
    const agentPolicy = await agentPolicyService.get(soClient, request.body.agentPolicyId, false);
    if (agentPolicy?.supports_agentless) {
      throw new FleetError('To delete managed integrations, use the managed integrations API.');
    }
  }

  // Deleting the agent policy deletes or detaches its package policies, which those managed by a
  // cloud onboarding instance only allow from the onboarding flow. `force` does not bypass this.
  const packagePolicies = await packagePolicyService.findAllForAgentPolicy(
    soClient,
    request.body.agentPolicyId
  );
  assertOnboardingAccess(packagePolicies, undefined);

  const body: DeleteAgentPolicyResponse = await agentPolicyService.delete(
    soClient,
    esClient,
    request.body.agentPolicyId,
    { user, force: request.body.force }
  );
  return response.ok({
    body,
  });
};

async function assertPolicyInSpace(
  soClient: SavedObjectsClientContract,
  agentPolicyId: string
): Promise<void> {
  const basePolicyId = removeVersionSuffixFromPolicyId(agentPolicyId);
  try {
    await agentPolicyService.get(soClient, basePolicyId, false);
  } catch (err) {
    if (SavedObjectsErrorHelpers.isNotFoundError(err)) {
      throw new AgentPolicyNotFoundError(`Agent policy ${basePolicyId} not found`);
    }
    throw err;
  }
}

export const getFullAgentPolicy: FleetRequestHandler<
  TypeOf<typeof GetFullAgentPolicyRequestSchema.params>,
  TypeOf<typeof GetFullAgentPolicyRequestSchema.query>
> = async (context, request, response) => {
  const fleetContext = await context.fleet;
  const soClient = fleetContext.internalSoClient;
  const { agentPolicyId } = request.params;

  if (request.query.revision && (request.query.kubernetes || request.query.standalone)) {
    return response.customError({
      statusCode: 400,
      body: { message: 'revision cannot be used with kubernetes or standalone flags' },
    });
  }

  const canReadSettings = fleetContext.authz.fleet.readSettings;

  if (request.query.revision) {
    try {
      const coreContext = await context.core;
      const esClient = coreContext.elasticsearch.client.asInternalUser;
      await assertPolicyInSpace(soClient, agentPolicyId);
      const fleetServerPolicy = await agentPolicyService.getFleetServerPolicy(
        esClient,
        agentPolicyId,
        request.query.revision
      );
      if (!fleetServerPolicy) {
        return response.customError({
          statusCode: 404,
          body: { message: 'Agent policy not found' },
        });
      }
      const item = fleetServerPolicy.data as unknown as FullAgentPolicy;
      let redactedItem = item;
      if (!canReadSettings) {
        const { items: proxies } = await listFleetProxies(soClient);
        const proxyUrlsWithCertKey = new Set(
          proxies.filter((p) => p.certificate_key).map((p) => p.url)
        );
        redactedItem = redactProxySecretsFromPolicy(item, proxyUrlsWithCertKey);
      }
      const body: GetFullAgentPolicyResponse = { item: redactedItem };
      return response.ok({ body });
    } catch (error) {
      return defaultFleetErrorHandler({ error, response });
    }
  }

  if (request.query.kubernetes === true) {
    const agentVersion =
      await fleetContext.agentClient.asInternalUser.getLatestAgentAvailableDockerImageVersion();
    const fullAgentConfigMap = await agentPolicyService.getFullAgentConfigMap(
      soClient,
      agentPolicyId,
      agentVersion,
      { standalone: request.query.standalone === true, redactSecrets: !canReadSettings }
    );
    if (fullAgentConfigMap) {
      const body: GetFullAgentConfigMapResponse = {
        item: fullAgentConfigMap,
      };
      return response.ok({
        body,
      });
    } else {
      return response.customError({
        statusCode: 404,
        body: { message: 'Agent config map not found' },
      });
    }
  } else {
    const fullAgentPolicy = await agentPolicyService.getFullAgentPolicy(soClient, agentPolicyId, {
      standalone: request.query.standalone === true,
      redactSecrets: !canReadSettings,
    });
    if (fullAgentPolicy) {
      const body: GetFullAgentPolicyResponse = {
        item: fullAgentPolicy,
      };
      return response.ok({
        body,
      });
    } else {
      return response.customError({
        statusCode: 404,
        body: { message: 'Agent policy not found' },
      });
    }
  }
};

export const downloadFullAgentPolicy: FleetRequestHandler<
  TypeOf<typeof GetFullAgentPolicyRequestSchema.params>,
  TypeOf<typeof GetFullAgentPolicyRequestSchema.query>
> = async (context, request, response) => {
  const fleetContext = await context.fleet;
  const soClient = fleetContext.internalSoClient;
  const {
    params: { agentPolicyId },
  } = request;

  if (request.query.revision && (request.query.kubernetes || request.query.standalone)) {
    return response.customError({
      statusCode: 400,
      body: { message: 'revision cannot be used with kubernetes or standalone flags' },
    });
  }

  const canReadSettings = fleetContext.authz.fleet.readSettings;

  if (request.query.revision) {
    try {
      const coreContext = await context.core;
      const esClient = coreContext.elasticsearch.client.asInternalUser;
      await assertPolicyInSpace(soClient, agentPolicyId);
      const fleetServerPolicy = await agentPolicyService.getFleetServerPolicy(
        esClient,
        agentPolicyId,
        request.query.revision
      );
      if (!fleetServerPolicy) {
        return response.customError({
          statusCode: 404,
          body: { message: 'Agent policy not found' },
        });
      }
      const storedPolicy = fleetServerPolicy.data as unknown as FullAgentPolicy;
      let policyToSerialize = storedPolicy;
      if (!canReadSettings) {
        const { items: proxies } = await listFleetProxies(soClient);
        const proxyUrlsWithCertKey = new Set(
          proxies.filter((p) => p.certificate_key).map((p) => p.url)
        );
        policyToSerialize = redactProxySecretsFromPolicy(storedPolicy, proxyUrlsWithCertKey);
      }
      const body = fullAgentPolicyToYaml(policyToSerialize, yaml);
      const headers: ResponseHeaders = {
        'content-type': 'text/x-yaml',
        'content-disposition': `attachment; filename="elastic-agent.yml"`,
      };
      return response.ok({ body, headers });
    } catch (error) {
      return defaultFleetErrorHandler({ error, response });
    }
  }

  if (request.query.kubernetes === true) {
    const agentVersion =
      await fleetContext.agentClient.asInternalUser.getLatestAgentAvailableDockerImageVersion();
    const fullAgentConfigMap = await agentPolicyService.getFullAgentConfigMap(
      soClient,
      agentPolicyId,
      agentVersion,
      { standalone: request.query.standalone === true, redactSecrets: !canReadSettings }
    );
    if (!fullAgentConfigMap) {
      return response.customError({
        statusCode: 404,
        body: { message: 'Agent config map not found' },
      });
    }
    const body = fullAgentConfigMap;
    const headers: ResponseHeaders = {
      'content-type': 'text/x-yaml',
      'content-disposition': `attachment; filename="elastic-agent-standalone-kubernetes.yml"`,
    };
    return response.ok({
      body,
      headers,
    });
  } else {
    const fullAgentPolicy = await agentPolicyService.getFullAgentPolicy(soClient, agentPolicyId, {
      standalone: request.query.standalone === true,
      redactSecrets: !canReadSettings,
    });
    if (!fullAgentPolicy) {
      return response.customError({
        statusCode: 404,
        body: { message: 'Agent policy not found' },
      });
    }
    const body = fullAgentPolicyToYaml(fullAgentPolicy, yaml);
    const headers: ResponseHeaders = {
      'content-type': 'text/x-yaml',
      'content-disposition': `attachment; filename="elastic-agent.yml"`,
    };
    return response.ok({
      body,
      headers,
    });
  }
};

export const getK8sManifest: FleetRequestHandler<
  undefined,
  TypeOf<typeof GetK8sManifestRequestSchema.query>
> = async (context, request, response) => {
  const fleetServer = request.query.fleetServer ?? '';
  const token = request.query.enrolToken ?? '';

  const agentVersion = await getLatestAgentAvailableDockerImageVersion();

  const fullAgentManifest = await agentPolicyService.getFullAgentManifest(
    fleetServer,
    token,
    agentVersion
  );
  if (fullAgentManifest) {
    const body: GetFullAgentManifestResponse = {
      item: fullAgentManifest,
    };
    return response.ok({
      body,
    });
  } else {
    return response.customError({
      statusCode: 404,
      body: { message: 'Agent manifest not found' },
    });
  }
};

export const downloadK8sManifest: FleetRequestHandler<
  undefined,
  TypeOf<typeof GetK8sManifestRequestSchema.query>
> = async (context, request, response) => {
  const fleetServer = request.query.fleetServer ?? '';
  const token = request.query.enrolToken ?? '';
  const agentVersion = await getLatestAgentAvailableDockerImageVersion();
  const fullAgentManifest = await agentPolicyService.getFullAgentManifest(
    fleetServer,
    token,
    agentVersion
  );
  if (fullAgentManifest) {
    const body = fullAgentManifest;
    const headers: ResponseHeaders = {
      'content-type': 'text/x-yaml',
      'content-disposition': `attachment; filename="elastic-agent-managed-kubernetes.yml"`,
    };
    return response.ok({
      body,
      headers,
    });
  } else {
    return response.customError({
      statusCode: 404,
      body: { message: 'Agent manifest not found' },
    });
  }
};

export const GetAgentPolicyOutputsHandler: FleetRequestHandler<
  TypeOf<typeof GetAgentPolicyOutputsRequestSchema.params>,
  undefined
> = async (context, request, response) => {
  const coreContext = await context.core;
  const soClient = coreContext.savedObjects.client;
  const resolvedPolicyId = removeVersionSuffixFromPolicyId(request.params.agentPolicyId);
  const agentPolicy = await agentPolicyService.get(soClient, resolvedPolicyId);

  if (!agentPolicy) {
    return response.customError({
      statusCode: 404,
      body: { message: 'Agent policy not found' },
    });
  }
  const outputs = await agentPolicyService.getAllOutputsForPolicy(agentPolicy);

  const body: GetAgentPolicyOutputsResponse = {
    item: outputs,
  };
  return response.ok({
    body,
  });
};

export const GetListAgentPolicyOutputsHandler: FleetRequestHandler<
  undefined,
  undefined,
  TypeOf<typeof GetListAgentPolicyOutputsRequestSchema.body>
> = async (context, request, response) => {
  const coreContext = await context.core;
  const soClient = coreContext.savedObjects.client;
  const ids = deduplicateIds(request.body.ids);

  if (!ids) {
    return response.ok({
      body: { items: [] },
    });
  }
  const agentPolicies = await agentPolicyService.getByIds(soClient, ids, {
    withPackagePolicies: true,
  });

  const outputsList = await agentPolicyService.listAllOutputsForPolicies(agentPolicies);

  const body: GetListAgentPolicyOutputsResponse = {
    items: outputsList,
  };

  return response.ok({
    body,
  });
};

export const getAgentPoliciesPackagePoliciesSummaryHandler: FleetRequestHandler<
  undefined,
  undefined,
  TypeOf<typeof GetAgentPoliciesPackagePoliciesSummaryRequestSchema.body>
> = async (context, request, response) => {
  const coreContext = await context.core;
  const ids = deduplicateIds(request.body.ids);

  const summaries = await packagePolicyService.getSummaryForAgentPolicies(
    coreContext.savedObjects.client,
    ids
  );

  const body: GetAgentPoliciesPackagePoliciesSummaryResponse = {
    items: Object.fromEntries(summaries),
  };

  return response.ok({ body });
};

export const RunAgentPolicyRevisionsCleanupTaskHandler: FleetRequestHandler<
  undefined,
  undefined,
  TypeOf<typeof RunAgentPolicyRevisionsCleanupTaskRequestSchema.body>
> = async (context, request, response) => {
  const coreContext = await context.core;
  const esClient = coreContext.elasticsearch.client.asInternalUser;
  const logger = appContextService.getLogger().get('httpRunAgentPolicyRevisionsCleanupTaskHandler');
  const kbnConfig = appContextService.getConfig()?.fleetPolicyRevisionsCleanup;

  const config = {
    maxRevisions: kbnConfig?.maxRevisions,
    maxPolicies: kbnConfig?.maxPoliciesPerRun,
    ...request.body,
  };

  const result = await cleanupPolicyRevisions(esClient, {
    logger,
    config,
  });

  const body: TypeOf<typeof RunAgentPolicyRevisionsCleanupTaskResponseSchema> = {
    success: true,
    totalDeletedRevisions: result?.totalDeletedRevisions ?? 0,
  };

  return response.ok({
    body,
  });
};
