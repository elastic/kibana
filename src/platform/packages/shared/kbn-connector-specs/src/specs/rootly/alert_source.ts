/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isAxiosError } from 'axios';
import type { ActionContext, ActionDefinition, ConnectorSpec } from '../../connector_spec';
import { RootlySendAlertEventInputSchema, type RootlySendAlertEventInput } from './types';

// Rootly's Kibana alert source. It deduplicates by `dedup_key`, closes the alert on
// `event: "resolve"`, and pages through the source's alert routes, which the REST API's
// `POST /v1/alerts` does not.
export const ROOTLY_KIBANA_ALERT_SOURCE_URL =
  'https://webhooks.rootly.com/webhooks/incoming/kibana_webhooks';

// The alert source secret is stored as an `api_key_header` credential on the `Authorization`
// header. API key connectors use `bearer`.
export const ALERT_SOURCE_AUTH_TYPE = 'api_key_header';

export const isAlertSourceAuth = (ctx: ActionContext): boolean =>
  ctx.secrets?.authType === ALERT_SOURCE_AUTH_TYPE;

// Rootly reads the secret only as `Authorization: Bearer <secret>`, with that exact casing and one
// space. Users may paste the bare secret or a full header value, so drop any scheme and add it back.
const alertSourceAuthHeader = (ctx: ActionContext): string => {
  const secret = String(ctx.secrets?.Authorization ?? '')
    .trim()
    .replace(/^bearer\s+/i, '');
  return `Bearer ${secret}`;
};

// The secret goes only to Rootly's webhook host: a redirect is not followed with it attached. A
// redirect fails the call, since an alert event that went nowhere must not look delivered.
const alertSourceRequestConfig = (ctx: ActionContext) => ({
  headers: { Authorization: alertSourceAuthHeader(ctx), 'Content-Type': 'application/json' },
  maxRedirects: 0,
});

// Keeps the axios error. Rootly's webhook errors carry `error` (e.g. a plan limit, answered with 401)
// and `error_code`; append them so a 401 is not read as a bad secret when it is not.
const prependAction = (action: string, error: unknown): unknown => {
  if (isAxiosError<{ error?: unknown; error_code?: unknown }>(error)) {
    const data = error.response?.data;
    const vendor = [data?.error, data?.error_code].filter((part) => typeof part === 'string');
    const location = error.response?.headers?.location;
    error.message = `Rootly ${action} failed: ${error.message}${
      vendor.length > 0 ? `: ${vendor.join(' ')}` : ''
    }${typeof location === 'string' ? ` (redirected to ${location})` : ''}`;
  }
  return error;
};

// Actions that take the alert source secret. Every other action calls Rootly's REST API.
const ALERT_SOURCE_ACTIONS = new Set(['sendAlertEvent']);

/**
 * Makes the REST API actions refuse a connector created with the alert source secret before any
 * request: that secret is not an API key, and its auth type would otherwise send it to
 * api.rootly.com. Once actions can declare `supportedAuthTypes`
 * (https://github.com/elastic/kibana/pull/289661), that replaces this guard and also warns in the
 * workflow editor.
 */
export const withApiKeyGuard = <T extends ConnectorSpec['actions']>(actions: T): T =>
  Object.fromEntries(
    Object.entries(actions).map(([name, action]) => [
      name,
      ALERT_SOURCE_ACTIONS.has(name)
        ? action
        : {
            ...action,
            handler: async (ctx: ActionContext, input: unknown) => {
              if (isAlertSourceAuth(ctx)) {
                throw new Error(
                  `Rootly ${name} needs a connector created with a Rootly API key. This connector uses a Kibana alert source secret, which only supports sendAlertEvent.`
                );
              }
              return action.handler(ctx, input);
            },
          },
    ])
  ) as T;

const buildAlertEventBody = (input: RootlySendAlertEventInput) => {
  const body: Record<string, unknown> = { event: input.event, dedup_key: input.dedupKey };
  if (input.title) body.title = input.title;
  if (input.description) body.description = input.description;
  if (input.url) body.url = input.url;
  if (input.urgency) body.urgency = input.urgency;
  if (input.labels) body.labels = input.labels;
  if (input.kibana) {
    const { ruleId, ruleName, alertId, spaceId } = input.kibana;
    const kibana = {
      ...(ruleId && { rule_id: ruleId }),
      ...(ruleName && { rule_name: ruleName }),
      ...(alertId && { alert_id: alertId }),
      ...(spaceId && { space: spaceId }),
    };
    if (Object.keys(kibana).length > 0) body.kibana = kibana;
  }
  return body;
};

const alertEventUrl = (input: RootlySendAlertEventInput): string => {
  const target = input.notificationTarget;
  if (!target) return ROOTLY_KIBANA_ALERT_SOURCE_URL;
  return `${ROOTLY_KIBANA_ALERT_SOURCE_URL}/notify/${encodeURIComponent(
    target.type
  )}/${encodeURIComponent(target.id)}`;
};

export const sendAlertEvent: ActionDefinition<RootlySendAlertEventInput> = {
  // Paging people is a side effect an agent should not take on its own; Workflows still run it.
  isTool: false,
  // "resolve" closes an existing alert.
  scope: 'destroy',
  description:
    'Send a Kibana alert to Rootly\'s Kibana alert source, which pages on-call through its alert routes. Send event "trigger" when the alert fires and "resolve" with the same dedupKey when it recovers; repeat triggers update one Rootly alert. Needs a connector created with the alert source secret. Returns the HTTP status once Rootly has accepted the event; Rootly processes it afterwards, so an unknown notification target or a "resolve" with no open alert does not fail the call.',
  input: RootlySendAlertEventInputSchema,
  handler: async (ctx, input: RootlySendAlertEventInput) => {
    if (!isAlertSourceAuth(ctx)) {
      throw new Error(
        'Rootly sendAlertEvent needs a connector created with a Kibana alert source secret (Rootly > Alerts > Sources > Kibana), not an API key.'
      );
    }
    try {
      const response = await ctx.client.post(
        alertEventUrl(input),
        buildAlertEventBody(input),
        alertSourceRequestConfig(ctx)
      );
      return { status: response.status, event: input.event, dedupKey: input.dedupKey };
    } catch (error) {
      throw prependAction('sendAlertEvent', error);
    }
  },
};

/**
 * Checks the alert source secret without creating an alert. Rootly checks the secret before the
 * body, and rejects a body with no `dedup_key` with 400, so an empty body answers 400 for a valid
 * secret and 401 for an unknown one. A valid secret gets 404 while the organization does not have
 * the Kibana alert source enabled.
 */
export const testAlertSourceConnection = async (ctx: ActionContext) => {
  try {
    await ctx.client.post(
      ROOTLY_KIBANA_ALERT_SOURCE_URL,
      {},
      { ...alertSourceRequestConfig(ctx), validateStatus: (status: number) => status === 400 }
    );
  } catch (error) {
    const status = isAxiosError(error) ? error.response?.status : undefined;
    const hint =
      status === 401
        ? ' (Rootly matched no Kibana alert source to this secret)'
        : status === 404
          ? ' (the secret is valid, but the Kibana alert source is not enabled for this Rootly organization)'
          : '';
    throw prependAction(`test${hint}`, error);
  }
  return {
    message: 'Rootly accepted the Kibana alert source secret. No alert was created.',
  };
};
