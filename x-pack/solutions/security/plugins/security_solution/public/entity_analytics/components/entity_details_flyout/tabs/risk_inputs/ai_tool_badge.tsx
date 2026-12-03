/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiBadge, EuiToolTip } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { get } from 'lodash';
import { getAgentDisplayName } from '../../../ai_security/utils';

const first = (value: unknown): string | undefined => {
  const single = Array.isArray(value) ? value[0] : value;
  return typeof single === 'string' && single !== '' ? single : undefined;
};

/** A field of an alert's `_source`, flat (`a.b`) or nested (`a: { b }`). */
const read = (source: Record<string, unknown>, path: string): string | undefined =>
  first(source[path]) ?? first(get(source, path));

/**
 * The AI tool and session an alert came through, read from the alert's own source: a Defend alert has
 * `process.ai_agent`, a telemetry alert `claude_code.events.session.id`, and an approval alert the summary's
 * `gen_ai.agent.name` and `ai_agent_session.id`. Nothing is read from Entity Store.
 */
export const getAlertAiTool = (
  source: Record<string, unknown> | undefined
): { tool: string; sessionId?: string } | undefined => {
  if (!source) return undefined;
  const sessionId =
    read(source, 'process.ai_agent.session_id') ??
    read(source, 'ai_agent_session.id') ??
    read(source, 'claude_code.events.session.id');
  const tool =
    read(source, 'process.ai_agent.name') ??
    read(source, 'gen_ai.agent.name') ??
    (read(source, 'claude_code.events.session.id') ? 'claude_code' : undefined);
  return tool ? { tool, sessionId } : undefined;
};

const TOOLTIP = (session: string) =>
  i18n.translate('xpack.securitySolution.flyout.entityDetails.riskInputs.aiToolTooltip', {
    defaultMessage: 'This alert came through an AI tool session: {session}',
    values: { session },
  });

/** A badge for the tool an alert came through, and `-` for an alert that didn't come through one. */
export const AiToolBadge = ({ rawSource }: { rawSource?: Record<string, unknown> }) => {
  const found = getAlertAiTool(rawSource);
  if (!found) return <>{'-'}</>;
  const badge = (
    <EuiBadge color="hollow" tabIndex={0} data-test-subj="riskInputAiToolBadge">
      {getAgentDisplayName(found.tool)}
    </EuiBadge>
  );
  return found.sessionId ? (
    <EuiToolTip content={TOOLTIP(found.sessionId)}>{badge}</EuiToolTip>
  ) : (
    badge
  );
};
