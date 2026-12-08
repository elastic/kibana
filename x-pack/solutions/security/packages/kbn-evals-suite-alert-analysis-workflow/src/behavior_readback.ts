/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpHandler } from '@kbn/core/public';
import type { EsClient } from '@kbn/scout';
import type { WorkflowStepExecutionDto } from '@kbn/workflows';
import { ALERTS_INDEX, type Classification } from './constants';

/** Public timeline notes API (`GET /api/note?documentIds=`), the place the workflow writes verdict notes. */
const NOTES_ROUTE = '/api/note';
const NOTES_API_VERSION = '2023-10-31';

/** What the standalone workflow run changed on one alert, read back after the run. */
export interface AlertSideEffects {
  /** `kibana.alert.workflow_tags` of the alert. */
  tags: string[];
  /** `kibana.alert.workflow_status` of the alert. */
  status?: string;
  /** `kibana.alert.workflow_reason` of the alert, set when the workflow closes it. */
  closeReason?: string;
  /** Number of notes on the alert. */
  noteCount: number;
  /** The classification that the verdict note states, or undefined when there is no verdict note. */
  noteClassification?: Classification;
  /** The note text, with the execution link and the per-run values (timestamp, token counts) removed. */
  noteText?: string;
}

/** The fields of the workflow output that stay populated on the standalone path. */
export interface StandaloneWorkflowOutput {
  autoClosedIds: string[];
  connectorId?: string;
  agentId?: string;
  missingAlertIds: string[];
  verdictCount: number;
  /** `alert_id` of each verdict in the output; only the Worker path fills it. */
  verdictAlertIds: string[];
}

interface NoteDto {
  eventId?: string;
  note?: string;
}

const CLASSIFICATION_IN_NOTE =
  /### Classification\s+\*\*(true_positive|false_positive|inconclusive)\*\*/;

/** Drops the parts of a verdict note that change on every run: the execution link, timestamp and token counts. */
const normalizeNote = (note: string): string =>
  note
    .replace(/^✅ \[[^\]]*\]\([^)]*\)/, '✅ [workflow:<execution>](<url>)')
    .replace(/- (Input|Output|Total) tokens: \d+/g, '- $1 tokens: <n>')
    .replace(/### Timestamp\s+[\s\S]*$/, '### Timestamp\n<time>')
    .replace(/\/s\/[^/\s)]*\/app\/agent_builder\/conversations\/[^\s)]+/g, '<conversation>');

const readNotes = async (fetch: HttpHandler, alertId: string): Promise<NoteDto[]> => {
  const response = (await fetch(NOTES_ROUTE, {
    method: 'GET',
    version: NOTES_API_VERSION,
    headers: { 'elastic-api-version': NOTES_API_VERSION },
    query: { documentIds: alertId },
  })) as { notes?: NoteDto[] };
  return response.notes ?? [];
};

/** Reads the tags, status, close reason and notes that a standalone run left on `alertId`. */
export const readAlertSideEffects = async ({
  fetch,
  esClient,
  alertId,
}: {
  fetch: HttpHandler;
  esClient: EsClient;
  alertId: string;
}): Promise<AlertSideEffects> => {
  await esClient.indices.refresh({ index: ALERTS_INDEX });
  const { hits } = await esClient.search<Record<string, unknown>>({
    index: ALERTS_INDEX,
    query: { ids: { values: [alertId] } },
    _source: [
      'kibana.alert.workflow_tags',
      'kibana.alert.workflow_status',
      'kibana.alert.workflow_reason',
    ],
    fields: [
      'kibana.alert.workflow_tags',
      'kibana.alert.workflow_status',
      'kibana.alert.workflow_reason',
    ],
  });
  const fields = (hits.hits[0]?.fields ?? {}) as Record<string, unknown[] | undefined>;
  const notes = await readNotes(fetch, alertId);
  const verdictNote = notes.find(({ note }) => note?.includes('## Automated Alert Analysis'));
  const classification = verdictNote?.note?.match(CLASSIFICATION_IN_NOTE)?.[1];

  return {
    tags: [...((fields['kibana.alert.workflow_tags'] as string[] | undefined) ?? [])].sort(),
    status: fields['kibana.alert.workflow_status']?.[0] as string | undefined,
    closeReason: fields['kibana.alert.workflow_reason']?.[0] as string | undefined,
    noteCount: notes.length,
    noteClassification: classification as Classification | undefined,
    noteText: verdictNote?.note ? normalizeNote(verdictNote.note) : undefined,
  };
};

/** Deletes the notes of `alertId`, so repeated runs leave no saved objects behind. */
export const deleteAlertNotes = async ({
  fetch,
  alertId,
}: {
  fetch: HttpHandler;
  alertId: string;
}): Promise<void> => {
  const notes = (await fetch(NOTES_ROUTE, {
    method: 'GET',
    version: NOTES_API_VERSION,
    headers: { 'elastic-api-version': NOTES_API_VERSION },
    query: { documentIds: alertId },
  })) as { notes?: Array<{ noteId?: string }> };
  const noteIds = (notes.notes ?? []).flatMap(({ noteId }) => (noteId ? [noteId] : []));
  if (noteIds.length === 0) {
    return;
  }
  await fetch(NOTES_ROUTE, {
    method: 'DELETE',
    version: NOTES_API_VERSION,
    headers: { 'elastic-api-version': NOTES_API_VERSION },
    body: JSON.stringify({ noteIds }),
  });
};

/** The step that emits the workflow output (alert_analysis_workflow.yaml). */
const OUTPUT_STEP_ID = 'emit_workflow_output';

/** Reads the output fields of a finished workflow execution that the standalone path fills in. */
export const readStandaloneOutput = (
  stepExecutions: WorkflowStepExecutionDto[]
): StandaloneWorkflowOutput => {
  // Each step has an enter record with no output and the record that carries the result.
  const outputStep = stepExecutions.find(
    ({ stepId, output }) => stepId === OUTPUT_STEP_ID && output != null
  );
  const output = (outputStep?.output ?? {}) as {
    auto_closed_ids?: string[];
    connector_id?: string;
    agent_id?: string;
    missing_alert_ids?: string[];
    verdicts?: Array<{ alert_id?: string }>;
  };
  return {
    autoClosedIds: output.auto_closed_ids ?? [],
    connectorId: output.connector_id,
    agentId: output.agent_id,
    missingAlertIds: output.missing_alert_ids ?? [],
    verdictCount: output.verdicts?.length ?? 0,
    verdictAlertIds: (output.verdicts ?? []).flatMap(({ alert_id: id }) => (id ? [id] : [])),
  };
};
