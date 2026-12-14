/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parse } from 'yaml';
import {
  ENTITY_RELATIONSHIPS_ADMINISTERS_ACTIVE_DIRECTORY_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_OWNS_OKTA_WORKFLOW_ID,
  getManagedWorkflowDefinition,
} from '@kbn/workflows/managed';
import { ENTITY_LATEST, getEntitiesAlias } from '../../../common/domain/entity_index';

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
    maintainer_id: string;
    integration_id: string;
    actor_sources: Array<Record<string, { terms: { field: string; missing_bucket: boolean } }>>;
    source_filter: Record<string, unknown>;
  };
  steps: WorkflowStep[];
}

/** What sets one workflow apart; everything else the tests expect is the same for both. */
interface WorkflowCase {
  id: string;
  file: string;
  relationship: string;
  entitySource: string;
  /** The field under the raw identifiers of the relationship that names a related host. */
  rawIdentifier: string;
}

const WORKFLOWS: WorkflowCase[] = [
  {
    id: ENTITY_RELATIONSHIPS_ADMINISTERS_ACTIVE_DIRECTORY_WORKFLOW_ID,
    file: 'administers_active_directory.yaml',
    relationship: 'administers',
    entitySource: 'entityanalytics_ad',
    rawIdentifier: 'host.name',
  },
  {
    id: ENTITY_RELATIONSHIPS_OWNS_OKTA_WORKFLOW_ID,
    file: 'owns_okta.yaml',
    relationship: 'owns',
    entitySource: 'entityanalytics_okta',
    rawIdentifier: 'host.id',
  },
];

const INDEX = getEntitiesAlias(ENTITY_LATEST, '{{ workflow.spaceId }}');
const LAST_RUN_STARTED_AT = '{{ steps.last_run.output.last_success.started_at }}';

const flattenSteps = (steps: WorkflowStep[]): WorkflowStep[] =>
  steps.flatMap((step) => [
    step,
    ...flattenSteps(step.steps ?? []),
    ...flattenSteps(step.else ?? []),
  ]);

const collapseWhitespace = (value: string): string => value.replace(/\s+/g, ' ').trim();

/**
 * The workflows that read a relationship from the identifiers an entity of the store holds for
 * it. The entity is the actor, so no entity id is derived from the fields of a document.
 */
describe.each(WORKFLOWS)(
  'relationship workflow $file',
  ({ id, relationship, entitySource, rawIdentifier }) => {
    const definition = getManagedWorkflowDefinition(id);
    if (!definition || !('yamlTemplate' in definition) || !definition.yamlTemplate) {
      throw new Error(`Workflow "${id}" is not a registered yaml template`);
    }
    const workflow: Workflow = parse(
      definition.yamlTemplate({ serviceAccountId: 'kibana/entity_store_maintainers' })
    );
    const steps = flattenSteps(workflow.steps);
    const rawField = `entity.relationships.${relationship}.raw_identifiers.${rawIdentifier}`;

    const getStep = (name: string): WorkflowStep => {
      const step = steps.find((candidate) => candidate.name === name);
      if (!step) {
        throw new Error(`The workflow has no "${name}" step`);
      }
      return step;
    };
    const getStepInput = (name: string): Record<string, unknown> => getStep(name).with ?? {};

    it('reports its runs for the maintainer and the integration', () => {
      expect(workflow.consts.maintainer_id).toBe(relationship);
      expect(workflow.consts.integration_id).toBe(entitySource);
    });

    it('pages over the entities by their id', () => {
      expect(workflow.consts.actor_sources).toEqual([
        { entity_id: { terms: { field: 'entity.id', missing_bucket: true } } },
      ]);
    });

    it('reads the entities of the integration that name a related host', () => {
      expect(workflow.consts.source_filter).toEqual({
        bool: {
          filter: [
            {
              bool: {
                should: [
                  {
                    bool: {
                      must: [
                        { exists: { field: 'entity.id' } },
                        { bool: { must_not: { term: { 'entity.id': '' } } } },
                      ],
                    },
                  },
                ],
                minimum_should_match: 1,
              },
            },
            { term: { 'entity.source': entitySource } },
            { bool: { should: [{ exists: { field: rawField } }], minimum_should_match: 1 } },
          ],
        },
      });
    });

    it('reads every entity on the first run and the entities seen since the last run afterwards', () => {
      const { steps: firstRun = [], else: laterRuns = [] } = getStep('first_run');

      expect(firstRun.map((step) => step.with)).toEqual([{ window: { match_all: {} } }]);
      expect(laterRuns.map((step) => step.with)).toEqual([
        { window: { range: { 'entity.lifecycle.last_seen': { gt: LAST_RUN_STARTED_AT } } } },
      ]);
    });

    it('probes with the query it pages with, and pages only when the probe found an entity', () => {
      const query = {
        bool: { filter: ['${{ consts.source_filter }}', '${{ variables.window }}'] },
      };
      const { steps: whenFound = [], else: whenNotFound = [] } = getStep('has_source');

      expect(getStepInput('probe')).toEqual({
        index: INDEX,
        ignore_unavailable: true,
        size: 0,
        terminate_after: 1,
        track_total_hits: 1,
        query,
      });
      expect(getStep('probe')['on-failure']).toBeUndefined();
      expect(getStepInput('query_actors')).toMatchObject({ index: INDEX, query });
      expect(whenFound.map(({ name }) => name)).toEqual(['pages']);
      expect(whenNotFound.map(({ name, with: input }) => ({ name, input }))).toEqual([
        {
          name: 'nothing_to_read',
          input: {
            has_more: false,
            index_missing: '${{ steps.probe.output._shards.total == 0 }}',
          },
        },
      ]);
    });

    it('filters the targets query to the entities of the page', () => {
      expect(getStepInput('query_targets').filter).toEqual({
        bool: {
          filter: [
            {
              bool: {
                should: [
                  {
                    terms: {
                      'entity.id':
                        '${{ steps.query_actors.output.aggregations.actors.buckets | map: "key" | map: "entity_id" | compact | uniq }}',
                    },
                  },
                ],
                minimum_should_match: 1,
              },
            },
          ],
        },
      });
    });

    it('turns each related host an entity names into a host entity id', () => {
      expect(getStep('query_targets').type).toBe('elasticsearch.esql.query');
      expect(collapseWhitespace(String(getStepInput('query_targets').query))).toBe(
        collapseWhitespace(`SET unmapped_fields="nullify";
FROM ${INDEX}
| WHERE (${rawField} IS NOT NULL)
    AND entity.source == "${entitySource}"
{%- unless steps.last_run.output.first_run %}
    AND entity.lifecycle.last_seen > "${LAST_RUN_STARTED_AT}"
{%- endunless %}
| EVAL actorUserId = entity.id
| EVAL rawKey0 = ${rawField}
| MV_EXPAND rawKey0
| EVAL t0 = CONCAT("host:", rawKey0)
| EVAL targetEntityId = t0
| WHERE COALESCE(targetEntityId, "") != "" AND targetEntityId RLIKE ".+:.+"
| STATS ${relationship} = VALUES(targetEntityId) BY actorUserId
| WHERE COALESCE(actorUserId, "") != ""
| LIMIT {{ consts.page_size }}
| KEEP actorUserId, ${relationship}`)
      );
    });

    it('writes the related hosts of an entity that are in the store', () => {
      expect(getStepInput('postprocess').fields).toEqual({
        entity_id: '${{ item[0] }}',
        relationships: { [relationship]: '${{ item[1] | concat }}' },
      });
      expect(getStepInput('update')).toEqual({
        entity_source: '{{ consts.integration_id }}',
        lookback_window: '',
        validate_target_ids: true,
        records: '${{ steps.postprocess.output }}',
      });
    });
  }
);
