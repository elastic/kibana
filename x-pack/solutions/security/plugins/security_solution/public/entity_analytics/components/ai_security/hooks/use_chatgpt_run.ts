/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import { CHATGPT_RUN_ID_FIELD } from '../../../../../common/entity_analytics/ai_security/sessions/readers/indexed_sources';
import { useKibana } from '../../../../common/lib/kibana';
import { useSpaceId } from '../../../../common/hooks/use_space_id';
import { SET_UNMAPPED_NULLIFY } from '../../home/entities_grid/queries/esql';
import type { ActionItem, RecordRef } from '../session_view/action_model';
import { firstString, toStringArray } from '../utils';
import { esqlRecords, type EsqlRecord } from './esql';

const DETAILS = 'openai_chatgpt_enterprise.custom_agents_log.event_details';

export interface ChatGptRun {
  /** Each connector call of the run, as an action. */
  readonly actions: readonly ActionItem[];
  /** The run ended in `agent_run_failed`, with the message the record carries. */
  readonly failure?: {
    readonly message?: string;
    readonly time: string;
    readonly record: RecordRef;
  };
}

const ref = (row: EsqlRecord): RecordRef | undefined => {
  const id = firstString(row._id);
  const index = firstString(row._index);
  return id && index ? { id, index } : undefined;
};

/**
 * A run's connector calls and how it ended, from its own records. A call is the `connector_call_requested` event, with its
 * outcome from the `connector_call_completed` event that shares its call ID. Neither adds anything to the session
 * summary: they are read from the run's records when its flyout opens.
 */
export const buildChatGptRun = (rows: readonly EsqlRecord[], runId: string): ChatGptRun => {
  const completed = new Map<string, EsqlRecord>();
  rows.forEach((row) => {
    const call = firstString(row['gen_ai.tool.call.id']);
    if (call && toStringArray(row['event.action'])[0] === 'connector_call_completed') {
      completed.set(call, row);
    }
  });
  const actions = rows.flatMap((row): ActionItem[] => {
    if (toStringArray(row['event.action'])[0] !== 'connector_call_requested') return [];
    const callId = firstString(row['gen_ai.tool.call.id']);
    const connector = firstString(row['gen_ai.tool.name']);
    const time = firstString(row['@timestamp']);
    if (!callId || !connector || !time) return [];
    const done = completed.get(callId);
    const status =
      done && (firstString(done[`${DETAILS}.status`]) ?? firstString(done['event.outcome']));
    const action = firstString(row[`${DETAILS}.action_name`]);
    return [
      {
        key: `${runId}|${callId}`,
        kind: 'tool_call',
        title: action ? `Called ${connector} (${action})` : `Called ${connector}`,
        time,
        toolName: connector,
        report: status ? { outcome: status === 'success' ? 'success' : 'failure' } : undefined,
        sourceRecord: ref(row),
        policyFindings: [],
        alerts: [],
        isMock: toStringArray(row.tags).includes('poc-mock'),
      },
    ];
  });
  const failed = rows.find((row) => toStringArray(row['event.action'])[0] === 'agent_run_failed');
  const failedRecord = failed && ref(failed);
  return {
    actions,
    ...(failed &&
      failedRecord && {
        failure: {
          message: firstString(failed[`${DETAILS}.failure_message`]),
          time: firstString(failed['@timestamp']) ?? '',
          record: failedRecord,
        },
      }),
  };
};

/** The run behind a ChatGPT Enterprise session: nothing is read for any other source. */
export const useChatGptRun = (runId: string | undefined, enabled: boolean) => {
  const { data } = useKibana().services;
  const spaceId = useSpaceId();
  return useQuery({
    queryKey: ['ai-agent-chatgpt-run', spaceId, runId],
    enabled: enabled && !!spaceId && !!runId,
    queryFn: async ({ signal }): Promise<ChatGptRun> => {
      const rows = await esqlRecords(
        data.search,
        [
          SET_UNMAPPED_NULLIFY,
          `FROM logs-openai_chatgpt_enterprise.custom_agents_log-${
            spaceId ?? 'default'
          } METADATA _id, _index`,
          `| WHERE ${CHATGPT_RUN_ID_FIELD} == "${(runId ?? '')
            .replace(/\\/g, '\\\\')
            .replace(/"/g, '\\"')}"`,
          `| KEEP @timestamp, _id, _index, event.action, event.outcome, tags, gen_ai.tool.name, gen_ai.tool.call.id, ${DETAILS}.action_name, ${DETAILS}.status, ${DETAILS}.failure_message`,
          '| SORT @timestamp ASC',
          '| LIMIT 200',
        ].join('\n'),
        'chatgpt_run',
        signal
      );
      return buildChatGptRun(rows, runId ?? '');
    },
  });
};
