/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parse } from 'yaml';
import {
  ENTITY_RELATIONSHIPS_OWNS_ENTRA_ID_WORKFLOW_ID,
  getManagedWorkflowDefinition,
} from '@kbn/workflows/managed';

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

const INDEX = 'logs-entityanalytics_entra_id.device-{{ workflow.spaceId }}';
const OWNERS = 'device.registered_owners';
/** The fields that name an owner of a device. */
const OWNER_FIELDS = [`${OWNERS}.mail`, `${OWNERS}.id`, `${OWNERS}.user_principal_name`];
const [MAIL, ID, UPN] = OWNER_FIELDS;
/** The source that pages over a field is named after it, without dots. */
const getSourceName = (field: string): string => field.replaceAll('.', '_');
const LOOKBACK = { range: { '@timestamp': { gte: '{{ consts.lookback_window }}', lt: 'now' } } };

const flattenSteps = (steps: WorkflowStep[]): WorkflowStep[] =>
  steps.flatMap((step) => [
    step,
    ...flattenSteps(step.steps ?? []),
    ...flattenSteps(step.else ?? []),
  ]);

const collapseWhitespace = (value: string): string => value.replace(/\s+/g, ' ').trim();

describe('relationship workflow owns_entra_id.yaml', () => {
  const definition = getManagedWorkflowDefinition(ENTITY_RELATIONSHIPS_OWNS_ENTRA_ID_WORKFLOW_ID);
  if (!definition || !('yamlTemplate' in definition) || !definition.yamlTemplate) {
    throw new Error('The Entra ID workflow is not a registered yaml template');
  }
  const workflow: Workflow = parse(
    definition.yamlTemplate({ serviceAccountId: 'kibana/entity_store_maintainers' })
  );
  const steps = flattenSteps(workflow.steps);

  const getStep = (name: string): WorkflowStep => {
    const step = steps.find((candidate) => candidate.name === name);
    if (!step) {
      throw new Error(`The workflow has no "${name}" step`);
    }
    return step;
  };
  const getStepInput = (name: string): Record<string, unknown> => getStep(name).with ?? {};

  it('pages over the fields that name an owner of a device', () => {
    expect(workflow.consts.actor_sources).toEqual(
      OWNER_FIELDS.map((field) => ({
        [getSourceName(field)]: { terms: { field, missing_bucket: true } },
      }))
    );
  });

  it('reads the devices that name an owner', () => {
    const fields = OWNER_FIELDS;

    expect(workflow.consts.source_filter).toEqual({
      bool: {
        filter: [
          {
            bool: {
              should: fields.map((field) => ({
                bool: {
                  must: [{ exists: { field } }, { bool: { must_not: { term: { [field]: '' } } } }],
                },
              })),
              minimum_should_match: 1,
            },
          },
          { exists: { field: 'host.id' } },
          {
            bool: {
              should: fields.map((field) => ({ exists: { field } })),
              minimum_should_match: 1,
            },
          },
        ],
      },
    });
  });

  it('probes with the query it pages with, and pages only when the probe found a device', () => {
    const query = { bool: { filter: [LOOKBACK, '${{ consts.source_filter }}'] } };
    const { steps: whenFound = [], else: whenNotFound = [] } = getStep('has_source');

    expect(workflow.consts.lookback_window).toBe('now-30d');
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

  it('filters the targets query to the owners of the page', () => {
    expect(getStepInput('query_targets').filter).toEqual({
      bool: {
        filter: [
          LOOKBACK,
          {
            bool: {
              should: OWNER_FIELDS.map((field) => ({
                terms: {
                  [field]: `\${{ steps.query_actors.output.aggregations.actors.buckets | map: "key" | map: "${getSourceName(
                    field
                  )}" | compact | uniq }}`,
                },
              })),
              minimum_should_match: 1,
            },
          },
        ],
      },
    });
  });

  it('turns every owner a device names into a user entity id that owns the device', () => {
    expect(getStep('query_targets').type).toBe('elasticsearch.esql.query');
    expect(collapseWhitespace(String(getStepInput('query_targets').query))).toBe(
      collapseWhitespace(`SET unmapped_fields="nullify";
FROM ${INDEX}
| WHERE host.id IS NOT NULL
    AND (${MAIL} IS NOT NULL OR ${ID} IS NOT NULL OR ${UPN} IS NOT NULL)
| EVAL targetEntityId = CONCAT("host:", TO_STRING(host.id))
| EVAL mailAndId = CASE(${MAIL} IS NULL, ${ID}, ${ID} IS NULL, ${MAIL}, MV_APPEND(${MAIL}, ${ID}))
| EVAL ownerKey = CASE(mailAndId IS NULL, ${UPN}, ${UPN} IS NULL, mailAndId, MV_APPEND(mailAndId, ${UPN}))
| MV_EXPAND ownerKey
| EVAL actorUserId = CONCAT("user:", ownerKey, "@entra_id")
| WHERE COALESCE(actorUserId, "") != ""
    AND actorUserId != "user:@entra_id"
    AND actorUserId RLIKE ".+:.+@.+"
| STATS owns = VALUES(targetEntityId) BY actorUserId
| LIMIT {{ consts.page_size }}
| KEEP actorUserId, owns`)
    );
  });

  it('writes the devices of an owner without checking that they are in the store', () => {
    expect(getStepInput('postprocess').fields).toEqual({
      entity_id: '${{ item[0] }}',
      relationships: { owns: '${{ item[1] | concat }}' },
    });
    expect(getStepInput('update')).toEqual({
      entity_source: '{{ consts.integration_id }}',
      lookback_window: '{{ consts.lookback_window }}',
      records: '${{ steps.postprocess.output }}',
    });
  });
});
