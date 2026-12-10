/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { i18n } from '@kbn/i18n';
import {
  useAiToolSessions,
  useLatestRiskInputIds,
  usePersonAiAccounts,
  useStableFilter,
} from '../../../../../entity_analytics/components/ai_security/hooks/use_ai_tools';
import { AiToolsSection } from './ai_tools_section';

const MATCHED_BY_EMAIL = i18n.translate(
  'xpack.securitySolution.flyout.entity.aiTools.matchedByEmail',
  {
    defaultMessage:
      'Through the user’s AI accounts in Entity Store, and by email where a source reported an account Entity Store has no row for.',
  }
);
const LOCAL_ONLY = i18n.translate('xpack.securitySolution.flyout.entity.aiTools.localOnly', {
  defaultMessage:
    'Sessions run as this local account. Turn on Entity Store to see sessions this user requested.',
});
const HOST_NOTE = i18n.translate('xpack.securitySolution.flyout.entity.aiTools.hostNote', {
  defaultMessage: 'AI tools that ran on this machine, from each source’s summaries.',
});

/**
 * The user's AI tools. With the store on, the person's accounts come from the rows resolved to
 * them. With it off, only sessions run as the local account are known.
 */
export const UserAiToolsSection = ({
  entityRecord,
  userName,
  storeOn,
}: {
  entityRecord?: unknown;
  userName: string;
  storeOn: boolean;
}) => {
  const person = usePersonAiAccounts(storeOn ? entityRecord : undefined);
  const filter = useStableFilter(
    useMemo(
      () =>
        storeOn
          ? person.data && { accounts: person.data.accounts, emails: person.data.emails }
          : userName
            ? { userName }
            : undefined,
      [storeOn, person.data, userName]
    )
  );
  const sessions = useAiToolSessions(filter);
  const risk = useLatestRiskInputIds(
    storeOn ? (entityRecord as { entity?: { id?: string } } | undefined)?.entity?.id : undefined
  );
  const target = person.data?.targetId;
  const riskOfPerson = useLatestRiskInputIds(storeOn ? target : undefined);
  return (
    <AiToolsSection
      sessions={sessions.data ?? []}
      partial={sessions.partial}
      riskInputIds={storeOn ? (riskOfPerson.data ?? risk.data) : undefined}
      entityIds={[
        (entityRecord as { entity?: { id?: string } } | undefined)?.entity?.id ?? '',
        target ?? '',
      ].filter(Boolean)}
      note={storeOn ? MATCHED_BY_EMAIL : LOCAL_ONLY}
    />
  );
};

/**
 * The host's AI tools: the sessions whose summary names this machine. The sessions need nothing from the store; what
 * the host's risk score counted does, so with the store off the rows say nothing about the score.
 */
export const HostAiToolsSection = ({
  hostId,
  hostName,
  entityId,
  storeOn = false,
}: {
  hostId?: string;
  hostName?: string;
  /** The host's row in Entity Store, when there is one. */
  entityId?: string;
  storeOn?: boolean;
}) => {
  const filter = useStableFilter(
    useMemo(() => (hostId || hostName ? { hostId, hostName } : undefined), [hostId, hostName])
  );
  const sessions = useAiToolSessions(filter);
  const storeEntityId = entityId ?? (hostId ? `host:${hostId}` : undefined);
  const risk = useLatestRiskInputIds(storeOn ? storeEntityId : undefined);
  return (
    <AiToolsSection
      sessions={sessions.data ?? []}
      partial={sessions.partial}
      riskInputIds={storeOn ? risk.data : undefined}
      entityIds={hostId ? [`host:${hostId}`] : undefined}
      machine={{ hostId, hostName }}
      note={HOST_NOTE}
    />
  );
};
