/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import { useKibana } from '../../../../common/lib/kibana';
import { useSpaceId } from '../../../../common/hooks/use_space_id';
import { AI_AGENT_ID_PREFIX, AI_AGENTS_QUERY_KEYS } from '../constants';
import { getSessionsWindow } from '../activity/build_agent_sessions';
import {
  buildDefendAlertSessionsQuery,
  buildSessionAlertsQuery,
  buildTelemetryAlertSessionsQuery,
} from '../queries/session_review_queries';
import { isDefined } from '../queries/parse_rows';
import { optionalRecords, recordsIfIndexExists } from '../hooks/use_ai_agents';
import { firstString, isMockRow, toNumber, toStringArray } from '../utils';
import { toDefendEvidence, toTelemetryEvidence } from './alert_evidence';
import type { ReviewAlert } from './build_session_list';

type EsqlRecord = Record<string, unknown>;

const toReviewAlert = (row: EsqlRecord): ReviewAlert | undefined => {
  const id = firstString(row._id);
  const timestamp = firstString(row['@timestamp']);
  if (!id || !timestamp) return undefined;
  return {
    id,
    index: firstString(row._index),
    timestamp,
    eventTime: firstString(row['kibana.alert.original_time']),
    processEntityId: firstString(row['process.entity_id']),
    parentEntityId: firstString(row['process.parent.entity_id']),
    ancestry: toStringArray(row['process.Ext.ancestry']),
    workflowStatus: firstString(row['kibana.alert.workflow_status']),
    severity: firstString(row['kibana.alert.severity']),
    riskScore: toNumber(row['kibana.alert.risk_score']),
    ruleName: firstString(row['kibana.alert.rule.name']),
    ruleUuid: firstString(row['kibana.alert.rule.uuid']),
    // The store's stamp, which an alert only has when the store holds the agent's row. Sessions don't use it.
    agentIds: toStringArray(row['kibana.alert.entity.id']).filter((entityId) =>
      entityId.startsWith(AI_AGENT_ID_PREFIX)
    ),
    sourceIds: toStringArray(row['kibana.alert.ancestors.id']),
    sessionId: firstString(row.vendor_session_id),
    processName: firstString(row['process.name']),
    userName: firstString(row['user.name']),
    isMock: isMockRow(row),
  };
};

/**
 * The alerts stamped to an agent, each with the session ID in its source and what matched. An alert
 * with a process is Defend's, so its session comes from the process. Any other is a telemetry
 * rule's, so its session comes from the source event.
 */
export const useSessionAlerts = () => {
  const { data } = useKibana().services;
  const spaceId = useSpaceId();
  return useQuery({
    queryKey: [AI_AGENTS_QUERY_KEYS.sessionAlerts, spaceId],
    enabled: !!spaceId,
    queryFn: async ({ signal }): Promise<ReviewAlert[]> => {
      const space = spaceId ?? 'default';
      const { from } = getSessionsWindow(Date.now());
      const found = (
        await recordsIfIndexExists(
          data.search,
          buildSessionAlertsQuery(space, from),
          'session_alerts',
          signal
        )
      )
        .map(toReviewAlert)
        .filter(isDefined);
      const processIds = [...new Set(found.map((a) => a.processEntityId).filter(isDefined))];
      const sourceIds = [
        ...new Set(found.filter((a) => !a.processEntityId).flatMap((a) => a.sourceIds)),
      ];
      const [telemetry, defend] = await Promise.all([
        sourceIds.length > 0
          ? optionalRecords(
              data.search,
              buildTelemetryAlertSessionsQuery(space, sourceIds),
              'session_alert_telemetry',
              signal
            )
          : undefined,
        processIds.length > 0
          ? optionalRecords(
              data.search,
              buildDefendAlertSessionsQuery(space, processIds),
              'session_alert_defend',
              signal
            )
          : undefined,
      ]);
      const ofEvent = new Map(
        (telemetry?.records ?? []).flatMap(
          (record): Array<[string, { session?: string; evidence?: string }]> => {
            const id = firstString(record._id);
            return id
              ? [
                  [
                    id,
                    {
                      session: firstString(record.conversation_id),
                      evidence: toTelemetryEvidence(record),
                    },
                  ],
                ]
              : [];
          }
        )
      );
      const ofProcess = new Map(
        (defend?.records ?? []).flatMap(
          (record): Array<[string, { session?: string; evidence?: string }]> => {
            const id = firstString(record['process.entity_id']);
            return id
              ? [
                  [
                    id,
                    { session: firstString(record.session_id), evidence: toDefendEvidence(record) },
                  ],
                ]
              : [];
          }
        )
      );
      return found.map((alert) => {
        const source = alert.processEntityId
          ? ofProcess.get(alert.processEntityId)
          : alert.sourceIds.map((id) => ofEvent.get(id)).find(isDefined);
        // The alert's own source says which session it is in. The source event is read for what matched.
        return {
          ...alert,
          sessionId: alert.sessionId ?? source?.session,
          evidence: source?.evidence,
        };
      });
    },
  });
};
