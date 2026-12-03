/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * POC, AlertZero memory demo. Not product code.
 *
 * Asking the user an alert is about whether the activity was theirs. No AlertZero Worker contacts
 * users today, and a Slack round trip is mocked in the demo, so the reply is constructed: it always
 * confirms, and every record of it says it was constructed.
 */

import { getField } from '../../alert_triage/pattern_key';

type AlertSource = Record<string, unknown>;

/** The alert fields a question and an investigation summary read. */
export const ASK_USER_ALERT_FIELDS: readonly string[] = [
  '@timestamp',
  'user.name',
  'source.ip',
  'source.geo.country_name',
  'source.geo.city_name',
  'user_agent.original',
  'event.action',
  'event.outcome',
  'kibana.alert.rule.name',
  'kibana.alert.rule.uuid',
  'kibana.alert.workflow_status',
  'kibana.alert.workflow_reason',
  'kibana.alert.workflow_tags',
];

export const CONSTRUCTED_CONFIRMATION =
  "Yes, that was me. I'm travelling for work this week and signed in from the hotel.";

export interface AskedUser {
  alert_id: string;
  user_name: string;
  question: string;
  reply: string;
  reply_is_constructed: true;
}

const text = (source: AlertSource, field: string): string | undefined => {
  const value = getField(source, field);
  return value === undefined || value === null || value === '' ? undefined : String(value);
};

/** Where and when the activity happened, in the words a question to the user would use. */
export const describeActivity = (source: AlertSource): string => {
  const action = text(source, 'event.action') === 'user_login' ? 'a sign-in' : 'activity';
  const city = text(source, 'source.geo.city_name');
  const country = text(source, 'source.geo.country_name');
  const place = [city, country].filter(Boolean).join(', ');
  const ip = text(source, 'source.ip');
  const at = text(source, '@timestamp');
  return [
    action,
    place ? `from ${place}` : undefined,
    ip ? `(${ip})` : undefined,
    at ? `at ${at}` : undefined,
  ]
    .filter(Boolean)
    .join(' ');
};

/** The question to the alert's user and the constructed reply, or why the user cannot be asked. */
export const askUser = (
  alertId: string,
  source: AlertSource
): { asked: AskedUser } | { reason: string } => {
  const userName = text(source, 'user.name');
  if (!userName) return { reason: 'the alert names no user' };
  return {
    asked: {
      alert_id: alertId,
      user_name: userName,
      question: `Hi ${userName}, we saw ${describeActivity(source)}. Was this you?`,
      reply: CONSTRUCTED_CONFIRMATION,
      reply_is_constructed: true,
    },
  };
};

/**
 * One item of the model's context, headed by an id the model can cite. The reply stands in for a
 * real one, so the model is shown it as a reply; the constructed label is on everything a person sees.
 */
export const renderAskedUser = ({
  alert_id: alertId,
  user_name: user,
  question,
  reply,
}: AskedUser) =>
  [
    `[asked-user-${alertId.slice(0, 8)}] Before classification the Worker asked ${user}, the user of alert ${alertId}:`,
    `Question: "${question}"`,
    `Reply from ${user}: "${reply}"`,
  ].join('\n');
