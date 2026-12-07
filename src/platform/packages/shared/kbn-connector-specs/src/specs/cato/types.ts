/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';

export const MAX_USER_LIMIT = 100;
export const MAX_STORY_LIMIT = 50;
export const MAX_SITE_LIMIT = 1000;
export const MAX_OFFSET = 1000000;
export const MAX_REVOKE_USERS = 100;

const CONTAINER_TYPES = ['FQDN', 'IP_RANGE'] as const;

const ipv4 = z.ipv4();
const ipToNumber = (ip: string): number =>
  ip.split('.').reduce((total, octet) => total * 256 + Number(octet), 0);

/** Parses one IPv4 address or an inclusive from-to range; returns an error text when invalid. */
export const parseIpRange = (value: string): { from: string; to: string } | { error: string } => {
  if (value.includes('/')) {
    return { error: 'CIDR notation is not accepted; give one IPv4 address or a from-to range' };
  }
  const parts = value.split('-').map((part) => part.trim());
  if (parts.length > 2 || !parts.every((part) => ipv4.safeParse(part).success)) {
    return { error: 'give one IPv4 address (1.2.3.4) or a from-to range (1.2.3.4-1.2.3.20)' };
  }
  const [from, to = from] = parts;
  if (ipToNumber(from) > ipToNumber(to)) {
    return { error: 'the first address of the range must not be greater than the last one' };
  }
  return { from, to };
};

const fqdn = z.hostname();

/** Checks a destination value against its container type (FQDN host name or IPv4 range). */
const checkValue = (
  input: { containerType: (typeof CONTAINER_TYPES)[number]; value?: string },
  ctx: z.RefinementCtx
): void => {
  if (input.value === undefined) {
    return;
  }
  if (input.containerType === 'FQDN') {
    if (!fqdn.safeParse(input.value).success) {
      ctx.addIssue({
        code: 'custom',
        path: ['value'],
        message: 'give an exact host name such as bad.example.com (no scheme, path or wildcard)',
      });
    }
    return;
  }
  const parsed = parseIpRange(input.value);
  if ('error' in parsed) {
    ctx.addIssue({ code: 'custom', path: ['value'], message: parsed.error });
  }
};

const containerBy = () =>
  z
    .enum(['ID', 'NAME'])
    .default('ID')
    .describe('Whether container is the container ID or its name (default ID).');
const containerRef = () =>
  z.string().trim().min(1).max(255).describe('The container ID or name (see containerBy).');
const containerType = () =>
  z
    .enum(CONTAINER_TYPES)
    .describe('FQDN for a domain container, IP_RANGE for an IP address range container.');
const destinationValue = () =>
  z
    .string()
    .trim()
    .min(1)
    .max(253)
    .describe(
      'For FQDN: an exact host name such as bad.example.com. For IP_RANGE: one IPv4 address (1.2.3.4) or an inclusive range from-to (1.2.3.4-1.2.3.20); no CIDR.'
    );

export const ContainerValueInputSchema = lazySchema(() =>
  z
    .object({
      containerBy: containerBy(),
      container: containerRef(),
      containerType: containerType(),
      value: destinationValue(),
    })
    .strict()
    .superRefine(checkValue)
);
export type ContainerValueInput = z.infer<typeof ContainerValueInputSchema>;

export const ListContainersInputSchema = lazySchema(() =>
  z
    .object({
      containerBy: containerBy(),
      container: z
        .string()
        .trim()
        .min(1)
        .max(255)
        .optional()
        .describe('Optional container ID or name; omit to list all containers.'),
      containerType: z
        .enum(CONTAINER_TYPES)
        .optional()
        .describe('Optional: only containers of this type (FQDN or IP_RANGE).'),
    })
    .strict()
);
export type ListContainersInput = z.infer<typeof ListContainersInputSchema>;

export const ListDestinationsInputSchema = lazySchema(() =>
  z
    .object({
      containerBy: containerBy(),
      container: containerRef(),
      containerType: containerType(),
      value: destinationValue()
        .optional()
        .describe(
          'Optional: check only this domain or IPv4 address/range instead of listing every member.'
        ),
    })
    .strict()
    .superRefine(checkValue)
);
export type ListDestinationsInput = z.infer<typeof ListDestinationsInputSchema>;

export const CreateContainerInputSchema = lazySchema(() =>
  z
    .object({
      name: z.string().trim().min(1).max(255).describe('Name of the new container.'),
      containerType: containerType(),
      description: z
        .string()
        .max(1000)
        .default('')
        .describe('Optional description of the container.'),
    })
    .strict()
);
export type CreateContainerInput = z.infer<typeof CreateContainerInputSchema>;

export const LookupUserInputSchema = lazySchema(() =>
  z
    .object({
      email: z.email().max(254).optional().describe('Exact email address of the user.'),
      searchTerm: z
        .string()
        .trim()
        .min(1)
        .max(256)
        .optional()
        .describe('Free text matched against name, user principal name and email.'),
      from: z
        .number()
        .int()
        .min(0)
        .max(MAX_OFFSET)
        .default(0)
        .describe('Offset of the first user (default 0).'),
      limit: z
        .number()
        .int()
        .min(1)
        .max(MAX_USER_LIMIT)
        .default(50)
        .describe(`Page size, 1 to ${MAX_USER_LIMIT} (default 50).`),
    })
    .strict()
);
export type LookupUserInput = z.infer<typeof LookupUserInputSchema>;

const catoUserId = () =>
  z
    .string()
    .trim()
    .max(15)
    .regex(/^[0-9]{1,15}$/, 'a Cato user id is numeric')
    .describe('Cato user id (numeric, from lookupUser items[].id).');

export const RevokeUserSessionInputSchema = lazySchema(() =>
  z
    .object({
      userIds: z
        .array(catoUserId())
        .min(1)
        .max(MAX_REVOKE_USERS)
        .describe(`Cato user ids (numeric, from lookupUser), 1 to ${MAX_REVOKE_USERS}.`),
    })
    .strict()
);
export type RevokeUserSessionInput = z.infer<typeof RevokeUserSessionInputSchema>;

const ruleId = (what: string) => z.string().trim().min(1).max(64).describe(`ID of the ${what}.`);

export const QuarantineUserInputSchema = lazySchema(() =>
  z
    .object({
      userId: catoUserId(),
      ruleId: ruleId('Client Connectivity block rule used for quarantine'),
    })
    .strict()
);
export type QuarantineUserInput = z.infer<typeof QuarantineUserInputSchema>;

export const IsolateHostInputSchema = lazySchema(() =>
  z
    .object({
      ip: z.ipv4().max(15).describe('IPv4 address of the host, for example 10.0.0.12.'),
      internetRuleId: ruleId('Internet Firewall block rule used for isolation'),
      wanRuleId: ruleId('WAN Firewall block rule used for isolation'),
    })
    .strict()
);
export type IsolateHostInput = z.infer<typeof IsolateHostInputSchema>;

const POLICIES = ['internetFirewall', 'wanFirewall', 'clientConnectivity'] as const;

export const PublishPolicyInputSchema = lazySchema(() =>
  z
    .object({
      policy: z.enum(POLICIES).describe('The one policy whose pending revision is published.'),
      name: z.string().trim().max(255).optional().describe('Optional revision name.'),
      description: z.string().max(1000).optional().describe('Optional revision description.'),
    })
    .strict()
);
export type PublishPolicyInput = z.infer<typeof PublishPolicyInputSchema>;

export const ListFirewallRulesInputSchema = lazySchema(() =>
  z
    .object({
      policy: z
        .enum(POLICIES)
        .describe('The policy to read: internetFirewall, wanFirewall or clientConnectivity.'),
      ruleId: z
        .string()
        .trim()
        .min(1)
        .max(64)
        .optional()
        .describe('Optional: return only this rule (fails when it is not in the policy).'),
      revisionType: z
        .enum(['PRIVATE', 'PUBLIC'])
        .default('PRIVATE')
        .describe('PRIVATE (default, the working copy) or PUBLIC (the published policy).'),
    })
    .strict()
);
export type ListFirewallRulesInput = z.infer<typeof ListFirewallRulesInputSchema>;

const offset = (what: string) =>
  z
    .number()
    .int()
    .min(0)
    .max(MAX_OFFSET)
    .default(0)
    .describe(`Offset of the first ${what} (default 0).`);

export const ListStoriesInputSchema = lazySchema(() =>
  z
    .object({
      timeFrame: z
        .string()
        .trim()
        .min(1)
        .max(64)
        .describe(
          'Cato time frame, last.<ISO-8601 duration>: for example last.P1D (one day) or last.PT6H (six hours).'
        ),
      timeFrameModifier: z
        .enum(['StoryCreate', 'StoryUpdate', 'AnalystUpdate'])
        .optional()
        .describe('Which story timestamp the time frame applies to.'),
      status: z
        .array(
          z.enum(['Closed', 'Monitoring', 'Open', 'PendingAnalysis', 'PendingMoreInfo', 'Reopened'])
        )
        .min(1)
        .max(6)
        .optional()
        .describe('Optional status filter.'),
      severity: z
        .array(z.enum(['High', 'Medium', 'Low']))
        .min(1)
        .max(3)
        .optional()
        .describe('Optional severity filter.'),
      from: offset('story'),
      limit: z
        .number()
        .int()
        .min(1)
        .max(MAX_STORY_LIMIT)
        .default(25)
        .describe(
          `Page size, 1 to ${MAX_STORY_LIMIT} (default 25). Read the next page with from; paging.total gives the total.`
        ),
    })
    .strict()
);
export type ListStoriesInput = z.infer<typeof ListStoriesInputSchema>;

const storyId = () =>
  z.string().trim().min(1).max(128).describe('Story id (from listStories items[].id).');

export const GetStoryInputSchema = lazySchema(() => z.object({ storyId: storyId() }).strict());
export type GetStoryInput = z.infer<typeof GetStoryInputSchema>;

export const AddStoryCommentInputSchema = lazySchema(() =>
  z
    .object({
      storyId: storyId(),
      text: z.string().trim().min(1).max(10000).describe('Comment text.'),
      author: z
        .string()
        .trim()
        .max(128)
        .optional()
        .describe(
          'Optional author name sent with the comment. Cato can return author null for comments added with an API key.'
        ),
    })
    .strict()
);
export type AddStoryCommentInput = z.infer<typeof AddStoryCommentInputSchema>;

export const ListEventsInputSchema = lazySchema(() =>
  z
    .object({
      marker: z
        .string()
        .trim()
        .min(1)
        .max(4096)
        .optional()
        .describe('Marker returned by the previous call; omit on the first call.'),
      eventType: z
        .string()
        .trim()
        .min(1)
        .max(128)
        .optional()
        .describe('Optional event type, for example Security.'),
      eventSubType: z
        .string()
        .trim()
        .min(1)
        .max(128)
        .optional()
        .describe('Optional event sub type, for example Internet Firewall.'),
    })
    .strict()
);
export type ListEventsInput = z.infer<typeof ListEventsInputSchema>;

export const ListSitesInputSchema = lazySchema(() =>
  z
    .object({
      search: z
        .string()
        .trim()
        .min(1)
        .max(256)
        .optional()
        .describe('Optional text matched against the site name.'),
      from: offset('site'),
      limit: z
        .number()
        .int()
        .min(1)
        .max(MAX_SITE_LIMIT)
        .default(50)
        .describe(`Page size, 1 to ${MAX_SITE_LIMIT} (default 50).`),
    })
    .strict()
);
export type ListSitesInput = z.infer<typeof ListSitesInputSchema>;
