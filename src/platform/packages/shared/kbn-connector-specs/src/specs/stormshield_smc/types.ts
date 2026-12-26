/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';

/** Stormshield documents 255 characters for object names and 127 for firewall names. */
const MAX_OBJECT_NAME_LENGTH = 255;
const MAX_FIREWALL_NAME_LENGTH = 127;
/** Stormshield cuts the comment of a host object after 255 characters. */
const MAX_HOST_COMMENT_LENGTH = 255;

/** Our own guards against a mistyped or runaway input: Stormshield documents no upper bound. */
const MAX_DEPLOYMENT_COMMENT_LENGTH = 1000;
const MAX_MEMBERS = 1000;
const MAX_FIREWALLS = 500;
const MAX_RULE_NAME_LENGTH = 255;
const MAX_RULE_COMMENT_LENGTH = 1000;
const MAX_RULE_OBJECTS = 100;
const MAX_UUID_LENGTH = 36;

export const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;

/**
 * A name goes into the path of a request, where `.` and `..` would lead to another route, such as
 * the one that deletes an object. SMC checks the other characters itself.
 */
const nameSchema = (maxLength: number) =>
  z
    .string()
    .min(1)
    .max(maxLength)
    .refine((value) => value !== '.' && value !== '..', { message: 'Must not be . or ..' });

const ObjectNameSchema = lazySchema(() => nameSchema(MAX_OBJECT_NAME_LENGTH));
const FirewallNameSchema = lazySchema(() => nameSchema(MAX_FIREWALL_NAME_LENGTH));

/** A single IPv4 or IPv6 host address. Prefixes and ranges are refused. */
export const SingleIpSchema = lazySchema(() =>
  z
    .union([z.ipv4().max(15), z.ipv6().max(45)], {
      error: 'Use one IPv4 or IPv6 address, without a prefix or a range.',
    })
    .refine((value) => value !== '0.0.0.0' && value !== '255.255.255.255' && value !== '::', {
      message: 'Use a single routable address, not 0.0.0.0, 255.255.255.255 or ::',
    })
);

const PageShape = {
  limit: lazySchema(() =>
    z
      .int()
      .min(1)
      .max(MAX_LIMIT)
      .optional()
      .describe(`How many items to return, 1 to ${MAX_LIMIT}. Default ${DEFAULT_LIMIT}.`)
  ),
  offset: lazySchema(() =>
    z.int().min(0).optional().describe('How many items to skip, to read the next page. Default 0.')
  ),
};

export const ListFirewallsInputSchema = lazySchema(() =>
  z
    .object({
      status: z
        .enum(['Operational', 'Provisioned', 'Disconnected', 'Critical', 'Non-Critical'])
        .optional()
        .describe(
          'Return only the firewalls with this status. Provisioned means that the firewall has never connected to SMC.'
        ),
      ...PageShape,
    })
    .strict()
);
export type ListFirewallsInput = z.infer<typeof ListFirewallsInputSchema>;

export const GetFirewallInputSchema = lazySchema(() =>
  z
    .object({
      name: FirewallNameSchema.describe('Name of the firewall in SMC, from listFirewalls.'),
    })
    .strict()
);
export type GetFirewallInput = z.infer<typeof GetFirewallInputSchema>;

export const ListObjectsInputSchema = lazySchema(() =>
  z
    .object({
      objectType: z
        .enum(['hosts', 'networks', 'ranges', 'fqdns', 'groups'])
        .describe('Type of the objects to list.'),
      search: z
        .string()
        .min(1)
        .max(MAX_OBJECT_NAME_LENGTH)
        .optional()
        .describe(
          'Return only the objects whose name, comment, address or UUID contains this text, in upper or lower case. An address must be written the way SMC stores it. The members of a group are not searched.'
        ),
      ...PageShape,
    })
    .strict()
);
export type ListObjectsInput = z.infer<typeof ListObjectsInputSchema>;

export const CreateHostInputSchema = lazySchema(() =>
  z
    .object({
      name: ObjectNameSchema.describe(
        `Name of the new host object, up to ${MAX_OBJECT_NAME_LENGTH} characters, for example blocked-203.0.113.10. Stormshield does not allow spaces or the characters ! " # , = @ [ \\ | ] / in it.`
      ),
      address: SingleIpSchema.describe(
        'Address of the host: a single IPv4 or IPv6 address, for example 203.0.113.10 or 2001:db8::10. Write an IPv4 address in its IPv4 form, not as ::ffff:203.0.113.10. Ranges, prefixes, 0.0.0.0, 255.255.255.255 and :: are refused.'
      ),
      comment: z
        .string()
        .max(MAX_HOST_COMMENT_LENGTH)
        .optional()
        .describe(
          `Comment saved with the object, up to ${MAX_HOST_COMMENT_LENGTH} characters, for example the ID of the alert that led to the block. Stormshield does not allow double quotes, tabs, < or > in it, so do not use the text of an alert.`
        ),
    })
    .strict()
);
export type CreateHostInput = z.infer<typeof CreateHostInputSchema>;

export const GroupMembersInputSchema = lazySchema(() =>
  z
    .object({
      group: ObjectNameSchema.describe(
        'Name or UUID of an existing object group, from listObjects with objectType groups.'
      ),
      members: z
        .array(ObjectNameSchema)
        .min(1)
        .max(MAX_MEMBERS)
        .describe(
          `Names of the objects to add or remove, 1 to ${MAX_MEMBERS}. Give the names of existing objects, not addresses. A domain name (FQDN) object cannot be in a group.`
        ),
    })
    .strict()
);
export type GroupMembersInput = z.infer<typeof GroupMembersInputSchema>;

export const ListFoldersInputSchema = lazySchema(() => z.object(PageShape).strict());
export type ListFoldersInput = z.infer<typeof ListFoldersInputSchema>;

const RuleOwnerShape = {
  ownerType: lazySchema(() =>
    z
      .enum(['folder', 'firewall'])
      .describe(
        'Where the rules are: in a folder, whose rules apply to all the firewalls below it, or on one firewall.'
      )
  ),
  owner: lazySchema(() =>
    ObjectNameSchema.describe(
      'Name or UUID of the folder, from listFolders, or of the firewall, from listFirewalls.'
    )
  ),
};

export const ListFilterRulesInputSchema = lazySchema(() =>
  z
    .object({
      ...RuleOwnerShape,
      object: z
        .string()
        .min(1)
        .max(MAX_OBJECT_NAME_LENGTH)
        .optional()
        .describe(
          'Return only the rules that have this object, such as a block group, in their source or destination. Give its full name or its UUID. Rules that cover the same addresses with another object are not returned.'
        ),
      ...PageShape,
    })
    .strict()
);
export type ListFilterRulesInput = z.infer<typeof ListFilterRulesInputSchema>;

const ruleObjects = (side: string) =>
  z
    .array(
      z
        .object({
          uuid: z.string().min(1).max(MAX_OBJECT_NAME_LENGTH).describe('UUID of the object.'),
          name: ObjectNameSchema.describe('Name of the object.'),
        })
        .strict()
    )
    .min(1)
    .max(MAX_RULE_OBJECTS)
    .optional()
    .describe(
      `Existing objects that the ${side} of the traffic must match, 1 to ${MAX_RULE_OBJECTS}: hosts, networks, ranges, domain names (FQDN) or groups. Give each one as { uuid, name }, without other fields, from listObjects. Its search can return several objects, so compare the full name. Without it, the rule applies to any ${side}.`
    );

export const CreateFilterRuleInputSchema = lazySchema(() =>
  z
    .object({
      ...RuleOwnerShape,
      name: z
        .string()
        .min(1)
        .max(MAX_RULE_NAME_LENGTH)
        .describe('Name of the rule. SMC and the logs of the firewalls show it.'),
      action: z
        .enum(['block', 'reset', 'pass'])
        .describe(
          'What the firewall does with the traffic. block drops it silently, reset also tells the sender (TCP reset, or ICMP port unreachable for UDP), and pass allows it.'
        ),
      sources: ruleObjects('source'),
      destinations: ruleObjects('destination'),
      position: z
        .union([
          z.enum(['first', 'last']),
          z
            .guid({ error: 'Use first, last, or the UUID of an existing rule.' })
            .max(MAX_UUID_LENGTH),
        ])
        .optional()
        .describe(
          'Place of the rule among the rules of its owner: first, last, or the UUID of an existing rule, which then moves down. For a folder, also give the priority of this existing rule, from listFilterRules. SMC uses last by default. A block must be above the rules that allow the traffic.'
        ),
      priority: z
        .enum(['high', 'low'])
        .optional()
        .describe(
          'For a folder only. The firewalls apply the high priority rules of the folders first, then their own rules, then the low priority rules of the folders. SMC uses high by default.'
        ),
      enabled: z
        .boolean()
        .optional()
        .describe('Set to false to create the rule without using it. Default true.'),
      logLevel: z
        .enum(['log', 'minor', 'major'])
        .optional()
        .describe(
          'log writes all the traffic that matches the rule to the filter logs. minor and major raise an alarm of this level. By default, the firewall writes no filter log for the rule.'
        ),
      comment: z
        .string()
        .max(MAX_RULE_COMMENT_LENGTH)
        .optional()
        .describe(
          `Comment saved with the rule, up to ${MAX_RULE_COMMENT_LENGTH} characters. Stormshield does not allow double quotes, < or > in it, so do not use the text of an alert.`
        ),
    })
    .strict()
    .refine(({ sources, destinations }) => sources !== undefined || destinations !== undefined, {
      message: 'Give sources, destinations or both. Without them, the rule applies to all traffic.',
      path: ['sources'],
    })
    .refine(({ ownerType, priority }) => ownerType === 'folder' || priority === undefined, {
      message: 'Only the rules of a folder have a priority.',
      path: ['priority'],
    })
);
export type CreateFilterRuleInput = z.infer<typeof CreateFilterRuleInputSchema>;

export const DeleteFilterRuleInputSchema = lazySchema(() =>
  z
    .object({
      uuid: z
        .guid()
        .max(MAX_UUID_LENGTH)
        .describe(
          'UUID of the filter rule, from listFilterRules or createFilterRule. SMC also accepts the UUID of a NAT rule or of a separator, and deletes it.'
        ),
    })
    .strict()
);
export type DeleteFilterRuleInput = z.infer<typeof DeleteFilterRuleInputSchema>;

export const DeployConfigurationInputSchema = lazySchema(() =>
  z
    .object({
      firewalls: z
        .array(FirewallNameSchema)
        .min(1)
        .max(MAX_FIREWALLS)
        .describe(
          `Names or UUIDs of the firewalls to deploy to, from listFirewalls, 1 to ${MAX_FIREWALLS}. There is no value for all the firewalls.`
        ),
      comment: z
        .string()
        .max(MAX_DEPLOYMENT_COMMENT_LENGTH)
        .optional()
        .describe(
          `Comment saved in the deployment history, up to ${MAX_DEPLOYMENT_COMMENT_LENGTH} characters. getDeploymentStatus returns it, so a unique text shows that the status is the one of this deployment.`
        ),
    })
    .strict()
);
export type DeployConfigurationInput = z.infer<typeof DeployConfigurationInputSchema>;

export const GetDeploymentStatusInputSchema = lazySchema(() => z.object({}).strict());
