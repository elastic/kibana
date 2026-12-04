/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SessionRecord } from '../../../../entity_analytics/components/ai_security/sessions/session_records';
import * as i18n from './translations';

const excerpt = (text: string): string => {
  const singleLine = text.trim().replace(/\s+/g, ' ');
  const characters = Array.from(singleLine);
  return characters.length > 96 ? `${characters.slice(0, 95).join('').trimEnd()}…` : singleLine;
};

export const getSessionTitle = (session: SessionRecord): string | undefined => {
  const prompt = session.firstPrompt && excerpt(session.firstPrompt);
  if (prompt) return i18n.PROMPT_EXCERPT(prompt);

  const models = session.models?.filter(Boolean).join(', ');
  if (session.requests && session.requests > 0) {
    return models
      ? i18n.MODEL_REQUESTS(session.requests, excerpt(models))
      : i18n.REQUESTS(session.requests);
  }
  const command = session.commandNames?.[0];
  if (command) return i18n.OBSERVED_COMMAND(excerpt(command));
  if (models) return i18n.OBSERVED_MODEL(excerpt(models));
};

export const getLaunchMethod = ({ interactive, launchType }: SessionRecord): string | undefined => {
  if (launchType === 'ssh' || launchType === 'sshd') {
    return interactive ? i18n.INTERACTIVE_SSH : i18n.SSH;
  }
  if (launchType) return i18n.LAUNCH_METHOD(launchType);
  if (interactive) return i18n.INTERACTIVE_LAUNCH;
};

export const getAuthenticationLabel = (
  sessions: readonly SessionRecord[],
  account: string,
  partial: boolean
): string => {
  const matching = sessions.filter(
    ({ requesterEmail }) => requesterEmail?.trim().toLowerCase() === account.trim().toLowerCase()
  );
  if (matching.length === 0) return i18n.AUTHENTICATION_UNREPORTED;
  const verified = matching.filter(({ requesterAuthenticated }) => requesterAuthenticated).length;
  if (verified === 0) return i18n.AUTHENTICATION_UNVERIFIED;
  if (verified !== matching.length) return i18n.AUTHENTICATION_VARIES;
  return partial ? i18n.AUTHENTICATED_IN_OBSERVED_SESSIONS : i18n.AUTHENTICATED;
};
