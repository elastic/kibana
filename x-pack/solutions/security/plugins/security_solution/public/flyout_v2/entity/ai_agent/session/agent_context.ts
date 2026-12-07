/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useMemo, useState } from 'react';
import type { PolicyFinding } from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import type { SessionKind } from '../../../../../common/entity_analytics/ai_security/sessions/session_summary';
import { assetFilterForRow } from '../../../../../common/entity_analytics/ai_security/sessions/sessions_filter';
import { useSessionsOfEntity } from '../../../../entity_analytics/components/ai_security/hooks/use_scoped_sessions';
import {
  buildAgentGroups,
  getSessionGroup,
} from '../../../../entity_analytics/components/ai_security/sessions/agent_groups';
import type { ReviewAlert } from '../../../../entity_analytics/components/ai_security/sessions/build_session_list';
import type { SessionRecord } from '../../../../entity_analytics/components/ai_security/sessions/session_records';
import { getSessionEvidence } from '../asset/asset_evidence';

export interface AgentContext {
  /** Where this session is among the agent's sessions, newest first, from 1. */
  readonly position: number;
  readonly total: number;
  /** How many of the agent's sessions have an alert or a policy finding that still matches. */
  readonly withEvidence: number;
  readonly hereHasEvidence: boolean;
  /** The kind of every session, when they share one. */
  readonly kind?: SessionKind;
  /** The session above this one in the list (newer), and the one below (older). */
  readonly previousId?: string;
  readonly nextId?: string;
  readonly partial: boolean;
}

/** True once the component has mounted and the browser has had a turn, so a read it starts comes after the content. */
const useAfterFirstPaint = (): boolean => {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setReady(true), 0);
    return () => clearTimeout(timer);
  }, []);
  return ready;
};

/**
 * Where a conversation sits among its agent's sessions. It is the asset flyout's own read of those sessions, so the
 * two share a cached result when the asset was opened first, and otherwise it is one read that starts after the
 * flyout's own content. A session that belongs to no asset has no context.
 */
export const useAgentContext = (
  /** The session the flyout was opened on. Its asset is the one stepped through. */
  origin: SessionRecord | undefined,
  /** The session shown now. */
  currentId: string | undefined,
  alerts: readonly ReviewAlert[],
  findings: readonly PolicyFinding[]
): AgentContext | undefined => {
  const group = origin && getSessionGroup(origin);
  // The row is the asset's, not the session's, so every session of the agent reads the same and the read is shared.
  const row = useMemo(() => origin && buildAgentGroups([origin], new Map())[0], [origin]);
  const after = useAfterFirstPaint();
  const read = useSessionsOfEntity(row ? assetFilterForRow(row) : undefined, after && !!group);
  return useMemo((): AgentContext | undefined => {
    if (!group || !read.data) return undefined;
    const sessions = [...read.data.records].sort(
      (a, b) => Date.parse(b.start) - Date.parse(a.start)
    );
    const index = sessions.findIndex(({ id }) => id === currentId);
    if (index === -1) return undefined;
    const evidence = getSessionEvidence(group.key, sessions, alerts, findings);
    const has = (session: SessionRecord) => {
      const found = evidence.get(session);
      return (
        (found?.alerts.length ?? 0) + (found?.findings.filter((f) => f.stillMatches).length ?? 0) >
        0
      );
    };
    const kinds = new Set(sessions.map(({ kind }) => kind));
    return {
      position: index + 1,
      total: sessions.length,
      withEvidence: sessions.filter(has).length,
      hereHasEvidence: has(sessions[index]),
      kind: kinds.size === 1 ? [...kinds][0] : undefined,
      previousId: sessions[index - 1]?.id,
      nextId: sessions[index + 1]?.id,
      partial: read.data.partial,
    };
  }, [group, read.data, currentId, alerts, findings]);
};
