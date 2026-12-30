/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { RawSettingDefinition } from './types';
import { loggingLevelSchema } from '../runtime_types/logging_level_rt';

export const edotSDKSettings: RawSettingDefinition[] = [
  {
    key: 'declarative_instrumentation',
    type: 'text',
    defaultValue: '',
    label: i18n.translate('apmCommon.agentConfig.edot.declarativeInstrumentationLabel', {
      defaultMessage: 'Declarative instrumentation',
    }),
    description: i18n.translate(
      'apmCommon.agentConfig.edot.declarativeInstrumentationDescription',
      {
        defaultMessage:
          'Trace functions and methods without changing application code. Add a target such as `app:OrderService.checkout_*` to trace matching methods.\n\n' +
          'Select `CALL` to trace calls and optionally capture arguments by name or zero-based index. Select `RETURN` to capture the result on successful return. Captured values can contain sensitive data.\n\n' +
          'Saving targets here replaces the entire local target list. Removing the last target or choosing **Disable all targets** also disables local targets. Choose **Use local settings** to restore the local configuration.',
      }
    ),
    includeAgents: ['opentelemetry/python/elastic'],
  },
  {
    key: 'deactivate_instrumentations',
    type: 'text',
    defaultValue: '',
    label: i18n.translate('apmCommon.agentConfig.deactivate_instrumentations.label', {
      defaultMessage: 'Deactivate instrumentations',
    }),
    description: i18n.translate(
      'apmCommon.agentConfig.edot.deactivate_instrumentations.description',
      {
        defaultMessage:
          'Comma-separated list of instrumentation names to disable. When an instrumentation is disabled, no telemetry will be collected for the library/module it instruments. ' +
          'The list of supported instrumentation names is language specific:\n' +
          '- [EDOT Java](https://ela.st/otel-agent-instructions): for example "akka-http,grpc"\n' +
          '- [EDOT Node.js](https://ela.st/edot-node-disable-instrs): for example "net,dns,http"\n' +
          '- [EDOT PHP](https://ela.st/edot-php-deactivate-instrumentations): for example "curl,laravel,pdo"\n' +
          '- [EDOT Python](https://ela.st/edot-python-deactivate-instrumentations) for example "opentelemetry.instrumentation.flask,opentelemetry.instrumentation.botocore*"',
      }
    ),
    includeAgents: [
      'opentelemetry/java/elastic',
      'opentelemetry/java/opentelemetry-java-instrumentation',
      'opentelemetry/java/opentelemetry-javaagent',
      'opentelemetry/nodejs/elastic',
      'opentelemetry/php/elastic',
      'opentelemetry/python/elastic',
    ],
  },
  {
    key: 'deactivate_all_instrumentations',
    type: 'boolean',
    defaultValue: 'false',
    label: i18n.translate('apmCommon.agentConfig.deactivate_all_instrumentations.label', {
      defaultMessage: 'Deactivate all instrumentations',
    }),
    description: i18n.translate(
      'apmCommon.agentConfig.edot.deactivate_all_instrumentations.description',
      {
        defaultMessage: 'No spans will be collected for any instrumentation modules.',
      }
    ),
    includeAgents: [
      'opentelemetry/java/elastic',
      'opentelemetry/java/opentelemetry-java-instrumentation',
      'opentelemetry/java/opentelemetry-javaagent',
      'opentelemetry/nodejs/elastic',
      'opentelemetry/php/elastic',
    ],
  },
  {
    key: 'entry_span_name_groups',
    type: 'text',
    defaultValue: '',
    label: i18n.translate('apmCommon.agentConfig.edot.entrySpanNameGroupsLabel', {
      defaultMessage: 'Entry span name groups',
    }),
    description: i18n.translate('apmCommon.agentConfig.edot.entrySpanNameGroupsDescription', {
      defaultMessage:
        'Comma-separated, case-sensitive wildcard patterns, such as `GET /users/*/cart`. ' +
        'An entry span is renamed to the first pattern that matches its entire name. ' +
        'Use `*` to match zero or more characters and `?` to match one character.',
    }),
    includeAgents: ['opentelemetry/python/elastic'],
  },
  {
    key: 'infer_spans',
    type: 'boolean',
    defaultValue: 'true',
    label: i18n.translate('apmCommon.agentConfig.infer_spans.label', {
      defaultMessage: 'Inferred Spans On/Off',
    }),
    description: i18n.translate('apmCommon.agentConfig.edot.infer_spans.description', {
      defaultMessage:
        'Set Inferred Spans to be on or off\n' +
        'Note with Java for this to apply, inferred spans needs to be enabled at JVM startup by setting OTEL_INFERRED_SPANS_ENABLED to true\n' +
        '\n',
    }),
    includeAgents: [
      'opentelemetry/java/elastic',
      'opentelemetry/java/opentelemetry-java-instrumentation',
      'opentelemetry/java/opentelemetry-javaagent',
      'opentelemetry/php/elastic',
    ],
  },
  {
    key: 'logging_level',
    validation: loggingLevelSchema,
    type: 'select',
    defaultValue: 'info',
    label: i18n.translate('apmCommon.agentConfig.loggingLevel.label', {
      defaultMessage: 'Logging level',
    }),
    description: i18n.translate('apmCommon.agentConfig.loggingLevel.description', {
      defaultMessage: 'Sets the logging level for the agent.',
    }),
    options: [
      { text: 'trace', value: 'trace' },
      { text: 'debug', value: 'debug' },
      { text: 'info', value: 'info' },
      { text: 'warn', value: 'warn' },
      { text: 'error', value: 'error' },
      { text: 'fatal', value: 'fatal' },
      { text: 'off', value: 'off' },
    ],
    includeAgents: [
      'opentelemetry/java/elastic',
      'opentelemetry/java/opentelemetry-java-instrumentation',
      'opentelemetry/java/opentelemetry-javaagent',
      'opentelemetry/nodejs/elastic',
      'opentelemetry/python/elastic',
      'opentelemetry/php/elastic',
      'opentelemetry/dotnet/elastic',
    ],
  },
  {
    key: 'opamp_polling_interval',
    type: 'duration',
    defaultValue: '30s',
    min: '1s',
    label: i18n.translate('apmCommon.agentConfig.pollingInterval.label', {
      defaultMessage: 'OpAMP HTTP polling interval',
    }),
    description: i18n.translate('apmCommon.agentConfig.pollingInterval.description', {
      defaultMessage:
        'The default interval between checking the collector for new changes to config.\n' +
        'Note the interval is automatically exponentially extended on failures then reset to the value specified here, on recovery.',
    }),
    includeAgents: [
      'opentelemetry/java/elastic',
      'opentelemetry/java/opentelemetry-java-instrumentation',
      'opentelemetry/java/opentelemetry-javaagent',
      'opentelemetry/nodejs/elastic',
      'opentelemetry/php/elastic',
    ],
  },
  {
    key: 'sampling_rate',
    type: 'float',
    defaultValue: '1.0',
    label: i18n.translate('apmCommon.agentConfig.samplingRate.label', {
      defaultMessage: 'Sampling rate',
    }),
    description: i18n.translate('apmCommon.agentConfig.samplingRate.description', {
      defaultMessage:
        'By default, the agent will sample every span in every trace (e.g. request to your service). ' +
        'To reduce overhead and storage requirements, you can set the sampling rate to a value between 0.0 and 1.0. ' +
        'Further details can be found in the [OpenTelemetry Sampling Concepts](https://opentelemetry.io/docs/concepts/sampling/) page.',
    }),
    includeAgents: [
      'opentelemetry/java/elastic',
      'opentelemetry/java/opentelemetry-java-instrumentation',
      'opentelemetry/java/opentelemetry-javaagent',
      'opentelemetry/nodejs/elastic',
      'opentelemetry/php/elastic',
      'opentelemetry/python/elastic',
    ],
  },
  {
    key: 'send_traces',
    type: 'boolean',
    defaultValue: 'true',
    label: i18n.translate('apmCommon.agentConfig.send_traces.label', {
      defaultMessage: 'Send traces',
    }),
    description: i18n.translate('apmCommon.agentConfig.edot.send_traces.description', {
      defaultMessage:
        'Set the traces exporter to send or discard traces. When set to false, all traces will be discarded so there will be no traces sent to the collector\n' +
        '\n',
    }),
    includeAgents: [
      'opentelemetry/java/elastic',
      'opentelemetry/java/opentelemetry-java-instrumentation',
      'opentelemetry/java/opentelemetry-javaagent',
      'opentelemetry/nodejs/elastic',
      'opentelemetry/php/elastic',
    ],
  },
  {
    key: 'send_metrics',
    type: 'boolean',
    defaultValue: 'true',
    label: i18n.translate('apmCommon.agentConfig.send_metrics.label', {
      defaultMessage: 'Send metrics',
    }),
    description: i18n.translate('apmCommon.agentConfig.edot.send_metrics.description', {
      defaultMessage:
        'Set the metrics exporter to send or discard metrics. When set to false, all metrics will be discarded so there will be no metrics sent to the collector\n' +
        '\n',
    }),
    includeAgents: [
      'opentelemetry/java/elastic',
      'opentelemetry/java/opentelemetry-java-instrumentation',
      'opentelemetry/java/opentelemetry-javaagent',
      'opentelemetry/nodejs/elastic',
      'opentelemetry/php/elastic',
    ],
  },
  {
    key: 'send_logs',
    type: 'boolean',
    defaultValue: 'true',
    label: i18n.translate('apmCommon.agentConfig.send_logs.label', {
      defaultMessage: 'Send logs',
    }),
    description: i18n.translate('apmCommon.agentConfig.edot.send_logs.description', {
      defaultMessage:
        'Set the logs exporter to send or discard logs. When set to false, all logs (that are normally sent by the agent) will be discarded so there will be no logs sent to the collector\n' +
        '\n',
    }),
    includeAgents: [
      'opentelemetry/java/elastic',
      'opentelemetry/java/opentelemetry-java-instrumentation',
      'opentelemetry/java/opentelemetry-javaagent',
      'opentelemetry/nodejs/elastic',
      'opentelemetry/php/elastic',
    ],
  },
  {
    key: 'use_path_as_entry_span_name',
    type: 'boolean',
    defaultValue: 'false',
    label: i18n.translate('apmCommon.agentConfig.edot.usePathAsEntrySpanNameLabel', {
      defaultMessage: 'Use path as entry span name',
    }),
    description: i18n.translate('apmCommon.agentConfig.edot.usePathAsEntrySpanNameDescription', {
      defaultMessage:
        'Use the HTTP method and URL path to name HTTP server spans whose name contains only the method and whose route is unavailable. ' +
        'Please note that this could lead to higher cardinality span names. ' +
        'Use entry span name groups to consolidate names for paths that contain identifiers.',
    }),
    includeAgents: ['opentelemetry/python/elastic'],
  },
];
