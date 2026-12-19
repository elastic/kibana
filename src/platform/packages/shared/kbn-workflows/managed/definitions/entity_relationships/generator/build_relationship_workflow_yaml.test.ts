/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { parse } from 'yaml';
import {
  buildRelationshipWorkflowYaml,
  PAGE_SIZE,
  PAGE_VALUE_PLACEHOLDERS,
} from './build_relationship_workflow_yaml';
import type { RelationshipWorkflowConfig } from './types';
import { readManagedWorkflowYaml } from '../../read_managed_workflow_yaml';
import { ENTITY_RELATIONSHIP_WORKFLOW_CONFIGS } from '../configs';

interface WorkflowStep {
  name: string;
  type: string;
  with?: Record<string, unknown>;
  steps?: WorkflowStep[];
  else?: WorkflowStep[];
  'max-iterations'?: { limit: number; 'on-limit': string };
}

interface Workflow {
  name: string;
  settings: {
    concurrency: { key: string };
    'on-failure': { fallback: WorkflowStep[] };
  };
  consts: Record<string, unknown>;
  outputs: Array<{ name: string }>;
  steps: WorkflowStep[];
}

const flattenSteps = (steps: WorkflowStep[]): WorkflowStep[] =>
  steps.flatMap((step) => [
    step,
    ...flattenSteps(step.steps ?? []),
    ...flattenSteps(step.else ?? []),
  ]);

const build = (
  config: RelationshipWorkflowConfig
): { workflow: Workflow; steps: WorkflowStep[]; getInput: (name: string) => object } => {
  const workflow: Workflow = parse(buildRelationshipWorkflowYaml(config));
  const steps = flattenSteps(workflow.steps);
  const getInput = (name: string): object => {
    const step = steps.find((candidate) => candidate.name === name);
    if (!step?.with) {
      throw new Error(`The workflow has no "${name}" step with an input`);
    }
    return step.with;
  };
  return { workflow, steps, getInput };
};

/** A workflow that uses none of the options: events of a window, with ids left to the step. */
const EVENTS: RelationshipWorkflowConfig = {
  key: 'visits_example',
  maintainerId: 'visits',
  integrationId: 'example',
  label: 'visits (Example)',
  description: "Finds the hosts each user visited in Example's events.",
  relationships: ['visits'],
  source: {
    index: 'logs-example.events',
    actorFields: ['user.name', 'user.id'],
    comment: 'A visit.',
    filters: [{ term: { 'event.action': 'visit' } }, { exists: { field: 'host.id' } }],
  },
  window: { type: 'lookback', lookback: 'now-7d' },
  targets: {
    comment: 'One row per user.',
    where: 'event.action == "visit"',
    entityIds: [
      { entityType: 'user', column: 'actorUserId' },
      { entityType: 'host', column: 'targetEntityId', expand: true },
    ],
    commands: '| STATS visits = VALUES(targetEntityId) BY actorUserId',
  },
};

const PAGE_OF = (source: string): string =>
  `\${{ steps.query_actors.output.aggregations.actors.buckets | map: "key" | map: "${source}" | compact | uniq }}`;

describe('buildRelationshipWorkflowYaml', () => {
  describe('the workflow files', () => {
    it.each(ENTITY_RELATIONSHIP_WORKFLOW_CONFIGS.map((config) => [config.key, config] as const))(
      '%s.yaml is what its config generates',
      (key, config) => {
        const file = readManagedWorkflowYaml(`${__dirname}/..`, `${key}.yaml`);

        // A failure means the config, the generator or the file was edited on its own. Generate
        // the files again with `node scripts/generate_entity_relationship_workflows`.
        expect(file).toBe(buildRelationshipWorkflowYaml(config));
      }
    );

    it('are one per config', () => {
      const keys = ENTITY_RELATIONSHIP_WORKFLOW_CONFIGS.map(({ key }) => key);

      expect(new Set(keys).size).toBe(keys.length);
    });

    it('have no line longer than a comment may be, outside of their expressions', () => {
      const comments = ENTITY_RELATIONSHIP_WORKFLOW_CONFIGS.flatMap((config) =>
        buildRelationshipWorkflowYaml(config)
          .split('\n')
          .filter((line) => line.trimStart().startsWith('#'))
      );

      expect(comments.filter((line) => line.length > 100)).toEqual([]);
    });
  });

  describe('a workflow that reads the events of a window', () => {
    const { workflow, steps, getInput } = build(EVENTS);

    it('names the workflow and its concurrency key after the config', () => {
      expect(workflow.name).toBe('Entity relationship maintainer: visits (Example)');
      expect(workflow.settings.concurrency.key).toBe('entity-relationships-visits-example');
    });

    it('keeps what a run reads in its consts', () => {
      expect(workflow.consts).toEqual({
        maintainer_id: 'visits',
        integration_id: 'example',
        lookback_window: 'now-7d',
        page_size: PAGE_SIZE,
        actor_sources: [
          { user_name: { terms: { field: 'user.name', missing_bucket: true } } },
          { user_id: { terms: { field: 'user.id', missing_bucket: true } } },
        ],
        source_filter: { bool: { filter: EVENTS.source.filters } },
      });
    });

    it('pages until it has read as many actors as the engine reads in a run', () => {
      const pages = steps.find(({ name }) => name === 'pages');

      expect(PAGE_SIZE).toBe(3500);
      expect(pages?.['max-iterations']).toEqual({
        limit: Math.ceil(3_500_000 / PAGE_SIZE),
        'on-limit': 'continue',
      });
    });

    it('runs the same steps as every other workflow, and none of the optional ones', () => {
      expect(steps.map(({ name }) => name)).toEqual([
        'init',
        'probe',
        'has_source',
        'pages',
        'query_actors',
        'count_actors',
        'has_actors',
        'query_targets',
        'update',
        'count_writes',
        'nothing_to_read',
        'summarize',
        'report',
        'result',
      ]);
    });

    it('probes and pages with the window and the filter of the source', () => {
      const query = {
        bool: {
          filter: [
            { range: { '@timestamp': { gte: '{{ consts.lookback_window }}', lt: 'now' } } },
            '${{ consts.source_filter }}',
          ],
        },
      };

      expect(getInput('probe')).toMatchObject({
        index: 'logs-example.events-{{ workflow.spaceId }}',
        query,
      });
      expect(getInput('query_actors')).toMatchObject({
        index: 'logs-example.events-{{ workflow.spaceId }}',
        query,
      });
    });

    it('leaves the entity ids of the targets query to the Entity Store step', () => {
      expect(steps.find(({ name }) => name === 'query_targets')?.type).toBe(
        'entityStore.esqlQuery'
      );
      expect(getInput('query_targets')).toEqual({
        filter: {
          bool: {
            filter: [
              { range: { '@timestamp': { gte: '{{ consts.lookback_window }}', lt: 'now' } } },
              {
                bool: {
                  should: [
                    { terms: { 'user.name': PAGE_OF('user_name') } },
                    { terms: { 'user.id': PAGE_OF('user_id') } },
                  ],
                  minimum_should_match: 1,
                },
              },
            ],
          },
        },
        source: `FROM logs-example.events-{{ workflow.spaceId }}
| WHERE event.action == "visit"
`,
        entity_ids: [
          { entity_type: 'user', column: 'actorUserId' },
          { entity_type: 'host', column: 'targetEntityId', expand: true },
        ],
        commands: `| STATS visits = VALUES(targetEntityId) BY actorUserId
| LIMIT {{ consts.page_size }}
| KEEP actorUserId, visits
`,
      });
    });

    it('writes the targets without checking that they are in the store', () => {
      expect(getInput('update')).toEqual({
        entity_source: '{{ consts.integration_id }}',
        lookback_window: '{{ consts.lookback_window }}',
        columns: '${{ steps.query_targets.output.columns }}',
        values: '${{ steps.query_targets.output.values }}',
      });
      expect(workflow.outputs.map(({ name }) => name)).not.toContain('target_ids_not_in_store');
    });

    it('reports the step that failed the run', () => {
      const [{ with: report = {} }] = workflow.settings['on-failure'].fallback;

      expect(report.failed_stage).toBe(
        '{% if steps.probe.error %}source-probe{% elsif steps.query_actors.error %}fetch-actors{% elsif steps.query_targets.error %}fetch-targets{% elsif steps.update.error %}{{ steps.update.error.details.stage | default: "entity-write" }}{% endif %}'
      );
    });

    it('escapes a quote in the description', () => {
      expect(parse(buildRelationshipWorkflowYaml(EVENTS)).description).toBe(EVENTS.description);
    });
  });

  describe('a source with one filter', () => {
    it('keeps the filter as it is', () => {
      const filter = { term: { 'event.action': 'visit' } };
      const { workflow } = build({ ...EVENTS, source: { ...EVENTS.source, filters: [filter] } });

      expect(workflow.consts.source_filter).toEqual(filter);
    });
  });

  describe('extra consts', () => {
    it('are added for the commands to read', () => {
      const { workflow } = build({
        ...EVENTS,
        consts: [{ name: 'threshold', value: 4, comment: 'Visits that make a regular.' }],
      });

      expect(workflow.consts.threshold).toBe(4);
    });
  });

  describe('several relationships', () => {
    const { getInput } = build({ ...EVENTS, relationships: ['visits_often', 'visits_rarely'] });

    it('reads each from its column of the targets query', () => {
      expect(getInput('query_targets')).toMatchObject({
        commands: expect.stringContaining('| KEEP actorUserId, visits_often, visits_rarely\n'),
      });
      expect(getInput('update')).toMatchObject({
        columns: '${{ steps.query_targets.output.columns }}',
        values: '${{ steps.query_targets.output.values }}',
      });
    });
  });

  describe.each([
    {
      window: { type: 'ingested', days: 30 } as const,
      windowConsts: { ingested_window_days: 30 },
      recent: { range: { 'event.ingested': { gte: 'now-{{ consts.ingested_window_days }}d' } } },
      condition: '    AND event.ingested >= NOW() - {{ consts.ingested_window_days }} day',
    },
    {
      window: { type: 'last_seen' } as const,
      windowConsts: {},
      recent: {
        range: {
          'entity.lifecycle.last_seen': {
            gt: '{{ steps.last_run.output.last_success.started_at }}',
          },
        },
      },
      condition:
        '    AND entity.lifecycle.last_seen > "{{ steps.last_run.output.last_success.started_at }}"',
    },
  ])('a window of type $window.type', ({ window, windowConsts, recent, condition }) => {
    const { workflow, steps, getInput } = build({ ...EVENTS, window });

    it('has no lookback window', () => {
      expect(workflow.consts).not.toHaveProperty('lookback_window');
      expect(workflow.consts).toMatchObject(windowConsts);
      expect(getInput('update')).toMatchObject({ lookback_window: '' });
    });

    it('reads every document on the first run and the recent ones afterwards', () => {
      expect(steps.slice(0, 5).map(({ name, type }) => ({ name, type }))).toEqual([
        { name: 'init', type: 'data.set' },
        { name: 'last_run', type: 'workflow.getLastRun' },
        { name: 'first_run', type: 'if' },
        { name: 'scan_all', type: 'data.set' },
        { name: 'scan_recent', type: 'data.set' },
      ]);
      expect(getInput('scan_all')).toEqual({ window: { match_all: {} } });
      expect(getInput('scan_recent')).toEqual({ window: recent });
    });

    it('probes and pages within that window', () => {
      const query = {
        bool: { filter: ['${{ consts.source_filter }}', '${{ variables.window }}'] },
      };

      expect(getInput('probe')).toMatchObject({ query });
      expect(getInput('query_actors')).toMatchObject({ query });
    });

    it('narrows the targets query like the page query, on every run but the first', () => {
      expect(getInput('query_targets')).toMatchObject({
        filter: { bool: { filter: [{ bool: { minimum_should_match: 1 } }] } },
        source: `FROM logs-example.events-{{ workflow.spaceId }}
| WHERE event.action == "visit"
{%- unless steps.last_run.output.first_run %}
${condition}
{%- endunless %}
`,
      });
    });

    it('reports a failed read of the last run', () => {
      const [{ with: report = {} }] = workflow.settings['on-failure'].fallback;

      expect(report.failed_stage).toEqual(
        expect.stringMatching(/^{% if steps\.last_run\.error %}last-run{% elsif steps\.probe/)
      );
    });
  });

  describe('resetBeforeRun', () => {
    const { workflow, steps, getInput } = build({
      ...EVENTS,
      relationships: ['visits_often', 'visits_rarely'],
      resetBeforeRun: true,
    });

    it('clears the relationships once the probe found a document, before it pages', () => {
      const hasSource = steps.find(({ name }) => name === 'has_source');

      expect(hasSource?.steps?.map(({ name, type }) => ({ name, type }))).toEqual([
        { name: 'reset', type: 'entityStore.clearRelationships' },
        { name: 'pages', type: 'while' },
      ]);
      expect(getInput('reset')).toEqual({
        entity_source: '{{ consts.integration_id }}',
        relationships: ['visits_often', 'visits_rarely'],
      });
    });

    it('reports a failed reset', () => {
      const [{ with: report = {} }] = workflow.settings['on-failure'].fallback;

      expect(report.failed_stage).toEqual(
        expect.stringContaining('{% elsif steps.reset.error %}relationship-reset{% elsif')
      );
    });
  });

  describe('validateTargetIds', () => {
    const { workflow, getInput } = build({ ...EVENTS, validateTargetIds: true });

    it('leaves out the targets that are not in the store, and counts them', () => {
      expect(getInput('update')).toMatchObject({ validate_target_ids: true });
      expect(getInput('init')).toMatchObject({ target_ids_not_in_store: 0 });
      expect(getInput('count_writes')).toMatchObject({
        target_ids_not_in_store:
          '${{ variables.target_ids_not_in_store | plus: steps.update.output.target_ids_not_in_store }}',
      });
      expect(getInput('report')).toMatchObject({
        target_ids_not_in_store: '${{ variables.target_ids_not_in_store }}',
      });
      expect(workflow.outputs.map(({ name }) => name)).toContain('target_ids_not_in_store');
    });
  });

  describe('a targets query without entity ids', () => {
    const { steps, getInput } = build({
      ...EVENTS,
      targets: { ...EVENTS.targets, entityIds: undefined },
    });

    it('is a query of the Elasticsearch step that sets `unmapped_fields` itself', () => {
      expect(steps.find(({ name }) => name === 'query_targets')?.type).toBe(
        'elasticsearch.esql.query'
      );
      expect(getInput('query_targets')).toMatchObject({
        query: `SET unmapped_fields="nullify";
FROM logs-example.events-{{ workflow.spaceId }}
| WHERE event.action == "visit"
| STATS visits = VALUES(targetEntityId) BY actorUserId
| LIMIT {{ consts.page_size }}
| KEEP actorUserId, visits
`,
      });
      expect(getInput('query_targets')).not.toHaveProperty('source');
      expect(getInput('query_targets')).not.toHaveProperty('entity_ids');
    });
  });

  describe('hostScopedUsers', () => {
    it('tells the step that every document describes a user of its host', () => {
      const { getInput } = build({
        ...EVENTS,
        targets: { ...EVENTS.targets, hostScopedUsers: true },
      });

      expect(getInput('query_targets')).toMatchObject({ host_scoped_users: true });
    });
  });

  describe('pageValuesAsParams', () => {
    const { steps, getInput } = build({
      ...EVENTS,
      targets: {
        ...EVENTS.targets,
        commands: `| WHERE actorKey IN (${PAGE_VALUE_PLACEHOLDERS})`,
        pageValuesAsParams: true,
      },
    });

    it('keeps the values of the page before it queries their targets', () => {
      const hasActors = steps.find(({ name }) => name === 'has_actors');

      expect(hasActors?.steps?.slice(0, 3).map(({ name }) => name)).toEqual([
        'page_fields',
        'page_values',
        'query_targets',
      ]);
      expect(getInput('page_fields')).toEqual({
        page_user_name: PAGE_OF('user_name'),
        page_user_id: PAGE_OF('user_id'),
      });
      expect(getInput('page_values')).toEqual({
        page_values: '${{ variables.page_user_name | concat: variables.page_user_id | uniq }}',
      });
    });

    it('passes the values to the targets query as its parameters and its filter', () => {
      expect(getInput('query_targets')).toMatchObject({
        params: '${{ variables.page_values }}',
        filter: {
          bool: {
            filter: [
              {},
              {
                bool: {
                  should: [
                    { terms: { 'user.name': '${{ variables.page_user_name }}' } },
                    { terms: { 'user.id': '${{ variables.page_user_id }}' } },
                  ],
                },
              },
            ],
          },
        },
      });
    });
  });

  describe('rowLimit', () => {
    const { workflow, getInput } = build({
      ...EVENTS,
      targets: { ...EVENTS.targets, rowLimit: { rows: 2000, reason: 'Two rows per actor.' } },
    });

    it('limits the rows of the targets query on its own', () => {
      expect(workflow.consts).toMatchObject({ page_size: PAGE_SIZE, targets_limit: 2000 });
      expect(getInput('query_targets')).toMatchObject({
        commands: expect.stringContaining('| LIMIT {{ consts.targets_limit }}\n'),
      });
    });
  });
});
