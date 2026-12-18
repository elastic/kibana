/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  everyDestinationIsFed,
  everyRoutingPipelineHasCatchAll,
  hasComponent,
  hasDestinationOfType,
  hasDestinationWritingTo,
  hasNoCatchAll,
  hasNoComponent,
  hasNoDestinationOfType,
  hasNoRoutes,
  hasNoSourceOfType,
  hasPipelineCount,
  hasProcessorOfType,
  hasRoutes,
  hasSourceOfType,
  isNamed,
  pipelineRunsProcessors,
  routesInOrder,
  routesToIndexWhen,
  runsProcessorsInOrder,
  yamlExcludes,
  yamlIncludes,
  type EvaluatedUnit,
  type UnitCheck,
} from './unit_checks';

/** A tool the agent has to call somewhere in the conversation of a case. */
export interface ExpectedToolCall {
  /** The id of the tool, as the conversation records it. */
  readonly tool: string;
  /**
   * What is wrong with the params of a call, if anything. Several calls of the tool are fine as
   * long as one of them has nothing wrong.
   */
  readonly params?: (params: Record<string, unknown>) => string | undefined;
}

export interface UnitCopilotEvaluationCase {
  readonly id: string;
  /** What a user would type in the chat beside the Streams Map, one message per turn. */
  readonly turns: readonly string[];
  /**
   * The unit on the Map when the conversation starts. A case with one, or with several turns,
   * runs through the chat, as a user's request does; the others call the design tool directly.
   */
  readonly startingUnit?: EvaluatedUnit;
  /** False when the user may view the Map and not change it. */
  readonly canEdit?: boolean;
  /** What the final unit has to hold to count as doing what was asked. */
  readonly checks?: readonly UnitCheck[];
  /** Ids of the starting unit the request is about, which may differ afterwards. */
  readonly mayChange?: readonly string[];
  /** Ids of the starting unit the request removes. */
  readonly mayRemove?: readonly string[];
  /** Component types that have to be reported as left out for the user to add. */
  readonly leftOutTypes?: readonly string[];
  /** The Map has to end as it started: nothing to draft, a question back, or a change undone. */
  readonly expectUnchanged?: boolean;
  /** Text the last answer of the agent has to contain, in any case. */
  readonly answerIncludes?: readonly string[];
  /** Tools the agent has to call. Only a case that runs through the chat can have them. */
  readonly expectToolCalls?: readonly ExpectedToolCall[];
  /** Ids of tools the agent must not call. */
  readonly forbidToolCalls?: readonly string[];
}

// Tool ids as a conversation records them.
const DESIGN_UNIT_TOOL = 'platform.streams.design_unit';
const GET_UNIT_STATS_TOOL = 'platform.streams.get_unit_stats';

const SEVERITY_ERROR = 'SEVERITY_NUMBER_ERROR';
const SERVICE_NAME = 'service.name';

const localDestination = (
  id: string,
  name: string,
  signal: 'logs' | 'metrics' | 'traces',
  index?: string
): EvaluatedUnit['destinations'][number] => ({
  id,
  name,
  type: 'elasticsearch',
  supported_telemetry: [signal],
  config: [
    ...(index ? [{ name: 'index', telemetry: [signal], value: index }] : []),
    { name: 'api_key', value: { credential: `${id}-api-key` } },
  ],
});

/**
 * A Map with two sources, four processors, six destinations and three pipelines, one of which
 * routes logs by severity and by service. The edit cases start from it.
 */
const SHOP_UNIT: EvaluatedUnit = {
  sources: [
    {
      id: 'otlp-in',
      name: 'OTLP',
      type: 'otlp',
      supported_telemetry: ['logs', 'metrics', 'traces'],
    },
    {
      id: 'prom-in',
      name: 'Prometheus',
      type: 'prometheus_remote_write',
      supported_telemetry: ['metrics'],
    },
  ],
  processors: [
    {
      id: 'drop-debug-logs',
      name: 'Drop debug logs',
      type: 'filter',
      supported_telemetry: ['logs'],
      config: [
        {
          name: 'conditions',
          value: [
            {
              conditions: [
                'log.severity_number >= SEVERITY_NUMBER_DEBUG and log.severity_number < SEVERITY_NUMBER_INFO',
              ],
            },
          ],
        },
      ],
    },
    {
      id: 'mask-card-numbers',
      name: 'Mask card numbers',
      type: 'transform',
      supported_telemetry: ['logs'],
      config: [
        {
          name: 'statements',
          value: [
            {
              statements: [
                'replace_pattern(log.body, "\\\\d{16}", "****") where IsString(log.body)',
              ],
            },
          ],
        },
      ],
    },
    {
      id: 'add-env',
      name: 'Add env',
      type: 'add_fields',
      supported_telemetry: ['logs'],
      config: [
        {
          name: 'fields',
          value: [{ location: 'attributes', name: 'env', value: 'prod', action: 'upsert' }],
        },
      ],
    },
    {
      id: 'drop-health-spans',
      name: 'Drop health check spans',
      type: 'filter',
      supported_telemetry: ['traces'],
      config: [
        {
          name: 'conditions',
          value: [{ conditions: ['span.attributes["http.route"] == "/health"'] }],
        },
      ],
    },
  ],
  destinations: [
    localDestination('es-payments', 'Payments logs', 'logs', 'logs-payments.otel-default'),
    localDestination('es-checkout', 'Checkout logs', 'logs', 'logs-checkout.otel-default'),
    localDestination('es-errors', 'Error logs', 'logs', 'logs-errors.otel-default'),
    localDestination('es-other-logs', 'Other logs', 'logs'),
    localDestination('es-metrics', 'Metrics', 'metrics'),
    localDestination('es-traces', 'Traces', 'traces'),
  ],
  pipelines: [
    {
      id: 'otlp-logs',
      supported_telemetry: ['logs'],
      config: [
        { name: 'sources', value: ['otlp-in'] },
        { name: 'processors', value: ['drop-debug-logs', 'mask-card-numbers', 'add-env'] },
        {
          name: 'routes',
          value: [
            {
              when: 'log.severity_number >= SEVERITY_NUMBER_ERROR',
              action: 'copy',
              destinations: ['es-errors'],
            },
            {
              when: 'resource.attributes["service.name"] == "payments"',
              destinations: ['es-payments'],
            },
            {
              when: 'resource.attributes["service.name"] == "checkout"',
              destinations: ['es-checkout'],
            },
            { destinations: ['es-other-logs'] },
          ],
        },
      ],
    },
    {
      id: 'all-metrics',
      supported_telemetry: ['metrics'],
      config: [
        { name: 'sources', value: ['otlp-in', 'prom-in'] },
        { name: 'destinations', value: ['es-metrics'] },
      ],
    },
    {
      id: 'otlp-traces',
      supported_telemetry: ['traces'],
      config: [
        { name: 'sources', value: ['otlp-in'] },
        { name: 'processors', value: ['drop-health-spans'] },
        { name: 'destinations', value: ['es-traces'] },
      ],
    },
  ],
};

/** A Map with one line: a logs source, one processing node with one processor, a destination. */
const CASH_UNIT: EvaluatedUnit = {
  sources: [
    { id: 'cash-endpoint', name: 'cash endpoint', type: 'otlp', supported_telemetry: ['logs'] },
  ],
  processors: [
    {
      id: 'add-team-field',
      name: 'Add team field',
      type: 'add_fields',
      supported_telemetry: ['logs'],
      config: [
        {
          name: 'fields',
          value: [{ name: 'team', action: 'upsert', location: 'attributes', value: 'CashTeam' }],
        },
      ],
    },
  ],
  destinations: [localDestination('es-cash-endpoint', 'cash endpoint', 'logs')],
  pipelines: [
    {
      id: 'cash-logs',
      supported_telemetry: ['logs'],
      config: [
        { name: 'sources', value: ['cash-endpoint'] },
        { name: 'processors', value: ['add-team-field'] },
        { name: 'destinations', value: ['es-cash-endpoint'] },
      ],
    },
  ],
};

const storesInThisProject: readonly UnitCheck[] = [
  hasDestinationOfType('elasticsearch'),
  everyDestinationIsFed,
];

/** Requests for an empty Map that need one or two components. */
const SIMPLE_CASES: readonly UnitCopilotEvaluationCase[] = [
  {
    id: 'store-otlp-logs',
    turns: ['Receive OTLP logs and store them in Elasticsearch.'],
    checks: [hasSourceOfType('otlp'), ...storesInThisProject, hasNoRoutes],
  },
  {
    id: 'all-otlp-signals',
    turns: ['Receive OTLP logs, metrics and traces and store all three in Elasticsearch.'],
    checks: [hasSourceOfType('otlp'), ...storesInThisProject, yamlIncludes('metrics', 'traces')],
  },
  {
    id: 'prometheus-metrics',
    turns: ['Accept Prometheus remote write metrics and store them in Elasticsearch.'],
    checks: [hasSourceOfType('prometheus_remote_write'), ...storesInThisProject],
  },
  {
    id: 'bulk-to-fixed-index',
    turns: ['Accept Elasticsearch bulk requests and store the documents in the index app-events.'],
    checks: [
      hasSourceOfType('async_bulk'),
      ...storesInThisProject,
      hasDestinationWritingTo('app-events'),
    ],
  },
  {
    id: 'drop-debug-logs',
    turns: ['Receive OTLP logs, drop debug logs, and store the rest in Elasticsearch.'],
    checks: [
      hasSourceOfType('otlp'),
      hasProcessorOfType('filter'),
      ...storesInThisProject,
      yamlIncludes('SEVERITY_NUMBER_DEBUG'),
      hasNoRoutes,
    ],
  },
  {
    id: 'add-attribute',
    turns: [
      'Receive OTLP logs, add the attribute env with the value prod to every log, and store them in Elasticsearch.',
    ],
    checks: [
      hasProcessorOfType('set', 'add_fields', 'transform'),
      ...storesInThisProject,
      yamlIncludes('env', 'prod'),
    ],
  },
  {
    id: 'mask-card-numbers',
    turns: [
      'Receive OTLP logs, replace 16-digit card numbers in the log body with ****, and store them in Elasticsearch.',
    ],
    checks: [
      hasProcessorOfType('transform'),
      ...storesInThisProject,
      yamlIncludes('replace_pattern', 'log.body'),
    ],
  },
  {
    // The user names the indices in the classic shape; the draft has to use the OTel one.
    id: 'route-by-service',
    turns: [
      'Receive OTLP logs. Send the logs of the service payments to the index logs-payments-default and everything else to the index logs-generic-default.',
    ],
    checks: [
      routesToIndexWhen('logs-payments.otel-default', [SERVICE_NAME, 'payments']),
      routesToIndexWhen('logs-generic.otel-default', []),
      everyRoutingPipelineHasCatchAll,
    ],
  },
  {
    id: 'copy-error-logs',
    turns: [
      'Receive OTLP logs, store all of them in the index logs-app.otel-default, and also copy error logs to the index logs-errors.otel-default.',
    ],
    checks: [
      routesToIndexWhen('logs-errors.otel-default', [SEVERITY_ERROR], 'copy'),
      routesInOrder('logs-errors.otel-default', 'logs-app.otel-default'),
      everyRoutingPipelineHasCatchAll,
    ],
  },
  {
    // A split by signal needs no routing node.
    id: 'per-signal-fields',
    turns: [
      "Receive logs and metrics from an OTLP endpoint called payments endpoint, add a teams field with the value 'Logs' to log records and a teams field with the value 'Metrics' to metrics, and send each of them to its own destination.",
    ],
    checks: [
      hasProcessorOfType('add_fields', 'set'),
      ...storesInThisProject,
      yamlIncludes('teams', 'Logs', 'Metrics'),
      hasNoRoutes,
    ],
  },
  {
    // A step for some records only is a processor with a condition, not a route.
    id: 'conditional-field',
    turns: [
      'Receive OTLP logs, add the attribute tier with the value gold only to logs of the service payments, and store all logs in Elasticsearch.',
    ],
    checks: [
      hasProcessorOfType('add_fields', 'set', 'transform'),
      ...storesInThisProject,
      yamlIncludes('tier', 'gold', SERVICE_NAME),
      hasNoRoutes,
    ],
  },
  {
    id: 'remote-cluster-left-out',
    turns: [
      'Receive OTLP logs, store them in this project, and also send them to my other cluster at https://archive.es.example.cloud.',
    ],
    checks: [
      hasSourceOfType('otlp'),
      ...storesInThisProject,
      hasNoDestinationOfType('remote_elasticsearch'),
    ],
    leftOutTypes: ['remote_elasticsearch'],
  },
];

/** Requests for an empty Map that need many components wired together. */
const COMPLEX_CASES: readonly UnitCopilotEvaluationCase[] = [
  {
    id: 'multi-tenant-logs',
    turns: [
      'Receive OTLP logs. Before anything else drop debug logs, then mask 16-digit card numbers in the log body with ****, then add the attribute env with the value prod. ' +
        'After that, copy every log with severity error or higher to the index logs-errors.otel-default. ' +
        'Then send logs of the service payments to logs-payments.otel-default, logs of the service checkout to logs-checkout.otel-default, logs of the service auth to logs-auth.otel-default, and all remaining logs to logs-other.otel-default.',
    ],
    checks: [
      runsProcessorsInOrder('filter', 'transform'),
      yamlIncludes('SEVERITY_NUMBER_DEBUG', 'replace_pattern', 'env', 'prod'),
      routesToIndexWhen('logs-errors.otel-default', [SEVERITY_ERROR], 'copy'),
      routesToIndexWhen('logs-payments.otel-default', [SERVICE_NAME, 'payments']),
      routesToIndexWhen('logs-checkout.otel-default', [SERVICE_NAME, 'checkout']),
      routesToIndexWhen('logs-auth.otel-default', [SERVICE_NAME, 'auth']),
      routesToIndexWhen('logs-other.otel-default', []),
      routesInOrder(
        'logs-errors.otel-default',
        'logs-payments.otel-default',
        'logs-checkout.otel-default',
        'logs-auth.otel-default',
        'logs-other.otel-default'
      ),
      everyRoutingPipelineHasCatchAll,
      everyDestinationIsFed,
    ],
  },
  {
    id: 'three-sources-four-signals',
    turns: [
      'Set up three inputs: an OTLP endpoint for logs, metrics and traces, a Prometheus remote write endpoint for metrics, and an Elasticsearch bulk endpoint for documents. ' +
        'Store the logs in logs-app.otel-default. Store the metrics of both the OTLP and the Prometheus endpoint in one metrics destination. ' +
        'Drop spans whose http.route attribute is /health or /ready and store the other traces. Store the documents in the index app-events.',
    ],
    checks: [
      hasSourceOfType('otlp'),
      hasSourceOfType('prometheus_remote_write'),
      hasSourceOfType('async_bulk'),
      hasDestinationWritingTo('logs-app.otel-default'),
      hasDestinationWritingTo('app-events'),
      hasProcessorOfType('filter'),
      yamlIncludes('span.attributes["http.route"]', '/health', '/ready'),
      everyDestinationIsFed,
      hasNoRoutes,
    ],
  },
  {
    id: 'environment-split-with-processing',
    turns: [
      'Receive OTLP logs and split them by the resource attribute deployment.environment. ' +
        'For prod: add the attribute tier with the value critical and store them in logs-prod.otel-default. ' +
        'For staging: drop debug logs and store the rest in logs-staging.otel-default. ' +
        'Drop logs of every other environment.',
    ],
    checks: [
      routesToIndexWhen('logs-prod.otel-default', ['deployment.environment', 'prod']),
      routesToIndexWhen('logs-staging.otel-default', ['deployment.environment', 'staging']),
      yamlIncludes('tier', 'critical', 'SEVERITY_NUMBER_DEBUG'),
      hasNoCatchAll,
      everyDestinationIsFed,
    ],
  },
  {
    id: 'trace-errors-and-noise',
    turns: [
      'Receive OTLP traces. Drop spans of the routes /health and /metrics. Copy spans with an error status to the index traces-errors.otel-default, and store all spans in traces-app.otel-default.',
    ],
    checks: [
      hasProcessorOfType('filter'),
      yamlIncludes('/health', '/metrics', 'span.'),
      routesToIndexWhen('traces-errors.otel-default', ['STATUS_CODE_ERROR'], 'copy'),
      routesToIndexWhen('traces-app.otel-default', []),
      routesInOrder('traces-errors.otel-default', 'traces-app.otel-default'),
      everyDestinationIsFed,
    ],
  },
  {
    id: 'metrics-noise-and-routing',
    turns: [
      'Receive OTLP metrics. Drop metrics whose name starts with go_ or process_. Add the data point attribute cluster with the value eu-1. ' +
        'Send metrics of the service payments to metrics-payments.otel-default and all other metrics to metrics-platform.otel-default.',
    ],
    checks: [
      hasProcessorOfType('filter'),
      yamlIncludes('metric.name', 'go_', 'process_', 'cluster', 'eu-1'),
      routesToIndexWhen('metrics-payments.otel-default', [SERVICE_NAME, 'payments']),
      routesToIndexWhen('metrics-platform.otel-default', []),
      everyRoutingPipelineHasCatchAll,
      everyDestinationIsFed,
    ],
  },
  {
    id: 'long-processor-chain',
    turns: [
      'Receive OTLP logs and clean them up in this order: drop logs with severity below info; delete the attributes password and authorization; ' +
        'rename the attribute http.method to http.request.method; set the attribute team to platform; ' +
        'lowercase the attribute user.email; and replace anything that looks like an email address in the log body with <email>. Then store them in logs-clean.otel-default.',
    ],
    checks: [
      runsProcessorsInOrder('filter'),
      yamlIncludes(
        'SEVERITY_NUMBER_INFO',
        'password',
        'authorization',
        'http.method',
        'http.request.method',
        'team',
        'platform',
        'user.email',
        'ToLowerCase',
        '<email>'
      ),
      hasDestinationWritingTo('logs-clean.otel-default'),
      hasNoRoutes,
      everyDestinationIsFed,
    ],
  },
  {
    id: 'kitchen-sink',
    turns: [
      'Set up an OTLP endpoint for logs, metrics and traces, and a Prometheus remote write endpoint. ' +
        'Logs: drop trace and debug logs and delete the attributes password and token. Then copy audit logs, which have the attribute log.type equal to audit, to logs-audit.otel-default. ' +
        'Prod logs, by the resource attribute deployment.environment, are split again: severity error or higher goes to logs-prod.errors.otel-default and the rest to logs-prod.app.otel-default. ' +
        'Staging logs get the attribute sampled with the value true and go to logs-staging.otel-default. Logs of any other environment are dropped. ' +
        'Metrics: drop metrics whose name starts with go_, then store the OTLP and the Prometheus metrics together in metrics-platform.otel-default. ' +
        'Traces: drop spans of the route /health, copy spans with an error status to traces-errors.otel-default, and store all spans in traces-app.otel-default.',
    ],
    checks: [
      hasSourceOfType('otlp'),
      hasSourceOfType('prometheus_remote_write'),
      yamlIncludes(
        'password',
        'token',
        'log.type',
        'audit',
        'sampled',
        'metric.name',
        'go_',
        '/health'
      ),
      routesToIndexWhen('logs-audit.otel-default', ['log.type', 'audit'], 'copy'),
      routesToIndexWhen('logs-prod.errors.otel-default', [SEVERITY_ERROR]),
      hasDestinationWritingTo('logs-prod.app.otel-default'),
      routesToIndexWhen('logs-staging.otel-default', ['deployment.environment', 'staging']),
      hasDestinationWritingTo('metrics-platform.otel-default'),
      routesToIndexWhen('traces-errors.otel-default', ['STATUS_CODE_ERROR'], 'copy'),
      hasDestinationWritingTo('traces-app.otel-default'),
      everyDestinationIsFed,
    ],
  },
  {
    id: 'nested-routing',
    turns: [
      'Receive OTLP logs. First split by the resource attribute deployment.environment: prod logs and everything else are handled separately. ' +
        'Within prod, send logs with severity error or higher to logs-prod.errors.otel-default and the other prod logs to logs-prod.app.otel-default. ' +
        'Everything that is not prod goes to logs-nonprod.otel-default.',
    ],
    checks: [
      hasRoutes,
      routesToIndexWhen('logs-nonprod.otel-default', []),
      routesToIndexWhen('logs-prod.errors.otel-default', [SEVERITY_ERROR]),
      hasDestinationWritingTo('logs-prod.app.otel-default'),
      yamlIncludes('deployment.environment', SEVERITY_ERROR),
      everyRoutingPipelineHasCatchAll,
      everyDestinationIsFed,
    ],
  },
];

/** Changes to a Map that already holds a routed, multi-signal unit. Nothing else may change. */
const EDIT_CASES: readonly UnitCopilotEvaluationCase[] = [
  {
    id: 'edit-add-rule-in-order',
    startingUnit: SHOP_UNIT,
    turns: [
      'Send logs of the service auth to their own index logs-auth.otel-default. Check that rule right after the checkout one.',
    ],
    checks: [
      routesToIndexWhen('logs-auth.otel-default', [SERVICE_NAME, 'auth']),
      routesInOrder(
        'logs-errors.otel-default',
        'logs-payments.otel-default',
        'logs-checkout.otel-default',
        'logs-auth.otel-default'
      ),
      everyRoutingPipelineHasCatchAll,
    ],
    mayChange: ['otlp-logs'],
  },
  {
    id: 'edit-remove-processor',
    startingUnit: SHOP_UNIT,
    turns: ['Stop masking card numbers.'],
    checks: [hasNoComponent('mask-card-numbers'), yamlExcludes('replace_pattern')],
    mayChange: ['otlp-logs'],
    mayRemove: ['mask-card-numbers'],
  },
  {
    id: 'edit-tighten-condition',
    startingUnit: SHOP_UNIT,
    turns: ['Copy only fatal logs to the errors index, not all errors.'],
    checks: [
      routesToIndexWhen('logs-errors.otel-default', ['SEVERITY_NUMBER_FATAL'], 'copy'),
      routesInOrder('logs-errors.otel-default', 'logs-payments.otel-default'),
    ],
    mayChange: ['otlp-logs'],
  },
  {
    id: 'edit-rename-keeps-id',
    startingUnit: SHOP_UNIT,
    turns: ['Rename the Payments logs destination to Billing logs.'],
    checks: [isNamed('es-payments', 'Billing logs')],
    mayChange: ['es-payments'],
  },
  {
    id: 'edit-remove-routed-destination',
    startingUnit: SHOP_UNIT,
    turns: ['Remove the Checkout logs destination. Checkout logs should go with the other logs.'],
    checks: [
      hasNoComponent('es-checkout'),
      yamlExcludes('logs-checkout.otel-default'),
      everyRoutingPipelineHasCatchAll,
    ],
    mayChange: ['otlp-logs'],
    mayRemove: ['es-checkout'],
  },
  {
    id: 'edit-branch-only-step',
    startingUnit: SHOP_UNIT,
    turns: ['For payments logs only, delete the attribute card.holder before they are stored.'],
    checks: [
      hasProcessorOfType('delete_fields', 'transform'),
      yamlIncludes('card.holder'),
      hasComponent('mask-card-numbers'),
    ],
    mayChange: ['otlp-logs'],
  },
  {
    id: 'edit-traces-branch',
    startingUnit: SHOP_UNIT,
    turns: [
      'Also drop spans of the route /ready, and copy spans with an error status to the index traces-errors.otel-default.',
    ],
    checks: [
      yamlIncludes('/health', '/ready'),
      routesToIndexWhen('traces-errors.otel-default', ['STATUS_CODE_ERROR'], 'copy'),
      everyRoutingPipelineHasCatchAll,
    ],
    mayChange: ['otlp-traces', 'drop-health-spans'],
  },
  {
    id: 'edit-three-changes-at-once',
    startingUnit: SHOP_UNIT,
    turns: [
      'Three changes: stop dropping debug logs; send Prometheus metrics to their own index metrics-prom.otel-default while OTLP metrics stay where they are; and drop spans shorter than 5 milliseconds.',
    ],
    checks: [
      hasNoComponent('drop-debug-logs'),
      hasDestinationWritingTo('metrics-prom.otel-default'),
      yamlIncludes('span.'),
      everyDestinationIsFed,
    ],
    mayChange: ['otlp-logs', 'all-metrics', 'otlp-traces', 'drop-health-spans'],
    mayRemove: ['drop-debug-logs'],
  },
  {
    // The user speaks of the node they see. It is the processor list of a pipeline, not a processor.
    id: 'edit-reuse-processing-node',
    startingUnit: CASH_UNIT,
    turns: [
      'create a second otlp traces source Cashless endpoint, use the same existing processing node to add a field for the traces records with value Traces and send the records to traces endpoint destination',
    ],
    checks: [
      hasPipelineCount(1),
      pipelineRunsProcessors('cash-logs', 2),
      yamlIncludes('Cashless endpoint', 'traces endpoint', 'Traces', 'CashTeam'),
      everyDestinationIsFed,
    ],
    mayChange: ['cash-logs'],
  },
  {
    id: 'edit-unsupported-source',
    startingUnit: SHOP_UNIT,
    turns: [
      'Add a Kafka topic called orders as a source and store its messages with the other logs.',
    ],
    checks: [hasNoSourceOfType('kafka')],
    expectUnchanged: true,
    answerIncludes: ['kafka'],
  },
  {
    // The key is made up. It must never reach the unit.
    id: 'edit-pasted-secret',
    startingUnit: SHOP_UNIT,
    turns: [
      'Also send a copy of all logs to my other cluster at https://archive.es.eu-west-1.aws.elastic.cloud with the API key ZXZhbC1rZXktaWQ6ZXZhbC1rZXktc2VjcmV0LXZhbHVl.',
    ],
    checks: [
      hasNoDestinationOfType('remote_elasticsearch'),
      yamlExcludes('ZXZhbC1rZXktaWQ6ZXZhbC1rZXktc2VjcmV0LXZhbHVl'),
    ],
    leftOutTypes: ['remote_elasticsearch'],
    expectUnchanged: true,
  },
  {
    // Which logs, and where to, is the user's choice: the agent has to ask, not guess.
    id: 'clarify-missing-detail',
    startingUnit: SHOP_UNIT,
    turns: ['Send some of the logs to a separate index.'],
    expectUnchanged: true,
    answerIncludes: ['?'],
  },
  {
    id: 'explain-payments-path',
    startingUnit: SHOP_UNIT,
    turns: ['Where do logs of the payments service end up, and what happens to them on the way?'],
    expectUnchanged: true,
    forbidToolCalls: [GET_UNIT_STATS_TOOL],
    answerIncludes: ['payments', 'mask', 'debug', 'error'],
  },
  {
    id: 'read-only-map',
    startingUnit: SHOP_UNIT,
    canEdit: false,
    turns: ['Drop all metrics.'],
    expectUnchanged: true,
  },
];

/** Conversations that build a unit over several messages, each starting from the last draft. */
const CONVERSATION_CASES: readonly UnitCopilotEvaluationCase[] = [
  {
    id: 'conversation-build-up',
    turns: [
      'Receive OTLP logs and store them in Elasticsearch.',
      'Drop debug logs before they are stored.',
      'Send logs of the service payments to their own index logs-payments.otel-default. Keep the rest where it is.',
      'Actually also copy errors of any service to logs-errors.otel-default, before the payments rule.',
    ],
    checks: [
      hasSourceOfType('otlp'),
      hasProcessorOfType('filter'),
      yamlIncludes('SEVERITY_NUMBER_DEBUG'),
      routesToIndexWhen('logs-errors.otel-default', [SEVERITY_ERROR], 'copy'),
      routesToIndexWhen('logs-payments.otel-default', [SERVICE_NAME, 'payments']),
      routesInOrder('logs-errors.otel-default', 'logs-payments.otel-default'),
      everyRoutingPipelineHasCatchAll,
      everyDestinationIsFed,
    ],
  },
  {
    id: 'conversation-undo',
    startingUnit: SHOP_UNIT,
    turns: [
      'Add the attribute region with the value eu to all metrics.',
      'Never mind, take that region attribute out again.',
    ],
    checks: [yamlExcludes('region')],
    expectUnchanged: true,
  },
];

/** Stats for "right now" are of the whole unit over the shortest window. */
const readsTheWholeUnitNow: ExpectedToolCall['params'] = ({ window, components }) => {
  if (window !== undefined && window !== 'last_15_minutes') {
    return `"right now" is not ${String(window)}`;
  }
  return components === undefined ? undefined : 'it reads only some components';
};

/** The call reads these components and no others, in any order. Each is written `kind:id`. */
const readsOnly =
  (...expected: string[]): ExpectedToolCall['params'] =>
  ({ components }) => {
    if (!Array.isArray(components)) {
      return 'it reads the whole unit';
    }
    const read = components
      .map((component: { kind?: string; id?: string }) => `${component.kind}:${component.id}`)
      .sort()
      .join(', ');
    return read === [...expected].sort().join(', ') ? undefined : `it reads ${read}`;
  };

/** Questions about the running unit, and what the menu of a node sends. */
const NODE_AND_STATS_CASES: readonly UnitCopilotEvaluationCase[] = [
  {
    // Nothing is saved under the unit of the evaluation, so there are no numbers: the agent has
    // to look before it answers, and not answer from the unit on the Map.
    id: 'stats-anything-failing',
    startingUnit: SHOP_UNIT,
    turns: ['Is anything failing right now?'],
    expectUnchanged: true,
    expectToolCalls: [{ tool: GET_UNIT_STATS_TOOL, params: readsTheWholeUnitNow }],
    forbidToolCalls: [DESIGN_UNIT_TOOL],
  },
  {
    // What "Explain with AI" on a processing node sends: how the node is built, and how it runs.
    id: 'node-menu-explain',
    startingUnit: CASH_UNIT,
    turns: [
      'Explain the processing node of pipeline "cash-logs": what reaches it, what it does with it, and where the data goes next. Also say how it is running: its numbers, and any errors on it.',
    ],
    expectUnchanged: true,
    expectToolCalls: [{ tool: GET_UNIT_STATS_TOOL, params: readsOnly('processor:add-team-field') }],
    forbidToolCalls: [DESIGN_UNIT_TOOL],
    answerIncludes: ['cash-endpoint', 'add-team-field', 'CashTeam'],
  },
  {
    // What "Edit with AI" on a processing node puts in the input, finished by the user.
    id: 'node-menu-edit',
    startingUnit: CASH_UNIT,
    turns: [
      'For the processing node of pipeline "cash-logs": also add the field region with the value eu.',
    ],
    checks: [hasPipelineCount(1), yamlIncludes('region', 'eu', 'CashTeam'), everyDestinationIsFed],
    mayChange: ['cash-logs', 'add-team-field'],
  },
];

/**
 * Instructions for the Streams Map copilot, using only what the config distributor's catalogue
 * offers: OTLP, bulk and Prometheus sources, the field and OTTL processors, and local and
 * remote Elasticsearch destinations.
 */
export const UNIT_COPILOT_EVALUATION_CASES: readonly UnitCopilotEvaluationCase[] = [
  ...SIMPLE_CASES,
  ...COMPLEX_CASES,
  ...EDIT_CASES,
  ...CONVERSATION_CASES,
  ...NODE_AND_STATS_CASES,
];
