/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';

/** Cloudflare has one global API host for every customer (REST and GraphQL). */
export const API_BASE = 'https://api.cloudflare.com/client/v4';

/** Phase of the zone entry point ruleset that holds the WAF custom rules. */
export const CUSTOM_RULES_PHASE = 'http_request_firewall_custom';

/** The Cloudflare v4 response envelope. */
export interface CloudflareEnvelope<T = unknown> {
  success: boolean;
  errors: Array<{ code?: number; message?: string }>;
  messages: Array<{ code?: number; message?: string }>;
  result: T;
  result_info?: Record<string, unknown>;
}

export interface WafRule {
  id: string;
  action?: string;
  action_parameters?: Record<string, unknown>;
  expression?: string;
  description?: string;
  enabled?: boolean;
  ref?: string;
  logging?: Record<string, unknown>;
  categories?: string[];
  ratelimit?: Record<string, unknown>;
  exposed_credential_check?: Record<string, unknown>;
  last_updated?: string;
}

export interface Ruleset {
  id: string;
  version?: string;
  rules?: WafRule[];
}

const configValue = (ctx: ActionContext, key: string): string | undefined => {
  const value = ctx.config?.[key];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
};

/** The zone id of the call, else the connection default zone; fails before any request when neither is set. */
export const resolveZoneId = (ctx: ActionContext, action: string, zoneId?: string): string => {
  const resolved = zoneId ?? configValue(ctx, 'zoneId');
  if (!resolved) {
    throw new Error(`${action}: zoneId is required (no default zone in the connection)`);
  }
  return resolved;
};

/** The account id of the call, else the connection account id. */
export const resolveAccountId = (
  ctx: ActionContext,
  action: string,
  accountId?: string
): string => {
  const resolved = accountId ?? configValue(ctx, 'accountId');
  if (!resolved) {
    throw new Error(`${action}: accountId is required (no account in the connection)`);
  }
  return resolved;
};

export const zonePath = (zoneId: string): string =>
  `${API_BASE}/zones/${encodeURIComponent(zoneId)}`;

export const accountPath = (accountId: string): string =>
  `${API_BASE}/accounts/${encodeURIComponent(accountId)}`;

/** Base path of the IP access rules of a zone or an account. */
export const accessRulesPath = (
  ctx: ActionContext,
  action: string,
  input: { scope: 'zone' | 'account'; zoneId?: string; accountId?: string }
): string =>
  input.scope === 'zone'
    ? `${zonePath(resolveZoneId(ctx, action, input.zoneId))}/firewall/access_rules/rules`
    : `${accountPath(resolveAccountId(ctx, action, input.accountId))}/firewall/access_rules/rules`;

const statusOf = (error: unknown): number | undefined =>
  (error as { response?: { status?: number } })?.response?.status;

/**
 * Adds the codes and messages of the v4 envelope `errors` to a failed request, naming the action.
 * The error is reworded in place: the executor reads the HTTP status and Retry-After from it.
 */
export const withCloudflareErrors = (action: string, error: unknown): unknown => {
  const errors = (error as { response?: { data?: { errors?: unknown } } })?.response?.data?.errors;
  if (!(error instanceof Error) || !Array.isArray(errors)) {
    return error;
  }
  const detail = errors
    .map((item: { code?: unknown; message?: unknown }) =>
      [typeof item?.code === 'number' ? `[${item.code}]` : '', item?.message]
        .filter((part) => typeof part === 'string' && part !== '')
        .join(' ')
    )
    .filter((text) => text !== '')
    .join('; ');
  if (detail) {
    error.message = `${action}: ${error.message}: ${detail}`;
  }
  return error;
};

/**
 * Reads the zone's WAF custom rules entry point ruleset. Returns null on HTTP 404 (the zone has
 * no custom ruleset yet); every other error is thrown unchanged.
 */
export const getCustomRuleset = async (
  ctx: ActionContext,
  zoneId: string
): Promise<CloudflareEnvelope<Ruleset> | null> => {
  try {
    const response = await ctx.client.get<CloudflareEnvelope<Ruleset>>(
      `${zonePath(zoneId)}/rulesets/phases/${CUSTOM_RULES_PHASE}/entrypoint`
    );
    return response.data;
  } catch (error) {
    if (statusOf(error) === 404) {
      return null;
    }
    throw error;
  }
};

/** The ruleset id of the zone's custom rules, for the rule routes; throws when the zone has none. */
export const requireCustomRulesetId = async (
  ctx: ActionContext,
  action: string,
  zoneId: string
): Promise<string> => {
  const ruleset = await getCustomRuleset(ctx, zoneId);
  if (!ruleset?.result?.id) {
    throw new Error(`${action}: the zone has no WAF custom rules (no custom ruleset found)`);
  }
  return ruleset.result.id;
};
