/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';

// Path-safe Cloudflare identifier (letters, digits, underscore, hyphen): no dot segments or separators.
const ID_PATTERN = /^[A-Za-z0-9_-]+$/;
// The Rulesets API documents its rule ids as 32 lower-case hex characters.
const HEX32_PATTERN = /^[0-9a-f]{32}$/;

export const id = (what: string, max = 32) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(ID_PATTERN, `${what} must contain only letters, digits, underscore or hyphen`);

// Account, list and list item ids are exactly 32 characters (Rules Lists API).
const id32 = (what: string) =>
  z
    .string()
    .trim()
    .length(32)
    .regex(ID_PATTERN, `${what} must contain only letters, digits, underscore or hyphen`);

export const zoneId = () =>
  z
    .string()
    .trim()
    .max(32)
    .regex(HEX32_PATTERN, 'zoneId must be 32 lower-case hex characters')
    .optional()
    .describe('Zone id (32 hex characters). Defaults to the connection default zone.');
export const accountId = () =>
  id32('accountId')
    .optional()
    .describe('Account id (32 characters). Defaults to the connection account.');
const scope = () =>
  z
    .enum(['zone', 'account'])
    .describe('zone: rule on one zone. account: rule on every zone of the account.');
export const page = () =>
  z.number().int().min(1).max(100000).optional().describe('Page number, from 1.');

// listFirewallRules and listIpLists: Cloudflare does not page these routes and takes no
// limit parameter, so both actions return every row the vendor sends. The compact form
// keeps the useful fields of each row; raw returns Cloudflare's own response unchanged.
const raw = (what: string) =>
  z
    .boolean()
    .optional()
    .describe(
      `Return the full Cloudflare response (every ${what} with every field) instead of the compact form. Defaults to false.`
    );

const ACCESS_RULE_KINDS = ['ip', 'ip6', 'ip_range', 'asn', 'country'] as const;
const WAF_ACTIONS = [
  'block',
  'challenge',
  'js_challenge',
  'managed_challenge',
  'log',
  'skip',
] as const;

const target = () =>
  z
    .string()
    .trim()
    .min(1)
    .max(64)
    .describe('IP address, CIDR, ASN (for example AS13335) or two-letter country code.');
const targetType = () =>
  z
    .enum(ACCESS_RULE_KINDS)
    .optional()
    .describe('Kind of target. Derived from target when omitted.');
const notes = () =>
  z
    .string()
    .max(1024)
    .optional()
    .describe(
      'Note stored on the rule, for example the case id (connector limit 1024 characters).'
    );

// Cloudflare documents the fields the skip action takes (ruleset, rulesets, rules, phases,
// products). Typing them keeps a free-form object out of the generated tool schema.
const actionParameters = () =>
  z
    .object({
      ruleset: z
        .literal('current')
        .optional()
        .describe('Skip the current ruleset; the only value is current.'),
      rulesets: z
        .array(z.string().trim().min(1).max(64))
        .max(50)
        .optional()
        .describe('Ids of the rulesets to skip, at most 50.'),
      rules: z
        .record(
          z.string().trim().min(1).max(64),
          z.array(z.string().trim().min(1).max(64)).max(200)
        )
        .optional()
        .describe('Rule ids to skip per ruleset id, at most 200 ids per ruleset.'),
      phases: z
        .array(z.string().trim().min(1).max(64))
        .max(20)
        .optional()
        .describe('Names of the phases to skip, at most 20.'),
      products: z
        .array(z.string().trim().min(1).max(64))
        .max(20)
        .optional()
        .describe('Names of the security products to skip, at most 20.'),
    })
    .strict()
    .optional()
    .describe('Parameters of the skip action. Required when action is skip.');
const expression = () =>
  z
    .string()
    .trim()
    .min(1)
    .max(4096)
    .describe(
      'Rule expression, for example (ip.src eq 192.0.2.1). At most 4096 characters (connector limit).'
    );
const wafDescription = () =>
  z
    .string()
    .trim()
    .min(1)
    .max(1024)
    .describe('Rule description; use a unique text (connector limit 1024 characters).');

// ---------------------------------------------------------------------------
// IP access rules
// ---------------------------------------------------------------------------

export const BlockIpInputSchema = lazySchema(() =>
  z
    .object({
      scope: scope(),
      zoneId: zoneId(),
      accountId: accountId(),
      target: target(),
      targetType: targetType(),
      notes: notes(),
    })
    .strict()
);
export type BlockIpInput = z.infer<typeof BlockIpInputSchema>;

export const ChallengeIpInputSchema = lazySchema(() =>
  z
    .object({
      scope: scope(),
      zoneId: zoneId(),
      accountId: accountId(),
      target: target(),
      targetType: targetType(),
      mode: z
        .enum(['managed_challenge', 'js_challenge', 'challenge'])
        .describe('managed_challenge (Cloudflare picks), js_challenge or challenge (interactive).'),
      notes: notes(),
    })
    .strict()
);
export type ChallengeIpInput = z.infer<typeof ChallengeIpInputSchema>;

export const ListIpAccessRulesInputSchema = lazySchema(() =>
  z
    .object({
      scope: scope(),
      zoneId: zoneId(),
      accountId: accountId(),
      target: z.string().trim().min(1).max(64).optional().describe('Only rules for this value.'),
      // Cloudflare's list filter is narrower than the create body: GET
      // /firewall/access_rules/rules accepts only ip, ip_range, asn and country for
      // configuration.target, while POST also accepts ip6. Do not widen this to
      // ACCESS_RULE_KINDS: the vendor rejects ip6 here.
      targetType: z
        .enum(['ip', 'ip_range', 'asn', 'country'])
        .optional()
        .describe('Only rules of this kind.'),
      mode: z
        .enum(['block', 'challenge', 'whitelist', 'js_challenge', 'managed_challenge'])
        .optional()
        .describe('Only rules with this mode.'),
      page: page(),
      perPage: z
        .number()
        .int()
        .min(1)
        .max(100)
        .optional()
        .describe('Rules per page, 1 to 100 (connector limit, keeps the answer small).'),
    })
    .strict()
);
export type ListIpAccessRulesInput = z.infer<typeof ListIpAccessRulesInputSchema>;

export const DeleteIpAccessRuleInputSchema = lazySchema(() =>
  z
    .object({
      scope: scope(),
      zoneId: zoneId(),
      accountId: accountId(),
      ruleId: id('ruleId').describe('Access rule id, from listIpAccessRules or blockIp.'),
      cascade: z
        .enum(['none', 'basic', 'aggressive'])
        .optional()
        .describe('Zone rules only: also delete matching rules on the owner other zones.'),
    })
    .strict()
    .refine((v) => v.scope === 'zone' || v.cascade === undefined, {
      message: 'deleteIpAccessRule: cascade is only allowed with scope zone',
      path: ['cascade'],
    })
);
export type DeleteIpAccessRuleInput = z.infer<typeof DeleteIpAccessRuleInputSchema>;

// ---------------------------------------------------------------------------
// WAF custom rules
// ---------------------------------------------------------------------------

const skipNeedsParameters = (action: string) => ({
  message: `${action}: actionParameters is required when action is skip`,
  path: ['actionParameters'],
});

const wafRulesetId = () =>
  z
    .string()
    .trim()
    .max(32)
    .regex(HEX32_PATTERN, 'rulesetId must be 32 lower-case hex characters')
    .describe("The zone's WAF custom ruleset id (32 hex characters), from listFirewallRules.");

export const CreateFirewallRuleInputSchema = lazySchema(() =>
  z
    .object({
      zoneId: zoneId(),
      rulesetId: wafRulesetId()
        .optional()
        .describe(
          "The zone's WAF custom ruleset id (32 hex characters), from listFirewallRules. Without it the zone's custom ruleset is created with this rule, which fails when the zone already has one."
        ),
      expression: expression(),
      action: z.enum(WAF_ACTIONS).describe('What the rule does on a match.'),
      actionParameters: actionParameters(),
      description: wafDescription(),
      enabled: z.boolean().default(true).describe('Whether the rule is active. Default true.'),
    })
    .strict()
    .refine(
      (v) => v.action !== 'skip' || v.actionParameters !== undefined,
      skipNeedsParameters('createFirewallRule')
    )
);
export type CreateFirewallRuleInput = z.infer<typeof CreateFirewallRuleInputSchema>;

export const ListFirewallRulesInputSchema = lazySchema(() =>
  z.object({ zoneId: zoneId(), raw: raw('rule') }).strict()
);
export type ListFirewallRulesInput = z.infer<typeof ListFirewallRulesInputSchema>;

const wafRuleId = () =>
  z
    .string()
    .trim()
    .max(32)
    .regex(HEX32_PATTERN, 'ruleId must be 32 lower-case hex characters')
    .describe('WAF custom rule id (32 hex characters), from listFirewallRules.');

export const UpdateFirewallRuleInputSchema = lazySchema(() =>
  z
    .object({
      zoneId: zoneId(),
      ruleId: wafRuleId(),
      expression: expression().optional(),
      action: z.enum(WAF_ACTIONS).optional().describe('What the rule does on a match.'),
      actionParameters: actionParameters(),
      description: wafDescription().optional(),
      enabled: z.boolean().optional().describe('Whether the rule is active.'),
    })
    .strict()
    .refine(
      (v) =>
        [v.expression, v.action, v.actionParameters, v.description, v.enabled].some(
          (f) => f !== undefined
        ),
      { message: 'updateFirewallRule: give at least one field to change' }
    )
    .refine(
      (v) => v.action !== 'skip' || v.actionParameters !== undefined,
      skipNeedsParameters('updateFirewallRule')
    )
);
export type UpdateFirewallRuleInput = z.infer<typeof UpdateFirewallRuleInputSchema>;

export const DeleteFirewallRuleInputSchema = lazySchema(() =>
  z.object({ zoneId: zoneId(), rulesetId: wafRulesetId(), ruleId: wafRuleId() }).strict()
);
export type DeleteFirewallRuleInput = z.infer<typeof DeleteFirewallRuleInputSchema>;

// ---------------------------------------------------------------------------
// Account IP lists
// ---------------------------------------------------------------------------

const listId = () => id32('listId').describe('IP list id, from listIpLists.');

export const AddIpListItemInputSchema = lazySchema(() =>
  z
    .object({
      accountId: accountId(),
      listId: listId(),
      ip: z
        .union([z.ipv4().max(15), z.ipv6().max(45), z.cidrv4().max(18), z.cidrv6().max(49)])
        .describe('IP address or CIDR (IPv4 /8 to /32, IPv6 /12 to /128).'),
      comment: z
        .string()
        .max(1024)
        .optional()
        .describe('Comment on the list item, up to 1024 characters (connector limit).'),
    })
    .strict()
);
export type AddIpListItemInput = z.infer<typeof AddIpListItemInputSchema>;

export const ListIpListsInputSchema = lazySchema(() =>
  z.object({ accountId: accountId(), raw: raw('list') }).strict()
);
export type ListIpListsInput = z.infer<typeof ListIpListsInputSchema>;

export const RemoveIpListItemInputSchema = lazySchema(() =>
  z
    .object({
      accountId: accountId(),
      listId: listId(),
      itemIds: z
        .array(id32('itemIds'))
        .min(1)
        .max(1000)
        .describe(
          'Item ids (32 characters each) from listIpListItems, 1 to 1000 (connector limit).'
        ),
    })
    .strict()
);
export type RemoveIpListItemInput = z.infer<typeof RemoveIpListItemInputSchema>;

export const CreateIpListInputSchema = lazySchema(() =>
  z
    .object({
      accountId: accountId(),
      name: z
        .string()
        .trim()
        .min(1)
        .max(50)
        .regex(/^[a-zA-Z0-9_]+$/, 'name must contain only letters, digits and underscore')
        .describe('List name: letters, digits and underscore, at most 50.'),
      description: z
        .string()
        .max(500)
        .optional()
        .describe('List description, at most 500 characters.'),
    })
    .strict()
);
export type CreateIpListInput = z.infer<typeof CreateIpListInputSchema>;

export const DeleteIpListInputSchema = lazySchema(() =>
  z.object({ accountId: accountId(), listId: listId() }).strict()
);
export type DeleteIpListInput = z.infer<typeof DeleteIpListInputSchema>;

export const ListIpListItemsInputSchema = lazySchema(() =>
  z
    .object({
      accountId: accountId(),
      listId: listId(),
      search: z
        .string()
        .trim()
        .min(1)
        .max(253)
        .optional()
        .describe('Only items whose address or range starts with this value.'),
      perPage: z.number().int().min(1).max(500).optional().describe('Items per page, 1 to 500.'),
      cursor: z
        .string()
        .trim()
        .min(1)
        .max(2048)
        .optional()
        .describe('result_info.cursors.after of the previous call.'),
    })
    .strict()
);
export type ListIpListItemsInput = z.infer<typeof ListIpListItemsInputSchema>;

export const GetIpListBulkOperationInputSchema = lazySchema(() =>
  z
    .object({
      accountId: accountId(),
      operationId: id('operationId', 64).describe(
        'The result.operation_id returned when items were added to or removed from the list.'
      ),
    })
    .strict()
);
export type GetIpListBulkOperationInput = z.infer<typeof GetIpListBulkOperationInputSchema>;
