/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parse } from 'yaml';
import {
  ENTITY_RELATIONSHIPS_ACCESSES_AWS_CLOUDTRAIL_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_ACCESSES_CROWDSTRIKE_FDR_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_ACCESSES_ELASTIC_DEFEND_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_ACCESSES_SYSTEM_AUTH_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_ACCESSES_SYSTEM_SECURITY_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_ADMINISTERS_ACTIVE_DIRECTORY_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_AWS_CLOUDTRAIL_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_CROWDSTRIKE_FDR_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_ELASTIC_DEFEND_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_JAMF_PRO_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_SYSTEM_AUTH_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_SYSTEM_SECURITY_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_OWNS_ENTRA_ID_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_OWNS_OKTA_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_SUPERVISES_ENTRA_ID_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_SUPERVISES_GOOGLE_WORKSPACE_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_SUPERVISES_OKTA_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_SUPERVISES_SAILPOINT_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_SUPERVISES_WORKDAY_WORKFLOW_ID,
  getManagedWorkflowDefinition,
} from '@kbn/workflows/managed';
import { ENTITY_LATEST, getEntitiesAlias } from '../../../common/domain/entity_index';
import { euid, getBuiltInEntityDefinition } from '../../../common/euid_helpers';
import { getEuidSourceFields } from '../../../common/domain/euid';
import { ESQL_QUERY_STEP_ID } from '../../../common/workflow/steps/esql_query';
import { ENTITY_RELATIONSHIP_WORKFLOW_IDS } from './install_relationship_workflows';

interface WorkflowStep {
  name: string;
  type?: string;
  with?: Record<string, unknown>;
  steps?: WorkflowStep[];
  else?: WorkflowStep[];
}

interface Workflow {
  consts: {
    actor_sources: Array<Record<string, { terms: { field: string; missing_bucket: boolean } }>>;
    source_filter: { bool?: { filter?: unknown[] } };
  };
  steps: WorkflowStep[];
}

const USER = getBuiltInEntityDefinition('user');
const HOST = getBuiltInEntityDefinition('host');
const USER_ID_FIELDS = getEuidSourceFields(USER).requiresOneOf;
const USER_ID_FILTER = euid.dsl.getEuidDocumentsContainsIdFilter(USER);
const HOST_ID_FILTER = euid.dsl.getEuidDocumentsContainsIdFilter(HOST);
const LATEST_ENTITIES = getEntitiesAlias(ENTITY_LATEST, '{{ workflow.spaceId }}');

const USER_ACTOR = { entity_type: 'user', column: 'actorUserId' };
const HOST_TARGETS = { entity_type: 'host', column: 'targetEntityId', expand: true };
const USER_TARGET = { entity_type: 'user', column: 'targetEntityId', filter_documents: false };

/** What a workflow takes from the Entity Store, which its file holds as a copy. */
interface WorkflowCase {
  id: string;
  index: string;
  /** The fields the workflow pages over. */
  actorFields: string[];
  /** The filters of the Entity Store that the page query applies. */
  idFilters: unknown[];
  /** The entity ids the targets query leaves to the Entity Store step, if any. */
  entityIds?: Array<Record<string, unknown>>;
  /** Whether the step derives the ids from `user.name` and `host.id` alone. */
  hostScopedUsers?: true;
}

/** An event of an integration that names a user and the host the user acted on. */
const getEventCase = (id: string, dataStream: string): WorkflowCase => ({
  id,
  index: `logs-${dataStream}-{{ workflow.spaceId }}`,
  actorFields: USER_ID_FIELDS,
  idFilters: [USER_ID_FILTER, HOST_ID_FILTER],
  entityIds: [USER_ACTOR, HOST_TARGETS],
});

/** An event of an integration whose users exist only on the host of the event. */
const getHostScopedEventCase = (id: string, dataStream: string): WorkflowCase => ({
  id,
  index: `logs-${dataStream}-{{ workflow.spaceId }}`,
  actorFields: ['user.name'],
  idFilters: [HOST_ID_FILTER],
  entityIds: [USER_ACTOR, HOST_TARGETS],
  hostScopedUsers: true,
});

/** An entity of the store that holds the identifiers of the entities it relates to. */
const getEntityCase = (id: string): WorkflowCase => ({
  id,
  index: LATEST_ENTITIES,
  actorFields: ['entity.id'],
  idFilters: [],
});

const WORKFLOWS: WorkflowCase[] = [
  getEventCase(ENTITY_RELATIONSHIPS_ACCESSES_AWS_CLOUDTRAIL_WORKFLOW_ID, 'aws.cloudtrail'),
  getHostScopedEventCase(
    ENTITY_RELATIONSHIPS_ACCESSES_CROWDSTRIKE_FDR_WORKFLOW_ID,
    'crowdstrike.fdr'
  ),
  getEventCase(
    ENTITY_RELATIONSHIPS_ACCESSES_ELASTIC_DEFEND_WORKFLOW_ID,
    'endpoint.events.security'
  ),
  getHostScopedEventCase(ENTITY_RELATIONSHIPS_ACCESSES_SYSTEM_AUTH_WORKFLOW_ID, 'system.auth'),
  getHostScopedEventCase(
    ENTITY_RELATIONSHIPS_ACCESSES_SYSTEM_SECURITY_WORKFLOW_ID,
    'system.security'
  ),
  getEntityCase(ENTITY_RELATIONSHIPS_ADMINISTERS_ACTIVE_DIRECTORY_WORKFLOW_ID),
  {
    // The host is the one the event names as its target, so only the user is derived.
    ...getEventCase(
      ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_AWS_CLOUDTRAIL_WORKFLOW_ID,
      'aws.cloudtrail'
    ),
    idFilters: [USER_ID_FILTER],
    entityIds: [USER_ACTOR],
  },
  getHostScopedEventCase(
    ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_CROWDSTRIKE_FDR_WORKFLOW_ID,
    'crowdstrike.fdr'
  ),
  getEventCase(
    ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_ELASTIC_DEFEND_WORKFLOW_ID,
    'endpoint.events.security'
  ),
  getEventCase(ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_JAMF_PRO_WORKFLOW_ID, 'jamf_pro.events'),
  getHostScopedEventCase(
    ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_SYSTEM_AUTH_WORKFLOW_ID,
    'system.auth'
  ),
  getHostScopedEventCase(
    ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_SYSTEM_SECURITY_WORKFLOW_ID,
    'system.security'
  ),
  {
    id: ENTITY_RELATIONSHIPS_OWNS_ENTRA_ID_WORKFLOW_ID,
    index: 'logs-entityanalytics_entra_id.device-{{ workflow.spaceId }}',
    actorFields: [
      'device.registered_owners.mail',
      'device.registered_owners.id',
      'device.registered_owners.user_principal_name',
    ],
    idFilters: [],
  },
  getEntityCase(ENTITY_RELATIONSHIPS_OWNS_OKTA_WORKFLOW_ID),
  getEntityCase(ENTITY_RELATIONSHIPS_SUPERVISES_ENTRA_ID_WORKFLOW_ID),
  {
    id: ENTITY_RELATIONSHIPS_SUPERVISES_GOOGLE_WORKSPACE_WORKFLOW_ID,
    index: 'logs-google_workspace.users-{{ workflow.spaceId }}',
    actorFields: ['google_workspace.users.manager_email'],
    idFilters: [],
    entityIds: [USER_TARGET],
  },
  getEntityCase(ENTITY_RELATIONSHIPS_SUPERVISES_OKTA_WORKFLOW_ID),
  getEntityCase(ENTITY_RELATIONSHIPS_SUPERVISES_SAILPOINT_WORKFLOW_ID),
  {
    id: ENTITY_RELATIONSHIPS_SUPERVISES_WORKDAY_WORKFLOW_ID,
    index: 'logs-workday.user-{{ workflow.spaceId }}',
    actorFields: ['workday.user.Manager_Email', 'workday.user.Manager_ID'],
    idFilters: [],
    entityIds: [USER_TARGET],
  },
];

const findStep = (steps: WorkflowStep[], name: string): WorkflowStep | undefined => {
  for (const step of steps) {
    const found =
      step.name === name ? step : findStep([...(step.steps ?? []), ...(step.else ?? [])], name);
    if (found) {
      return found;
    }
  }
  return undefined;
};

/**
 * Every relationship workflow holds what it takes from the Entity Store as text: the index of the
 * latest entities, the fields and the filter a user or a host entity id is derived from. These
 * tests fail when the Entity Store changes one of them; the fix is to copy the expected value
 * into `generator/query_parts.ts` of the workflows and to generate their files again.
 */
describe('relationship workflows', () => {
  it('are all covered here', () => {
    expect(WORKFLOWS.map(({ id }) => id)).toEqual(ENTITY_RELATIONSHIP_WORKFLOW_IDS);
  });

  describe.each(WORKFLOWS)(
    '$id',
    ({ id, index, actorFields, idFilters, entityIds, hostScopedUsers }) => {
      const definition = getManagedWorkflowDefinition(id);
      if (!definition || !('yamlTemplate' in definition) || !definition.yamlTemplate) {
        throw new Error(`Workflow "${id}" is not a registered yaml template`);
      }
      const workflow: Workflow = parse(
        definition.yamlTemplate({ serviceAccountId: 'kibana/entity_store_maintainers' })
      );
      const getStep = (name: string): WorkflowStep => {
        const step = findStep(workflow.steps, name);
        if (!step?.with) {
          throw new Error(`The workflow has no "${name}" step with an input`);
        }
        return step;
      };
      const queryTargets = getStep('query_targets');

      it('reads its index in every query', () => {
        expect(getStep('probe').with?.index).toBe(index);
        expect(getStep('query_actors').with?.index).toBe(index);
        expect(String(queryTargets.with?.source ?? queryTargets.with?.query)).toContain(
          `FROM ${index}\n`
        );
      });

      it('pages over its fields, each under the name of the field without dots', () => {
        expect(workflow.consts.actor_sources).toEqual(
          actorFields.map((field) => ({
            [field.replaceAll('.', '_')]: { terms: { field, missing_bucket: true } },
          }))
        );
      });

      it('pages over the documents the Entity Store takes its entities from', () => {
        const filters = workflow.consts.source_filter.bool?.filter ?? [];
        const withEntityId = [USER_ID_FILTER, HOST_ID_FILTER].filter((filter) =>
          filters.some((candidate) => JSON.stringify(candidate) === JSON.stringify(filter))
        );

        expect(withEntityId).toEqual(idFilters);
      });

      it('leaves the entity ids of the targets query to the Entity Store', () => {
        expect(queryTargets.type).toBe(entityIds ? ESQL_QUERY_STEP_ID : 'elasticsearch.esql.query');
        expect(queryTargets.with?.entity_ids).toEqual(entityIds);
        expect(queryTargets.with?.host_scoped_users).toBe(hostScopedUsers);
      });
    }
  );
});
