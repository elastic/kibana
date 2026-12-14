/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parse } from 'yaml';
import {
  ENTITY_RELATIONSHIPS_SUPERVISES_WORKDAY_WORKFLOW_ID,
  getManagedWorkflowDefinition,
} from '@kbn/workflows/managed';
import { ESQL_QUERY_STEP_ID } from '../../../common/workflow/steps/esql_query';

interface WorkflowStep {
  name: string;
  type: string;
  with?: Record<string, unknown>;
  steps?: WorkflowStep[];
  else?: WorkflowStep[];
  'on-failure'?: Record<string, unknown>;
}

interface Workflow {
  settings: { 'on-failure': { fallback: WorkflowStep[] } };
  consts: {
    ingested_window_days: number;
    page_size: number;
    targets_limit: number;
    actor_sources: Array<Record<string, { terms: { field: string; missing_bucket: boolean } }>>;
    source_filter: Record<string, unknown>;
  };
  steps: WorkflowStep[];
}

const MANAGER_FIELDS = ['workday.user.Manager_Email', 'workday.user.Manager_ID'];
const INDEX = 'logs-workday.user-{{ workflow.spaceId }}';
/** The source that pages over a field is named after it, without dots. */
const [EMAIL_SOURCE, ID_SOURCE] = MANAGER_FIELDS.map((field) => field.replaceAll('.', '_'));

const flattenSteps = (steps: WorkflowStep[]): WorkflowStep[] =>
  steps.flatMap((step) => [
    step,
    ...flattenSteps(step.steps ?? []),
    ...flattenSteps(step.else ?? []),
  ]);

const collapseWhitespace = (value: string): string => value.replace(/\s+/g, ' ').trim();

describe('relationship workflow supervises_workday.yaml', () => {
  const definition = getManagedWorkflowDefinition(
    ENTITY_RELATIONSHIPS_SUPERVISES_WORKDAY_WORKFLOW_ID
  );
  if (!definition || !('yamlTemplate' in definition) || !definition.yamlTemplate) {
    throw new Error('The Workday workflow is not a registered yaml template');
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

  it('pages over the fields that name the manager of a worker', () => {
    expect(workflow.consts.actor_sources).toEqual([
      { [EMAIL_SOURCE]: { terms: { field: MANAGER_FIELDS[0], missing_bucket: true } } },
      { [ID_SOURCE]: { terms: { field: MANAGER_FIELDS[1], missing_bucket: true } } },
    ]);
  });

  it('reads the workers that name a manager', () => {
    expect(workflow.consts.source_filter).toEqual({
      bool: {
        should: MANAGER_FIELDS.map((field) => ({
          bool: {
            must: [{ exists: { field } }, { bool: { must_not: { term: { [field]: '' } } } }],
          },
        })),
        minimum_should_match: 1,
      },
    });
  });

  it('reads the whole inventory on the first run and the recently synced workers afterwards', () => {
    const { steps: firstRun = [], else: laterRuns = [] } = getStep('first_run');

    expect(firstRun.map((step) => step.with)).toEqual([{ window: { match_all: {} } }]);
    expect(laterRuns.map((step) => step.with)).toEqual([
      {
        window: { range: { 'event.ingested': { gte: 'now-{{ consts.ingested_window_days }}d' } } },
      },
    ]);
  });

  it('probes with the query it pages with, so it only clears what it can write again', () => {
    const query = {
      bool: { filter: ['${{ consts.source_filter }}', '${{ variables.window }}'] },
    };

    expect(getStepInput('probe')).toEqual({
      index: INDEX,
      ignore_unavailable: true,
      size: 0,
      terminate_after: 1,
      track_total_hits: 1,
      query,
    });
    expect(getStepInput('query_actors')).toMatchObject({ index: INDEX, query });
  });

  it('fails the run when the probe fails, and reports it as the source probe', () => {
    expect(getStep('probe')['on-failure']).toBeUndefined();

    const { fallback } = workflow.settings['on-failure'];
    const [{ with: report = {} }] = fallback;
    expect(report.failed_stage).toContain(
      '{% elsif steps.probe.error %}source-probe{% elsif steps.reset.error %}'
    );
    expect(report.error_type).toContain('steps.probe.error.type');
    expect(report.error_message).toContain('steps.probe.error.message');
  });

  it('clears the relationships only once the probe found a worker, and before it pages', () => {
    const { steps: whenFound = [], else: whenNotFound = [] } = getStep('has_source');

    expect(whenFound.map(({ name, type }) => ({ name, type }))).toEqual([
      { name: 'reset', type: 'entityStore.clearRelationships' },
      { name: 'pages', type: 'while' },
    ]);
    expect(getStepInput('reset')).toEqual({
      entity_source: '{{ consts.integration_id }}',
      relationships: ['supervises'],
    });
    expect(whenNotFound.map(({ name, type }) => ({ name, type }))).toEqual([
      { name: 'nothing_to_read', type: 'data.set' },
    ]);
  });

  it('ends a run that found no data stream as index_missing, before any other outcome', () => {
    const missingFrom = (step: string): string => `\${{ steps.${step}.output._shards.total == 0 }}`;

    expect(getStepInput('init').index_missing).toBe(false);
    expect(getStepInput('nothing_to_read')).toEqual({
      has_more: false,
      index_missing: missingFrom('probe'),
    });
    expect(getStepInput('count_actors').index_missing).toBe(missingFrom('query_actors'));
    expect(getStepInput('summarize').outcome).toBe(
      '{% if variables.index_missing %}index_missing{% elsif variables.has_more %}partial{% elsif variables.scanned == 0 %}empty{% else %}producing{% endif %}'
    );
  });

  it('filters the targets query to the managers of the page', () => {
    expect(getStepInput('page_fields')).toEqual({
      [`page_${EMAIL_SOURCE}`]: `\${{ steps.query_actors.output.aggregations.actors.buckets | map: "key" | map: "${EMAIL_SOURCE}" | compact | uniq }}`,
      [`page_${ID_SOURCE}`]: `\${{ steps.query_actors.output.aggregations.actors.buckets | map: "key" | map: "${ID_SOURCE}" | compact | uniq }}`,
    });
    expect(getStepInput('page_values')).toEqual({
      page_values: `\${{ variables.page_${EMAIL_SOURCE} | concat: variables.page_${ID_SOURCE} | uniq }}`,
    });

    const { filter, params } = getStepInput('query_targets');
    expect(filter).toEqual({
      bool: {
        filter: [
          {
            bool: {
              should: [
                { terms: { [MANAGER_FIELDS[0]]: `\${{ variables.page_${EMAIL_SOURCE} }}` } },
                { terms: { [MANAGER_FIELDS[1]]: `\${{ variables.page_${ID_SOURCE} }}` } },
              ],
              minimum_should_match: 1,
            },
          },
        ],
      },
    });
    expect(params).toBe('${{ variables.page_values }}');
  });

  it('leaves the worker entity id of the targets query to the Entity Store', () => {
    expect(getStep('query_targets').type).toBe(ESQL_QUERY_STEP_ID);
    // The engine reads every worker that names a manager, so the step must not filter them.
    expect(getStepInput('query_targets').entity_ids).toEqual([
      { entity_type: 'user', column: 'targetEntityId', filter_documents: false },
    ]);
  });

  it('reads the workers and groups them by their latest manager around the entity id', () => {
    const [email, id] = MANAGER_FIELDS;
    const { source, commands } = getStepInput('query_targets');

    expect(collapseWhitespace(String(source))).toBe(
      collapseWhitespace(`FROM ${INDEX}
| WHERE (${email} IS NOT NULL OR ${id} IS NOT NULL)
{%- unless steps.last_run.output.first_run %}
    AND event.ingested >= NOW() - {{ consts.ingested_window_days }} day
{%- endunless %}`)
    );
    expect(collapseWhitespace(String(commands))).toBe(
      collapseWhitespace(`| EVAL managerKey = CASE(${email} IS NULL, ${id}, ${id} IS NULL, ${email}, MV_APPEND(${email}, ${id}))
| STATS managerKey = LAST(managerKey, event.ingested) BY targetEntityId
| MV_EXPAND managerKey
| EVAL actorUserId = CONCAT("user:", managerKey, "@workday")
| WHERE COALESCE(actorUserId, "") != ""
    AND actorUserId != "user:@workday"
    AND actorUserId RLIKE ".+:.+@.+"
| STATS supervises = VALUES(targetEntityId) BY actorUserId, managerKey
| WHERE managerKey IN ({% for value in variables.page_values %}{% unless forloop.first %}, {% endunless %}?{% endfor %})
| DROP managerKey
| LIMIT {{ consts.targets_limit }}
| KEEP actorUserId, supervises`)
    );
  });

  it('never cuts off a manager: a page returns at most one row per manager field', () => {
    const { page_size: pageSize, targets_limit: targetsLimit } = workflow.consts;

    expect(targetsLimit).toBe(pageSize * MANAGER_FIELDS.length);
    // ES|QL caps a higher limit without saying so.
    expect(targetsLimit).toBeLessThanOrEqual(10_000);
  });

  it('writes the workers of a manager that are in the store', () => {
    expect(getStepInput('postprocess').fields).toEqual({
      entity_id: '${{ item[0] }}',
      relationships: { supervises: '${{ item[1] | concat }}' },
    });
    expect(getStepInput('update')).toEqual({
      entity_source: '{{ consts.integration_id }}',
      lookback_window: '',
      validate_target_ids: true,
      records: '${{ steps.postprocess.output }}',
    });
  });
});
