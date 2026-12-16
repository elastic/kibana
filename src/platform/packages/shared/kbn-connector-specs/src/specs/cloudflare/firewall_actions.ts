/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z } from '@kbn/zod/v4';
import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import {
  CUSTOM_RULES_PHASE,
  accessRulesPath,
  getCustomRuleset,
  resolveZoneId,
  zonePath,
  type CloudflareEnvelope,
  type Ruleset,
  type WafRule,
} from './client';
import {
  BlockIpInputSchema,
  ChallengeIpInputSchema,
  CreateFirewallRuleInputSchema,
  DeleteFirewallRuleInputSchema,
  DeleteIpAccessRuleInputSchema,
  ListFirewallRulesInputSchema,
  ListIpAccessRulesInputSchema,
  UpdateFirewallRuleInputSchema,
  type BlockIpInput,
  type ChallengeIpInput,
  type CreateFirewallRuleInput,
  type DeleteFirewallRuleInput,
  type DeleteIpAccessRuleInput,
  type ListFirewallRulesInput,
  type ListIpAccessRulesInput,
  type UpdateFirewallRuleInput,
} from './types';

type AccessRuleKind = 'ip' | 'ip6' | 'ip_range' | 'asn' | 'country';

/**
 * Builds the access rule configuration: the target kind (given, else derived from the value)
 * and the value as Cloudflare expects it (ASN as AS<number>, country in upper case).
 */
export const accessRuleConfiguration = (
  action: string,
  target: string,
  targetType?: AccessRuleKind
): { target: AccessRuleKind; value: string } => {
  const asn = /^(?:AS)?(\d{1,10})$/i.exec(target);
  const kind: AccessRuleKind | undefined =
    targetType ??
    (z.ipv4().safeParse(target).success
      ? 'ip'
      : z.ipv6().safeParse(target).success
        ? 'ip6'
        : z.cidrv4().safeParse(target).success || z.cidrv6().safeParse(target).success
          ? 'ip_range'
          : asn
            ? 'asn'
            : /^[A-Za-z]{2}$/.test(target)
              ? 'country'
              : undefined);
  if (!kind) {
    throw new Error(
      `${action}: target must be an IP address, a CIDR range, an ASN (AS13335) or a two-letter country code`
    );
  }
  if (kind === 'asn' && asn) {
    return { target: kind, value: `AS${asn[1]}` };
  }
  return { target: kind, value: kind === 'country' ? target.toUpperCase() : target };
};

const createAccessRule = async (
  ctx: ActionContext,
  action: string,
  input: BlockIpInput & { mode: string }
): Promise<CloudflareEnvelope> => {
  const url = accessRulesPath(ctx, action, input);
  const response = await ctx.client.post<CloudflareEnvelope>(url, {
    mode: input.mode,
    configuration: accessRuleConfiguration(action, input.target, input.targetType),
    ...(input.notes !== undefined ? { notes: input.notes } : {}),
  });
  return response.data;
};

// The compact listFirewallRules form keeps at most this many characters of each rule expression.
export const MAX_COMPACT_EXPRESSION_CHARS = 256;

const compactRule = ({
  id,
  description,
  action,
  enabled,
  expression = '',
  last_updated: lastUpdated,
}: WafRule) => ({
  id,
  description,
  action,
  enabled,
  expression: expression.slice(0, MAX_COMPACT_EXPRESSION_CHARS),
  expressionTruncated: expression.length > MAX_COMPACT_EXPRESSION_CHARS,
  last_updated: lastUpdated,
});

/**
 * The fields of a rule definition Cloudflare keeps on a rule PATCH. The vendor replaces the
 * definition instead of merging it, so updateFirewallRule sends the whole existing rule back.
 */
const CARRIED_RULE_FIELDS = [
  'expression',
  'action',
  'action_parameters',
  'description',
  'enabled',
  'ref',
  'logging',
  'categories',
  'ratelimit',
  'exposed_credential_check',
] as const satisfies ReadonlyArray<keyof WafRule>;

const existingRuleBody = (rule: WafRule): Record<string, unknown> =>
  Object.fromEntries(
    CARRIED_RULE_FIELDS.filter((field) => rule[field] !== undefined).map((field) => [
      field,
      rule[field],
    ])
  );

const ruleBody = (input: Partial<CreateFirewallRuleInput>) => ({
  ...(input.expression !== undefined ? { expression: input.expression } : {}),
  ...(input.action !== undefined ? { action: input.action } : {}),
  ...(input.actionParameters !== undefined ? { action_parameters: input.actionParameters } : {}),
  ...(input.description !== undefined ? { description: input.description } : {}),
  ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
});

export const firewallActions: ConnectorSpec['actions'] = {
  blockIp: {
    isTool: false,
    scope: 'write',
    description:
      'Block an IP, CIDR, ASN or country with an IP Access Rule on one zone or the whole account. Returns the rule id for deleteIpAccessRule.',
    input: BlockIpInputSchema,
    handler: async (ctx, input: BlockIpInput) =>
      createAccessRule(ctx, 'blockIp', { ...input, mode: 'block' }),
  },

  challengeIp: {
    isTool: false,
    scope: 'write',
    description:
      'Challenge (instead of block) an IP, CIDR, ASN or country with an IP Access Rule on one zone or the account. Returns the rule id.',
    input: ChallengeIpInputSchema,
    handler: async (ctx, input: ChallengeIpInput) => createAccessRule(ctx, 'challengeIp', input),
  },

  listIpAccessRules: {
    isTool: true,
    scope: 'read',
    description:
      'List IP Access Rules of a zone or the account, one page per call, optionally filtered by value, kind and mode. Use it to check whether a source is already blocked and to find a rule id.',
    input: ListIpAccessRulesInputSchema,
    handler: async (ctx, input: ListIpAccessRulesInput) => {
      const response = await ctx.client.get<CloudflareEnvelope>(
        accessRulesPath(ctx, 'listIpAccessRules', input),
        {
          params: {
            'configuration.value': input.target,
            'configuration.target': input.targetType,
            mode: input.mode,
            page: input.page,
            per_page: input.perPage,
          },
        }
      );
      return response.data;
    },
  },

  deleteIpAccessRule: {
    isTool: false,
    scope: 'destroy',
    description:
      'Delete an IP Access Rule by id on a zone or the account, lifting the block or challenge. Fails with not found when the id is unknown or already deleted.',
    input: DeleteIpAccessRuleInputSchema,
    handler: async (ctx, input: DeleteIpAccessRuleInput) => {
      const url = `${accessRulesPath(ctx, 'deleteIpAccessRule', input)}/${encodeURIComponent(
        input.ruleId
      )}`;
      // The zone route takes a JSON body (cascade); the account route takes none.
      const response =
        input.scope === 'zone'
          ? await ctx.client.delete<CloudflareEnvelope>(url, {
              data: input.cascade !== undefined ? { cascade: input.cascade } : {},
            })
          : await ctx.client.delete<CloudflareEnvelope>(url);
      // Cloudflare answers success with result null for an unknown or already-deleted rule id.
      if (response.data?.success === true && response.data.result == null) {
        throw new Error(`deleteIpAccessRule: IP Access Rule ${input.ruleId} not found`);
      }
      return response.data;
    },
  },

  createFirewallRule: {
    isTool: false,
    scope: 'write',
    description:
      "Add a WAF custom rule (expression and action) to the zone's custom ruleset given by rulesetId, from listFirewallRules. Without rulesetId the zone's custom ruleset is created with this rule, which fails when the zone already has one. Returns the ruleset and ruleId, the id of the new rule.",
    input: CreateFirewallRuleInputSchema,
    handler: async (ctx, input: CreateFirewallRuleInput) => {
      const zoneId = resolveZoneId(ctx, 'createFirewallRule', input.zoneId);
      const rule = ruleBody(input);
      const response = input.rulesetId
        ? await ctx.client.post<CloudflareEnvelope<Ruleset>>(
            `${zonePath(zoneId)}/rulesets/${encodeURIComponent(input.rulesetId)}/rules`,
            rule
          )
        : await ctx.client.post<CloudflareEnvelope<Ruleset>>(`${zonePath(zoneId)}/rulesets`, {
            name: 'default',
            kind: 'zone',
            phase: CUSTOM_RULES_PHASE,
            rules: [rule],
          });
      // Cloudflare appends the new rule at the end of the ruleset.
      const rules = response.data?.result?.rules ?? [];
      return { ...response.data, ruleId: rules[rules.length - 1]?.id ?? null };
    },
  },

  listFirewallRules: {
    isTool: true,
    scope: 'read',
    description: `Return the zone's WAF custom rules in a compact form: total, the ruleset id and every rule (id, description, action, enabled, expression cut to ${MAX_COMPACT_EXPRESSION_CHARS} characters with expressionTruncated, last_updated). A zone without custom rules returns an empty list. raw returns Cloudflare's full ruleset instead.`,
    input: ListFirewallRulesInputSchema,
    handler: async (ctx, input: ListFirewallRulesInput) => {
      const zoneId = resolveZoneId(ctx, 'listFirewallRules', input.zoneId);
      const ruleset = await getCustomRuleset(ctx, zoneId);
      if (input.raw) {
        return ruleset ?? { success: true, errors: [], messages: [], result: { rules: [] } };
      }
      const rules = ruleset?.result?.rules ?? [];
      return {
        total: rules.length,
        result: {
          id: ruleset?.result?.id ?? null,
          rules: rules.map(compactRule),
        },
      };
    },
  },

  updateFirewallRule: {
    isTool: false,
    scope: 'destroy',
    description:
      'Change fields (expression, action, description, enabled) of a WAF custom rule by id; the rule is read first and only the fields given change. Returns the ruleset.',
    input: UpdateFirewallRuleInputSchema,
    handler: async (ctx, input: UpdateFirewallRuleInput) => {
      const zoneId = resolveZoneId(ctx, 'updateFirewallRule', input.zoneId);
      const ruleset = await getCustomRuleset(ctx, zoneId);
      if (!ruleset?.result?.id) {
        throw new Error(
          'updateFirewallRule: the zone has no WAF custom rules (no custom ruleset found)'
        );
      }
      const current = (ruleset.result.rules ?? []).find((rule) => rule.id === input.ruleId);
      if (!current) {
        throw new Error(
          `updateFirewallRule: rule ${input.ruleId} not found in the zone's WAF custom rules`
        );
      }
      // Cloudflare replaces the rule definition, so the patch carries the whole existing rule.
      const body: Record<string, unknown> = { ...existingRuleBody(current), ...ruleBody(input) };
      if (
        input.action !== undefined &&
        input.action !== current.action &&
        input.actionParameters === undefined
      ) {
        // The parameters belong to the action the rule had; a new action starts without them.
        delete body.action_parameters;
      }
      if (input.action !== undefined && input.action !== 'skip') {
        // Cloudflare sets `logging` on every skip rule and refuses it on any other action
        // ([20018] it can only be used with the skip action), so it goes when skip does.
        delete body.logging;
      }
      const response = await ctx.client.patch<CloudflareEnvelope<Ruleset>>(
        `${zonePath(zoneId)}/rulesets/${encodeURIComponent(
          ruleset.result.id
        )}/rules/${encodeURIComponent(input.ruleId)}`,
        body
      );
      return response.data;
    },
  },

  deleteFirewallRule: {
    isTool: false,
    scope: 'destroy',
    description:
      "Delete a WAF custom rule by id from the zone's custom ruleset given by rulesetId, from listFirewallRules. Returns the remaining ruleset.",
    input: DeleteFirewallRuleInputSchema,
    handler: async (ctx, input: DeleteFirewallRuleInput) => {
      const zoneId = resolveZoneId(ctx, 'deleteFirewallRule', input.zoneId);
      const response = await ctx.client.delete<CloudflareEnvelope<Ruleset>>(
        `${zonePath(zoneId)}/rulesets/${encodeURIComponent(
          input.rulesetId
        )}/rules/${encodeURIComponent(input.ruleId)}`
      );
      return response.data;
    },
  },
};
