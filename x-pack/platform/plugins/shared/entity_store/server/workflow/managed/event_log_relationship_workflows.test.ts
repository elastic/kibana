/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parse } from 'yaml';
import {
  ENTITY_RELATIONSHIPS_ACCESSES_ELASTIC_DEFEND_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_JAMF_PRO_WORKFLOW_ID,
  getManagedWorkflowDefinition,
} from '@kbn/workflows/managed';
import { euid, getBuiltInEntityDefinition } from '../../../common/euid_helpers';
import { getEuidSourceFields } from '../../../common/domain/euid';
import { ESQL_QUERY_STEP_ID } from '../../../common/workflow/steps/esql_query';

interface WorkflowStep {
  name: string;
  type?: string;
  with?: Record<string, unknown>;
  steps?: WorkflowStep[];
  else?: WorkflowStep[];
  'on-failure'?: Record<string, unknown>;
}

interface Workflow {
  consts: {
    lookback_window: string;
    actor_sources: Array<Record<string, { terms: { field: string; missing_bucket: boolean } }>>;
    source_filter: Record<string, unknown>;
  };
  steps: WorkflowStep[];
}

/** What sets one workflow apart; everything else the tests expect is the same for all of them. */
interface WorkflowCase {
  id: string;
  file: string;
  index: string;
  /** The search filters that narrow the events to the ones the targets query reads. */
  eventFilters: Array<Record<string, unknown>>;
  /** The WHERE of the targets query, which reads the fields of the events. */
  eventWhere: string;
  /** How the targets query groups the hosts of a user, once both entity ids are derived. */
  aggregation: string;
  /** The relationship types the workflow writes, in the order the targets query returns them. */
  relationships: string[];
}

const WORKFLOWS: WorkflowCase[] = [
  {
    id: ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_JAMF_PRO_WORKFLOW_ID,
    file: 'communicates_with_jamf_pro.yaml',
    index: 'logs-jamf_pro.events-{{ workflow.spaceId }}',
    eventFilters: [{ term: { 'event.action': 'UserLogin' } }],
    eventWhere: `event.action == "UserLogin"
    AND user.name IS NOT NULL`,
    aggregation: `| STATS communicates_with = VALUES(targetEntityId) BY actorUserId`,
    relationships: ['communicates_with'],
  },
  {
    id: ENTITY_RELATIONSHIPS_ACCESSES_ELASTIC_DEFEND_WORKFLOW_ID,
    file: 'accesses_elastic_defend.yaml',
    index: 'logs-endpoint.events.security-{{ workflow.spaceId }}',
    eventFilters: [
      { term: { 'event.action': 'log_on' } },
      { term: { 'event.outcome': 'success' } },
    ],
    eventWhere: `event.action == "log_on"
    AND process.Ext.session_info.logon_type IN ("RemoteInteractive", "Interactive", "Network")
    AND event.outcome == "success"`,
    aggregation: `| STATS access_count = COUNT(*) BY actorUserId, targetEntityId
| EVAL access_type = CASE(
    access_count >= {{ consts.frequent_access_threshold }}, "accesses_frequently",
    "accesses_infrequently"
  )
| STATS targets = VALUES(targetEntityId) BY access_type, actorUserId
| STATS
    accesses_frequently = VALUES(targets) WHERE access_type == "accesses_frequently",
    accesses_infrequently = VALUES(targets) WHERE access_type == "accesses_infrequently"
  BY actorUserId`,
    relationships: ['accesses_frequently', 'accesses_infrequently'],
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

const collapseWhitespace = (value: string): string => value.replace(/\s+/g, ' ').trim();

/**
 * The workflows that read a user and a host from the same event. Their targets query leaves the
 * entity ids to the Entity Store step, but they hold the fields and the filter of their page query
 * as text, which cannot call the Entity Store helpers. These tests fail when those helpers change;
 * the fix is to copy the expected value into the workflow's file.
 */
describe.each(WORKFLOWS)(
  'relationship workflow $file',
  ({ id, index, eventFilters, eventWhere, aggregation, relationships }) => {
    const definition = getManagedWorkflowDefinition(id);
    if (!definition || !('yamlTemplate' in definition) || !definition.yamlTemplate) {
      throw new Error(`Workflow "${id}" is not a registered yaml template`);
    }
    const workflow: Workflow = parse(
      definition.yamlTemplate({ serviceAccountId: 'kibana/entity_store_maintainers' })
    );
    const userDefinition = getBuiltInEntityDefinition('user');
    const hostDefinition = getBuiltInEntityDefinition('host');

    const getStepInput = (name: string): Record<string, unknown> => {
      const step = findStep(workflow.steps, name);
      if (!step?.with) {
        throw new Error(`The workflow has no "${name}" step with an input`);
      }
      return step.with;
    };

    it('pages over the fields the user entity id is derived from', () => {
      const fields = workflow.consts.actor_sources.map((source) => Object.values(source)[0]);

      expect(fields).toEqual(
        getEuidSourceFields(userDefinition).requiresOneOf.map((field) => ({
          terms: { field, missing_bucket: true },
        }))
      );
    });

    it('names each page source after its field, without dots', () => {
      const names = workflow.consts.actor_sources.map((source) => Object.keys(source)[0]);

      expect(names).toEqual(
        getEuidSourceFields(userDefinition).requiresOneOf.map((field) => field.replaceAll('.', '_'))
      );
    });

    it('reads the events that carry a user and a host entity id', () => {
      expect(workflow.consts.source_filter).toEqual({
        bool: {
          filter: [
            euid.dsl.getEuidDocumentsContainsIdFilter(userDefinition),
            euid.dsl.getEuidDocumentsContainsIdFilter(hostDefinition),
            ...eventFilters,
          ],
        },
      });
    });

    it('pages over those events within the lookback window', () => {
      const { index: searchedIndex, query } = getStepInput('query_actors');

      expect(searchedIndex).toBe(index);
      expect(query).toEqual({
        bool: {
          filter: [
            { range: { '@timestamp': { gte: '{{ consts.lookback_window }}', lt: 'now' } } },
            '${{ consts.source_filter }}',
          ],
        },
      });
    });

    it('probes with the query it pages with, and pages only when the probe found an event', () => {
      const probe = findStep(workflow.steps, 'probe');
      const hasSource = findStep(workflow.steps, 'has_source');

      expect(probe?.with).toEqual({
        index,
        ignore_unavailable: true,
        size: 0,
        terminate_after: 1,
        track_total_hits: 1,
        query: getStepInput('query_actors').query,
      });
      // Nothing is cleared after the probe, so a probe that fails is reported instead of ignored.
      expect(probe?.['on-failure']).toBeUndefined();
      expect(hasSource?.steps?.map(({ name }) => name)).toEqual(['pages']);
      expect(hasSource?.else?.map(({ name, with: input }) => ({ name, input }))).toEqual([
        {
          name: 'nothing_to_read',
          input: {
            has_more: false,
            index_missing: '${{ steps.probe.output._shards.total == 0 }}',
          },
        },
      ]);
    });

    it('filters the targets query to the fields of the page', () => {
      const { filter } = getStepInput('query_targets');

      expect(filter).toMatchObject({
        bool: {
          filter: [
            { range: { '@timestamp': { gte: '{{ consts.lookback_window }}', lt: 'now' } } },
            {
              bool: {
                should: workflow.consts.actor_sources.map((source) => {
                  const [[name, { terms }]] = Object.entries(source);
                  return {
                    terms: {
                      [terms.field]: `\${{ steps.query_actors.output.aggregations.actors.buckets | map: "key" | map: "${name}" | compact | uniq }}`,
                    },
                  };
                }),
                minimum_should_match: 1,
              },
            },
          ],
        },
      });
    });

    it('leaves the user and host entity ids of the targets query to the Entity Store', () => {
      const step = findStep(workflow.steps, 'query_targets');

      expect(step?.type).toBe(ESQL_QUERY_STEP_ID);
      expect(step?.with?.entity_ids).toEqual([
        { entity_type: 'user', column: 'actorUserId' },
        { entity_type: 'host', column: 'targetEntityId', expand: true },
      ]);
    });

    it('reads the events and groups the hosts of each user around the entity ids', () => {
      const { source, commands } = getStepInput('query_targets');

      expect(collapseWhitespace(String(source))).toBe(
        collapseWhitespace(`FROM ${index}
| WHERE ${eventWhere}`)
      );
      expect(collapseWhitespace(String(commands))).toBe(
        collapseWhitespace(`${aggregation}
| LIMIT {{ consts.page_size }}
| KEEP actorUserId, ${relationships.join(', ')}`)
      );
    });

    it('reads each relationship from its column of the targets query', () => {
      expect(getStepInput('query_targets').commands).toContain(
        `| KEEP actorUserId, ${relationships.join(', ')}`
      );
      expect(getStepInput('update')).toMatchObject({
        columns: '${{ steps.query_targets.output.columns }}',
        values: '${{ steps.query_targets.output.values }}',
      });
    });
  }
);
