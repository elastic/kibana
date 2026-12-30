/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EventTypeOpts } from '@kbn/core/server';
import { ToolingLog } from '@kbn/tooling-log';
import { workflowExecutionEventSchemas } from '@kbn/workflows-execution-engine/server/lib/telemetry/events/workflows_execution';
import { runWorkflowExecutedEventType } from '@kbn/workflows-ui/src/components/run_workflow_panel/telemetry';
import { libraryTelemetryEventTypes } from '@kbn/workflows-ui/src/library/telemetry/event_types';
import type { RuntimeFieldMap, TelemetryEvent } from './runtime_fields';
import {
  diffRuntimeFields,
  getMissingIndices,
  getRuntimeFields,
  selectRuntimeFields,
  toConsoleRequests,
} from './runtime_fields';
import { workflowsTelemetryEvents } from '../../public/common/lib/telemetry/events/workflows';
import { registerFormEventTypes } from '../../server/forms/form_events';
import { registerLibraryEventTypes } from '../../server/library/telemetry/events';

/*
 * Adds a runtime field for each property of the Workflows event-based telemetry events to the
 * team's data view on a telemetry cluster. See the README in this directory.
 */

const log = new ToolingLog({ level: 'info', writeTo: process.stdout });

interface DataViewResponse {
  readonly data_view: {
    readonly title: string;
    readonly timeFieldName?: string;
    readonly runtimeFieldMap?: Readonly<Record<string, { readonly type: string }>>;
  };
}

/** Every Workflows event type that the browser and the server register, with its schema. */
const getWorkflowsEvents = (): TelemetryEvent[] => {
  const serverEvents: TelemetryEvent[] = [];
  const analytics = {
    registerEventType: <EventTypeData>({ eventType, schema }: EventTypeOpts<EventTypeData>) => {
      serverEvents.push({ eventType, schema });
    },
  };
  registerLibraryEventTypes(analytics);
  registerFormEventTypes(analytics);
  return [
    ...workflowsTelemetryEvents,
    runWorkflowExecutedEventType,
    ...libraryTelemetryEventTypes,
    ...serverEvents,
    ...Object.entries(workflowExecutionEventSchemas).map(([eventType, schema]) => ({
      eventType,
      schema,
    })),
  ];
};

/** `--name=value` options; a flag without a value is 'true'. */
const parseArgs = (argv: readonly string[]): Record<string, string> =>
  Object.fromEntries(
    argv.map((arg) => {
      const [key, ...rest] = arg.replace(/^--/, '').split('=');
      return [key, rest.length ? rest.join('=') : 'true'];
    })
  );

const request = async (
  method: 'GET' | 'POST',
  url: string,
  auth: string,
  body?: object
): Promise<{ status: number; text: string }> => {
  const response = await fetch(url, {
    method,
    headers: { Authorization: auth, 'kbn-xsrf': 'true', 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, text: await response.text() };
};

type DataView = DataViewResponse['data_view'];

const readDataView = async (url: string, auth: string): Promise<DataView> => {
  const { status, text } = await request('GET', url, auth);
  if (status !== 200) {
    throw new Error(`Reading ${url}: ${status} ${text}`);
  }
  const { data_view: dataView }: DataViewResponse = JSON.parse(text);
  return dataView;
};

/** Logs the data view, how many fields the run adds, and the existing fields it leaves alone. */
const logPlan = (
  { title, timeFieldName, runtimeFieldMap = {} }: DataView,
  {
    total,
    toAdd,
    typeMismatches,
  }: { readonly total: number; readonly toAdd: number; readonly typeMismatches: readonly string[] }
): void => {
  log.info(`Index pattern: ${title}, time field: ${timeFieldName}`);
  const missingIndices = getMissingIndices(title);
  if (missingIndices.length) {
    log.warning(`The index pattern doesn't cover ${missingIndices.join(', ')}`);
  }
  log.info(`Runtime fields on the data view: ${Object.keys(runtimeFieldMap).length}`);
  log.info(`Runtime fields: ${total}, already there: ${total - toAdd}, to add: ${toAdd}`);
  if (typeMismatches.length) {
    log.warning(
      `Existing fields with another type, left as they are:\n${typeMismatches.join('\n')}`
    );
  }
};

/** Logs the properties that couldn't become runtime fields, when all properties are requested. */
const logSchemaNotes = (conflicts: readonly string[], skipped: readonly string[]): void => {
  if (conflicts.length) {
    log.info(`Type conflicts between events (first type kept):\n${conflicts.join('\n')}`);
  }
  if (skipped.length) {
    log.info(`Not added (nested, or not a runtime field type):\n${skipped.join('\n')}`);
  }
};

const addRuntimeFields = async (
  dataViewUrl: string,
  auth: string,
  fields: RuntimeFieldMap
): Promise<void> => {
  // One at a time: each request updates the same data view saved object.
  for (const [name, runtimeField] of Object.entries(fields)) {
    const { status, text } = await request('POST', `${dataViewUrl}/runtime_field`, auth, {
      name,
      runtimeField,
    });
    if (status !== 200) {
      throw new Error(`Adding ${name}: ${status} ${text}`);
    }
  }
};

const run = async (): Promise<void> => {
  const args = parseArgs(process.argv.slice(2));
  const space = args.space || 'securitysolution';
  const dataViewId = args['data-view-id'] || 'workflows-telemetry-index-pattern';
  const requested = args.fields ? args.fields.split(',') : undefined;

  const { fields: allFields, conflicts, skipped } = getRuntimeFields(getWorkflowsEvents());
  const runtimeFields = selectRuntimeFields(allFields, requested);

  if (args.print === 'true') {
    process.stdout.write(`${JSON.stringify(runtimeFields, null, 2)}\n`);
    return;
  }
  if (args.console === 'true') {
    process.stdout.write(`${toConsoleRequests(runtimeFields, dataViewId)}\n`);
    return;
  }

  const kibanaUrl = (process.env.KIBANA_URL ?? '').replace(/\/$/, '');
  const auth = process.env.KIBANA_AUTH;
  if (!kibanaUrl || !auth) {
    throw new Error('Set KIBANA_URL and KIBANA_AUTH');
  }

  const dataViewUrl = `${kibanaUrl}/s/${space}/api/data_views/data_view/${dataViewId}`;
  const dataView = await readDataView(dataViewUrl, auth);
  const { toAdd, typeMismatches } = diffRuntimeFields(
    runtimeFields,
    dataView.runtimeFieldMap ?? {}
  );
  const toAddNames = Object.keys(toAdd);

  log.info(`Data view ${dataViewId} in space ${space}`);
  logPlan(dataView, {
    total: Object.keys(runtimeFields).length,
    toAdd: toAddNames.length,
    typeMismatches,
  });
  if (!requested) {
    logSchemaNotes(conflicts, skipped);
  }
  if (args['dry-run'] === 'true') {
    log.info(
      `To add:\n${toAddNames.map((name) => `${name} (${toAdd[name].type})`).join('\n') || 'none'}`
    );
    return;
  }

  await addRuntimeFields(dataViewUrl, auth, toAdd);
  log.success(`Added ${toAddNames.length} runtime fields to ${dataViewId}`);
};

run().catch((error: Error) => {
  log.error(error.message);
  process.exitCode = 1;
});
