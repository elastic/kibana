/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { stringify } from 'yaml';
import type {
  EntityIdColumn,
  JsonValue,
  RelationshipWorkflowConfig,
  RelationshipWorkflowWindow,
} from './types';

const MAX_LINE_WIDTH = 100;
const SPACE_ID = '{{ workflow.spaceId }}';
const PAGE_BUCKETS = 'steps.query_actors.output.aggregations.actors.buckets';

/** Actors read per page, as the engine reads them. */
export const PAGE_SIZE = 3500;

/** One `?` per actor value of the page, for the commands of a query that takes them as parameters. */
export const PAGE_VALUE_PLACEHOLDERS =
  '{% for value in variables.page_values %}{% unless forloop.first %}, {% endunless %}?{% endfor %}';

const indent = (text: string, spaces: number): string =>
  text
    .split('\n')
    .map((line) => (line.length > 0 ? `${' '.repeat(spaces)}${line}` : line))
    .join('\n');

/** Wraps the text into comment lines that start at the given column. */
const toComment = (text: string, spaces: number): string => {
  const width = MAX_LINE_WIDTH - spaces - 2;
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    if (line.length > 0 && line.length + 1 + word.length > width) {
      lines.push(line);
      line = word;
    } else {
      line = line.length > 0 ? `${line} ${word}` : word;
    }
  }
  lines.push(line);
  return lines.map((commentLine) => `${' '.repeat(spaces)}# ${commentLine}`).join('\n');
};

const toYaml = (value: JsonValue, spaces: number): string =>
  indent(stringify(value, { lineWidth: 0, singleQuote: true }).trimEnd(), spaces);

const quote = (text: string): string => `'${text.replaceAll("'", "''")}'`;

/** A composite source cannot be named after a dotted field: Liquid's `map` splits a name on dots. */
const getSourceName = (field: string): string => field.replaceAll('.', '_');

const readsFromLastRun = ({ window }: RelationshipWorkflowConfig): boolean =>
  window.type !== 'lookback';

/** The counters of a run besides `iterations`, in the order they are reported. */
const getCounters = ({ validateTargetIds }: RelationshipWorkflowConfig): string[] => [
  'scanned',
  'qualified',
  'applied',
  'dropped_not_in_store',
  ...(validateTargetIds ? ['target_ids_not_in_store'] : []),
  'failed',
  'metadata_docs_applied',
  'metadata_docs_failed',
];

/** What each page adds to a counter. */
const getWriteCounters = ({ validateTargetIds }: RelationshipWorkflowConfig): string[][] => [
  ['qualified', 'steps.postprocess.output.size'],
  ['applied', 'steps.update.output.updated'],
  ['dropped_not_in_store', 'steps.update.output.not_found'],
  ...(validateTargetIds
    ? [['target_ids_not_in_store', 'steps.update.output.target_ids_not_in_store']]
    : []),
  ['failed', 'steps.update.output.errors'],
  ['metadata_docs_applied', 'steps.update.output.metadata_docs_applied'],
  ['metadata_docs_failed', 'steps.update.output.metadata_docs_failed'],
];

/** The steps that can fail a run before it writes, with the stage each is reported as. */
const getFailureStages = (config: RelationshipWorkflowConfig): string[][] => [
  ...(readsFromLastRun(config) ? [['last_run', 'last-run']] : []),
  ['probe', 'source-probe'],
  ...(config.resetBeforeRun ? [['reset', 'relationship-reset']] : []),
  ['query_actors', 'fetch-actors'],
  ['query_targets', 'fetch-targets'],
];

const getHeader = ({ label, description }: RelationshipWorkflowConfig): string => `version: '1'
name: ${quote(`Entity relationship maintainer: ${label}`)}
description: ${quote(description)}
# Installed switched off. Enabling it is what schedules the trigger. Runs read and write as the
# service account in \`settings.run_as\`, not as the user who enabled it.
enabled: false
tags:
  - security
  - entity-analytics
  - entity-store
  - entity-relationships
  - entity-maintainer`;

const getSettings = (config: RelationshipWorkflowConfig): string => {
  const stages = getFailureStages(config);
  const failedStage = [
    ...stages.map(
      ([step, stage], position) =>
        `{% ${position === 0 ? 'if' : 'elsif'} steps.${step}.error %}${stage}`
    ),
    '{% elsif steps.update.error %}{{ steps.update.error.details.stage | default: "entity-write" }}{% endif %}',
  ].join('');
  const readError = (property: string): string =>
    [...stages.map(([step]) => step), 'update']
      .map((step) => `steps.${step}.error.${property}`)
      .join(' | default: ');

  return `settings:
  # Replaced with the Entity Store maintainers service account when the workflow is installed in a
  # space.
  run_as: __SERVICE_ACCOUNT_ID__
  timeout: '1h'
  liquid:
    renderLimit: 2000
  concurrency:
    key: entity-relationships-${config.key.replaceAll('_', '-')}
    strategy: drop
    max: 1
  # Reports a failed run as telemetry; the engine restores the error afterwards, so the run still
  # fails. The engine leaves \`error\` empty in a fallback, so the error is read from the steps that
  # can fail the run; at most one has failed.
  on-failure:
    fallback:
      - name: report_failure
        type: entityStore.reportMaintainerRun
        with:
          maintainer_id: '{{ consts.maintainer_id }}'
          source_id: '{{ consts.integration_id }}'
          outcome: error
          failed_stage: '${failedStage}'
          error_type: '{{ ${readError('type')} | default: "" }}'
          error_message: '{{ ${readError('message')} | default: "" | truncate: 500, "" }}'
          iterations: '\${{ variables.iterations | default: 0 }}'
          truncated: false
${getCounters(config)
  .map((counter) => `          ${counter}: '\${{ variables.${counter} | default: 0 }}'`)
  .join('\n')}
        on-failure:
          continue: true`;
};

/** The const a window is read from, with its comment. */
const getWindowConst = (window: RelationshipWorkflowWindow): string[] => {
  switch (window.type) {
    case 'lookback':
      return [
        toComment('Every run reads the documents of this window, by `@timestamp`.', 2),
        `  lookback_window: ${window.lookback}`,
      ];
    case 'ingested':
      return [
        toComment(
          'Every run after the first reads the documents ingested in the last days instead of all of them.',
          2
        ),
        `  ingested_window_days: ${window.days}`,
      ];
    case 'last_seen':
      return [];
  }
};

const getConsts = (config: RelationshipWorkflowConfig): string => {
  const { source, targets, consts = [] } = config;
  const sourceFilter =
    source.filters.length === 1 ? source.filters[0] : { bool: { filter: source.filters } };

  return [
    'consts:',
    `  maintainer_id: ${config.maintainerId}`,
    `  integration_id: ${config.integrationId}`,
    ...getWindowConst(config.window),
    ...consts.flatMap(({ name, value, comment }) => [toComment(comment, 2), `  ${name}: ${value}`]),
    toComment(
      targets.rowLimit
        ? 'Actors read per page.'
        : 'Actors read per page. Also the row limit of the targets query, which returns one row per actor.',
      2
    ),
    `  page_size: ${PAGE_SIZE}`,
    ...(targets.rowLimit
      ? [
          toComment(`Row limit of the targets query. ${targets.rowLimit.reason}`, 2),
          `  targets_limit: ${targets.rowLimit.rows}`,
        ]
      : []),
    toComment(
      'The fields a page of actors is read by. The sources are named without dots so a page of buckets can be read with the Liquid `map` filter, which splits a name on dots.',
      2
    ),
    '  actor_sources:',
    toYaml(
      source.actorFields.map((field) => ({
        [getSourceName(field)]: { terms: { field, missing_bucket: true } },
      })),
      4
    ),
    toComment(`${source.comment} The probe and the page query read these documents.`, 2),
    '  source_filter:',
    toYaml(sourceFilter, 4),
  ].join('\n');
};

const getOutputs = (config: RelationshipWorkflowConfig): string =>
  [
    'outputs:',
    '  - name: outcome',
    '    type: string',
    '  - name: truncated',
    '    type: boolean',
    ...['iterations', ...getCounters(config)].flatMap((counter) => [
      `  - name: ${counter}`,
      '    type: number',
    ]),
  ].join('\n');

const TRIGGERS = `triggers:
  - type: scheduled
    with:
      every: '1d'
  - type: manual`;

const getInitStep = (config: RelationshipWorkflowConfig): string => `steps:
  # Variables are the only values that carry over from one page to the next.
  - name: init
    type: data.set
    with:
      has_more: true
      index_missing: false
      iterations: 0
${getCounters(config)
  .map((counter) => `      ${counter}: 0`)
  .join('\n')}
      composite:
        size: '\${{ consts.page_size }}'
        sources: '\${{ consts.actor_sources }}'`;

/** The filter of the documents a later run reads, as the lines of a Query DSL clause. */
const getRecentWindowFilter = (window: RelationshipWorkflowWindow): string => {
  switch (window.type) {
    case 'ingested':
      return `range:
  event.ingested:
    gte: 'now-{{ consts.ingested_window_days }}d'`;
    case 'last_seen':
      return `range:
  entity.lifecycle.last_seen:
    gt: '{{ steps.last_run.output.last_success.started_at }}'`;
    case 'lookback':
      return '';
  }
};

/** The steps that decide which documents a run reads, for a window that depends on the last run. */
const getWindowSteps = (config: RelationshipWorkflowConfig): string | undefined => {
  if (!readsFromLastRun(config)) {
    return undefined;
  }
  return `  # ---- State: when this workflow last completed a run ----
  # Read from the execution history of the workflow, so nothing is stored between runs.
  - name: last_run
    type: workflow.getLastRun

  # The first run reads every document, every later run the recent ones.
  - name: first_run
    type: if
    condition: '\${{ steps.last_run.output.first_run }}'
    steps:
      - name: scan_all
        type: data.set
        with:
          window:
            match_all: {}
    else:
      - name: scan_recent
        type: data.set
        with:
          window:
${indent(getRecentWindowFilter(config.window), 12)}`;
};

/** The filters of the probe and the page query: the documents of the source within the window. */
const getSourceFilters = (config: RelationshipWorkflowConfig): string =>
  readsFromLastRun(config)
    ? `- '\${{ consts.source_filter }}'
- '\${{ variables.window }}'`
    : `- range:
    '@timestamp':
      gte: '{{ consts.lookback_window }}'
      lt: now
- '\${{ consts.source_filter }}'`;

const getIndex = ({ source }: RelationshipWorkflowConfig): string => `${source.index}-${SPACE_ID}`;

const getProbeStep = (config: RelationshipWorkflowConfig): string => `${toComment(
  '---- Probe: is there a document to write relationships from ----',
  2
)}
${toComment(
  `A run with nothing to read ends here, without paging${
    config.resetBeforeRun
      ? ' and without clearing: clearing is only safe when this run can write the relationships again'
      : ''
  }. A search over no shards found no index, which ends the run as \`index_missing\`. A failed probe fails the run.`,
  2
)}
  - name: probe
    type: elasticsearch.search
    timeout: '60s'
    with:
      index: '${getIndex(config)}'
      ignore_unavailable: true
      size: 0
      terminate_after: 1
      track_total_hits: 1
      query:
        bool:
          filter:
${indent(getSourceFilters(config), 12)}`;

const getResetStep = (config: RelationshipWorkflowConfig): string | undefined => {
  if (!config.resetBeforeRun) {
    return undefined;
  }
  return `      # ---- Reset: clear the relationships this workflow wrote before ----
      # The source reports every actor on each sync, so a target an actor no longer has is a
      # relationship that ended. Updates only add, so the relationships are cleared here and
      # written again by the pages below. A run that fails partway leaves them incomplete until
      # the next run.
      - name: reset
        type: entityStore.clearRelationships
        with:
          entity_source: '{{ consts.integration_id }}'
          relationships:
${config.relationships.map((relationship) => `            - ${relationship}`).join('\n')}`;
};

const getPageVariable = (field: string): string => `page_${getSourceName(field)}`;

/** The values a page holds for one actor field. */
const getPageValues = (field: string): string =>
  `${PAGE_BUCKETS} | map: "key" | map: "${getSourceName(field)}" | compact | uniq`;

/** The steps that keep the actor values of a page, for a query that takes them as parameters. */
const getPageValueSteps = ({ source, targets }: RelationshipWorkflowConfig): string | undefined => {
  if (!targets.pageValuesAsParams) {
    return undefined;
  }
  const [first, ...rest] = source.actorFields.map((field) => `variables.${getPageVariable(field)}`);
  return `              - name: page_fields
                type: data.set
                with:
${source.actorFields
  .map((field) => `                  ${getPageVariable(field)}: '\${{ ${getPageValues(field)} }}'`)
  .join('\n')}

              # Every actor value of the page, as the parameters of the targets query.
              - name: page_values
                type: data.set
                with:
                  page_values: '\${{ ${[
                    first,
                    ...rest.map((value) => `concat: ${value}`),
                    'uniq',
                  ].join(' | ')} }}'`;
};

/** The filter of the targets query: the documents within the window that name an actor of the page. */
const getTargetsFilter = ({
  source,
  targets,
  window,
}: RelationshipWorkflowConfig): string => `filter:
  bool:
    filter:${
      window.type === 'lookback'
        ? `
      - range:
          '@timestamp':
            gte: '{{ consts.lookback_window }}'
            lt: now`
        : ''
    }
      - bool:
          should:
${source.actorFields
  .map(
    (field) => `            - terms:
                ${field}: '\${{ ${
                  targets.pageValuesAsParams
                    ? `variables.${getPageVariable(field)}`
                    : getPageValues(field)
                } }}'`
  )
  .join('\n')}
          minimum_should_match: 1`;

/** The condition a later run adds to the query, which narrows it like the page query. */
const getRecentWindowCondition = (window: RelationshipWorkflowWindow): string[] => {
  switch (window.type) {
    case 'ingested':
      return [
        '{%- unless steps.last_run.output.first_run %}',
        '    AND event.ingested >= NOW() - {{ consts.ingested_window_days }} day',
        '{%- endunless %}',
      ];
    case 'last_seen':
      return [
        '{%- unless steps.last_run.output.first_run %}',
        '    AND entity.lifecycle.last_seen > "{{ steps.last_run.output.last_success.started_at }}"',
        '{%- endunless %}',
      ];
    case 'lookback':
      return [];
  }
};

const getEntityIds = (entityIds: readonly EntityIdColumn[]): string =>
  entityIds
    .map(({ entityType, column, filterDocuments, expand }) =>
      [
        `- entity_type: ${entityType}`,
        `  column: ${column}`,
        ...(filterDocuments === false ? ['  filter_documents: false'] : []),
        ...(expand ? ['  expand: true'] : []),
      ].join('\n')
    )
    .join('\n');

/** The input of the targets query step, besides its filter. */
const getTargetsQuery = (config: RelationshipWorkflowConfig): string => {
  const { targets, relationships, window } = config;
  const source = [
    `FROM ${getIndex(config)}`,
    `| WHERE ${targets.where}`,
    ...getRecentWindowCondition(window),
  ].join('\n');
  const commands = [
    targets.commands,
    `| LIMIT {{ consts.${targets.rowLimit ? 'targets_limit' : 'page_size'} }}`,
    `| KEEP actorUserId, ${relationships.join(', ')}`,
  ].join('\n');
  const params = targets.pageValuesAsParams ? [`params: '\${{ variables.page_values }}'`] : [];

  if (!targets.entityIds) {
    return [
      ...params,
      'query: |',
      indent(['SET unmapped_fields="nullify";', source, commands].join('\n'), 2),
    ].join('\n');
  }
  return [
    ...params,
    'source: |',
    indent(source, 2),
    'entity_ids:',
    indent(getEntityIds(targets.entityIds), 2),
    ...(targets.hostScopedUsers ? ['host_scoped_users: true'] : []),
    'commands: |',
    indent(commands, 2),
  ].join('\n');
};

const getPageSteps = (config: RelationshipWorkflowConfig): string => {
  const { targets, relationships, window } = config;
  const row = ['actorUserId', ...relationships].join(', ');

  const pageValueSteps = getPageValueSteps(config);

  return `${
    pageValueSteps ? `${pageValueSteps}\n\n` : ''
  }              # ---- Query: the targets of each actor of the page ----
${toComment(targets.comment, 14)}
              - name: query_targets
                type: ${targets.entityIds ? 'entityStore.esqlQuery' : 'elasticsearch.esql.query'}
                timeout: '60s'
                with:
${indent(getTargetsFilter(config), 18)}
${indent(getTargetsQuery(config), 18)}

              # ---- Postprocess: one record per actor ----
${toComment(
  `A row is [${row}], with the targets of each relationship as one list. VALUES() returns no targets as null and a single target as a string; \`concat\` turns both into a list. The update step leaves a relationship without targets as it is.`,
  14
)}
              - name: postprocess
                type: data.map
                items: '\${{ steps.query_targets.output.values }}'
                with:
                  fields:
                    entity_id: '\${{ item[0] }}'
                    relationships:
${relationships
  .map(
    (relationship, position) =>
      `                      ${relationship}: '\${{ item[${position + 1}] | concat }}'`
  )
  .join('\n')}

              # ---- Update: the relationships of the actors that are in the Entity Store ----${
                config.validateTargetIds
                  ? `
              # A target is not always an entity of the store, so the targets that are not are left
              # out.`
                  : ''
              }
              - name: update
                type: entityStore.updateRelationships
                with:
                  entity_source: '{{ consts.integration_id }}'${
                    window.type === 'lookback'
                      ? `
                  lookback_window: '{{ consts.lookback_window }}'`
                      : `
                  # The run has no \`@timestamp\` window.
                  lookback_window: ''`
                  }${
                    config.validateTargetIds
                      ? `
                  validate_target_ids: true`
                      : ''
                  }
                  records: '\${{ steps.postprocess.output }}'

              - name: count_writes
                type: data.set
                with:
${getWriteCounters(config)
  .map(
    ([counter, added]) =>
      `                  ${counter}: '\${{ variables.${counter} | plus: ${added} }}'`
  )
  .join('\n')}`;
};

const getPagesStep = (config: RelationshipWorkflowConfig): string => {
  const resetStep = getResetStep(config);

  return `  - name: has_source
    type: if
    condition: '\${{ steps.probe.output.hits.total.value > 0 }}'
    steps:
${resetStep ? `${resetStep}\n\n` : ''}      # One pass per page of actors. A run that is still paging at the limit ends as \`partial\`.
      - name: pages
        type: while
        condition: '\${{ variables.has_more }}'
        max-iterations:
          limit: 1000
          on-limit: continue
        steps:
          # ---- Query: a page of actors ----
          - name: query_actors
            type: elasticsearch.search
            timeout: '60s'
            with:
              index: '${getIndex(config)}'
              # A missing index ends the run as \`index_missing\` instead of failing it.
              ignore_unavailable: true
              size: 0
              query:
                bool:
                  filter:
${indent(getSourceFilters(config), 20)}
              aggs:
                actors:
                  composite: '\${{ variables.composite }}'

          # Counted before the page is processed, so a run that fails on it still reports it. A
          # page without an \`after_key\` is the last one, and a search over no shards found no
          # index.
          - name: count_actors
            type: data.set
            with:
              iterations: '\${{ variables.iterations | plus: 1 }}'
              scanned: '\${{ variables.scanned | plus: ${PAGE_BUCKETS}.size }}'
              index_missing: '\${{ steps.query_actors.output._shards.total == 0 }}'
              has_more: '\${{ steps.query_actors.output.aggregations.actors.after_key != blank }}'
              composite:
                size: '\${{ consts.page_size }}'
                sources: '\${{ consts.actor_sources }}'
                after: '\${{ steps.query_actors.output.aggregations.actors.after_key }}'

          - name: has_actors
            type: if
            condition: '\${{ ${PAGE_BUCKETS}.size > 0 }}'
            steps:
${getPageSteps(config)}
    else:
      - name: nothing_to_read
        type: data.set
        with:
          has_more: false
          index_missing: '\${{ steps.probe.output._shards.total == 0 }}'`;
};

const getSummarySteps = (config: RelationshipWorkflowConfig): string => {
  const counters = getCounters(config)
    .map((counter) => `      ${counter}: '\${{ variables.${counter} }}'`)
    .join('\n');

  return `  - name: summarize
    type: data.set
    with:
      outcome: '{% if variables.index_missing %}index_missing{% elsif variables.has_more %}partial{% elsif variables.scanned == 0 %}empty{% else %}producing{% endif %}'

  # ---- Telemetry: the summary of the run ----
  - name: report
    type: entityStore.reportMaintainerRun
    with:
      maintainer_id: '{{ consts.maintainer_id }}'
      source_id: '{{ consts.integration_id }}'
      outcome: '{{ variables.outcome }}'
      iterations: '\${{ variables.iterations }}'
      truncated: '\${{ variables.has_more }}'
${counters}
    # Telemetry never fails a run that wrote its relationships.
    on-failure:
      continue: true

  - name: result
    type: workflow.output
    with:
      outcome: '{{ variables.outcome }}'
      truncated: '\${{ variables.has_more }}'
      iterations: '\${{ variables.iterations }}'
${counters}`;
};

/**
 * Builds the workflow of one relationship maintainer and integration: probe the source, page over
 * its actors, query the targets of each page, and write them to the Entity Store.
 */
export const buildRelationshipWorkflowYaml = (config: RelationshipWorkflowConfig): string => {
  const windowSteps = getWindowSteps(config);
  const steps = [
    getInitStep(config),
    ...(windowSteps ? [windowSteps] : []),
    getProbeStep(config),
    getPagesStep(config),
    getSummarySteps(config),
  ].join('\n\n');

  return `${[
    getHeader(config),
    getSettings(config),
    getConsts(config),
    getOutputs(config),
    TRIGGERS,
    steps,
  ].join('\n')}\n`;
};
