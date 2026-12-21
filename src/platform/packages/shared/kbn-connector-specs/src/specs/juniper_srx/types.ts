/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';

import {
  DEFAULT_CONFIRM_TIMEOUT_MINUTES,
  IpOrPrefixSchema,
  JunosNameSchema,
  MAX_COMMENT_LENGTH,
  MAX_CONFIRM_TIMEOUT_MINUTES,
  DEFAULT_ITEMS,
  MAX_ITEMS,
  MAX_NAME_LENGTH,
  MAX_ROLLBACK_INDEX,
  MAX_RPC_PARAMETERS,
  MAX_RPC_PARAMETER_NAME_LENGTH,
  MAX_RPC_PARAMETER_VALUE_LENGTH,
  RPC_PARAMETER_NAME_PATTERN,
  coversEveryAddress,
} from './shared_types';

export {
  DEFAULT_CONFIRM_TIMEOUT_MINUTES,
  IpOrPrefixSchema,
  JunosNameSchema,
  MAX_COMMENT_LENGTH,
  MAX_CONFIRM_TIMEOUT_MINUTES,
  MAX_ITEMS,
  MAX_NAME_LENGTH,
  MAX_ROLLBACK_INDEX,
  MAX_RPC_PARAMETERS,
  MIN_IPV4_CLEAR_PREFIX,
  MIN_IPV6_CLEAR_PREFIX,
  canonicalPrefix,
  coversEveryAddress,
  isIpv6,
  prefixLengthOf,
} from './shared_types';

export const DIRECTIONS = ['source', 'destination', 'both'] as const;
export const DATABASES = ['candidate', 'committed'] as const;

const limitField = (what: string) =>
  z
    .number()
    .int()
    .min(1)
    .max(MAX_ITEMS)
    .default(DEFAULT_ITEMS)
    .describe(
      `Largest number of ${what} to return, 1 to ${MAX_ITEMS}. The default is ${DEFAULT_ITEMS}, because a larger answer does not fit an agent tool result and would be cut outside the connector, where truncated could not report it. This cap is the connector's own: Juniper documents no paging and no response size limit for this read. When the device returns more, the answer is cut and truncated is true.`
    );

const DESTINATION_SET_MESSAGE =
  'addressSetName names the source-side address set, and direction destination has no source side. Remove addressSetName, or set the destination address set in the connector settings.';

/** True unless the call names a source-side set for a destination-only direction. */
const hasConsistentDirection = (input: {
  direction: (typeof DIRECTIONS)[number];
  addressSetName?: string;
}): boolean => !(input.direction === 'destination' && input.addressSetName !== undefined);

const addressBookFields = () => ({
  addressSetName: JunosNameSchema.optional().describe(
    'Use this address set instead of the one in the connector settings.'
  ),
  addressBookName: JunosNameSchema.optional().describe(
    'Use this address book instead of the one in the connector settings.'
  ),
});

const policyTargetFields = () => ({
  policyName: JunosNameSchema.optional().describe(
    'Use this deny security policy instead of the one in the connector settings.'
  ),
  fromZone: JunosNameSchema.optional().describe(
    'Use this source zone instead of the one in the connector settings.'
  ),
  toZone: JunosNameSchema.optional().describe(
    'Use this destination zone instead of the one in the connector settings.'
  ),
});

// =============================================================================
// Address blocking
// =============================================================================

export const BlockIpInputSchema = lazySchema(() =>
  z
    .object({
      ipAddress: IpOrPrefixSchema.describe(
        'The IP address or prefix to block, for example 192.0.2.250/32 or 2001:db8::1.'
      ),
      direction: z
        .enum(DIRECTIONS)
        .default('source')
        .describe(
          'Which side of the deny policy the address is added to. source uses the containment address set from the connector settings. destination and both also need the destination address set from the connector settings and are refused before any request when it is not set. The connector never changes which side the policy matches on.'
        ),
      ...addressBookFields(),
    })
    .strict()
    .refine(hasConsistentDirection, { message: DESTINATION_SET_MESSAGE })
);
export type BlockIpInput = z.infer<typeof BlockIpInputSchema>;

export const UnblockIpInputSchema = lazySchema(() =>
  z
    .object({
      ipAddress: IpOrPrefixSchema.describe('The IP address or prefix to unblock.'),
      direction: z
        .enum(DIRECTIONS)
        .default('source')
        .describe(
          'Which side of the deny policy the address is removed from, so a block made in the destination direction can be undone. destination and both need the destination address set in the connector settings.'
        ),
      ...addressBookFields(),
    })
    .strict()
    .refine(hasConsistentDirection, { message: DESTINATION_SET_MESSAGE })
);
export type UnblockIpInput = z.infer<typeof UnblockIpInputSchema>;

// =============================================================================
// Application blocking
// =============================================================================

export const BlockApplicationInputSchema = lazySchema(() =>
  z
    .object({
      applicationName: JunosNameSchema.describe(
        "The application to block, for example one of the device's own junos- entries such as junos-http, or a custom application."
      ),
      ...policyTargetFields(),
    })
    .strict()
);
export type BlockApplicationInput = z.infer<typeof BlockApplicationInputSchema>;

export const UnblockApplicationInputSchema = lazySchema(() =>
  z
    .object({
      applicationName: JunosNameSchema.describe('The application to stop denying.'),
      ...policyTargetFields(),
    })
    .strict()
);
export type UnblockApplicationInput = z.infer<typeof UnblockApplicationInputSchema>;

// =============================================================================
// Policy state
// =============================================================================

/** Policy, source zone and destination zone are all required: a policy is never guessed. */
const policyIdentityFields = () => ({
  policyName: JunosNameSchema.describe('The security policy to act on.'),
  fromZone: JunosNameSchema.describe('The source zone of that policy.'),
  toZone: JunosNameSchema.describe('The destination zone of that policy.'),
});

export const DisableSecurityPolicyInputSchema = lazySchema(() =>
  z.object(policyIdentityFields()).strict()
);
export type DisableSecurityPolicyInput = z.infer<typeof DisableSecurityPolicyInputSchema>;

export const EnableSecurityPolicyInputSchema = lazySchema(() =>
  z.object(policyIdentityFields()).strict()
);
export type EnableSecurityPolicyInput = z.infer<typeof EnableSecurityPolicyInputSchema>;

// =============================================================================
// Commit and rollback
// =============================================================================

export const CommitConfigInputSchema = lazySchema(() =>
  z
    .object({
      comment: z
        .string()
        .max(MAX_COMMENT_LENGTH)
        .optional()
        .describe(
          `A note recorded with the commit in the device's commit history. The ${MAX_COMMENT_LENGTH}-character limit is this connector's own schema bound, not a device limit: Juniper documents no limit for this note.`
        ),
      check: z
        .boolean()
        .default(false)
        .describe('Validate the candidate configuration without committing it.'),
      confirmed: z
        .boolean()
        .default(false)
        .describe(
          'Commit, but let the device roll the commit back automatically unless it is confirmed before the deadline. Confirm by calling this action again with neither confirmed nor a timeout.'
        ),
      confirmTimeoutMinutes: z
        .number()
        .int()
        .min(1)
        .max(MAX_CONFIRM_TIMEOUT_MINUTES)
        .default(DEFAULT_CONFIRM_TIMEOUT_MINUTES)
        .describe(
          `Minutes before a confirmed commit rolls itself back. Only sent together with confirmed. The device's own default is ${DEFAULT_CONFIRM_TIMEOUT_MINUTES} minutes.`
        ),
      allowForeignChanges: z
        .boolean()
        .default(false)
        .describe(
          'Commit even when the candidate removes or suspends configuration outside the address book and the security policies this connector edits. The commit is refused by default, because the candidate is shared and such a removal was staged by somebody else. Read preCommitDiff, or run this action with check true, before setting this.'
        ),
    })
    .strict()
);
export type CommitConfigInput = z.infer<typeof CommitConfigInputSchema>;

export const RollbackConfigInputSchema = lazySchema(() =>
  z
    .object({
      rollbackIndex: z
        .number()
        .int()
        .min(0)
        .max(MAX_ROLLBACK_INDEX)
        .default(0)
        .describe(
          `0 discards every uncommitted edit on the device and does not commit. 1 to ${MAX_ROLLBACK_INDEX} selects an earlier committed configuration, loads it and then commits it. The device stores at most ${MAX_ROLLBACK_INDEX} earlier configurations, and fewer on some models.`
        ),
    })
    .strict()
);
export type RollbackConfigInput = z.infer<typeof RollbackConfigInputSchema>;

// =============================================================================
// Reads
// =============================================================================

/**
 * The device's policy filter takes a zone PAIR: a lone from-zone-name or to-zone-name is refused
 * with a syntax error (proven on a vSRX on Junos 23.2R2.21), so the pair is checked here and the
 * caller never sees a device syntax error for it.
 */
const hasCompleteZonePair = (input: { fromZone?: string; toZone?: string }) =>
  (input.fromZone === undefined) === (input.toZone === undefined);
const ZONE_PAIR_MESSAGE =
  'Give fromZone and toZone together, or neither: the device refuses a policy filter that names only one zone.';

export const ListSecurityPoliciesInputSchema = lazySchema(() =>
  z
    .object({
      database: z
        .enum(DATABASES)
        .default('candidate')
        .describe(
          'Read the candidate configuration, which includes staged edits, or the committed configuration, which is what the device enforces now.'
        ),
      fromZone: JunosNameSchema.optional().describe(
        'Only policies whose source zone is this one. Must be given together with toZone.'
      ),
      toZone: JunosNameSchema.optional().describe(
        'Only policies whose destination zone is this one. Must be given together with fromZone.'
      ),
      policyName: JunosNameSchema.optional().describe('Only the policy with this name.'),
      limit: limitField('policies'),
    })
    .strict()
    .refine(hasCompleteZonePair, { message: ZONE_PAIR_MESSAGE })
);
export type ListSecurityPoliciesInput = z.infer<typeof ListSecurityPoliciesInputSchema>;

/** The device lists every session on the box without a filter, so at least one is required. */
const hasSessionFilter = (input: { sourceIp?: string; destinationIp?: string }) =>
  input.sourceIp !== undefined || input.destinationIp !== undefined;
const SESSION_FILTER_MESSAGE =
  'Give sourceIp, destinationIp or both: the device lists every session on the box without a filter.';

export const ListActiveSessionsInputSchema = lazySchema(() =>
  z
    .object({
      sourceIp: IpOrPrefixSchema.optional().describe(
        'Only sessions whose source matches this address or prefix.'
      ),
      destinationIp: IpOrPrefixSchema.optional().describe(
        'Only sessions whose destination matches this address or prefix.'
      ),
      limit: limitField('sessions'),
    })
    .strict()
    .refine(hasSessionFilter, { message: SESSION_FILTER_MESSAGE })
);
export type ListActiveSessionsInput = z.infer<typeof ListActiveSessionsInputSchema>;

export const ListApplicationsInputSchema = lazySchema(() =>
  z
    .object({
      includePredefined: z
        .boolean()
        .default(true)
        .describe(
          'Include the applications that come with Junos OS. They live in a hidden group and are only returned when inherited defaults are requested.'
        ),
      nameContains: z
        .string()
        .trim()
        .max(MAX_NAME_LENGTH)
        .optional()
        .describe(
          'Only applications whose name contains this text. The text is trimmed, and an empty value means no filter. The device has no such filter for a configuration read, so the connector applies it to the answer.'
        ),
      limit: limitField('applications'),
    })
    .strict()
);
export type ListApplicationsInput = z.infer<typeof ListApplicationsInputSchema>;

export const GetSystemInformationInputSchema = lazySchema(() => z.object({}).strict());
export type GetSystemInformationInput = z.infer<typeof GetSystemInformationInputSchema>;

// =============================================================================
// Sessions
// =============================================================================

export const ClearSessionInputSchema = lazySchema(() =>
  z
    .object({
      ipAddress: IpOrPrefixSchema.describe('The address or prefix whose sessions are cleared.'),
      direction: z
        .enum(DIRECTIONS)
        .default('source')
        .describe(
          'Which side of a session the address is matched on. source is one request. both clears the source side and then the destination side as two separate requests: it is not atomic, a session can establish between them, and a partial failure is reported as an error naming both outcomes.'
        ),
    })
    .strict()
    .refine((input) => !coversEveryAddress(input.ipAddress), {
      message:
        'A prefix length of 0 covers every address and would clear every session on the device.',
    })
);
export type ClearSessionInput = z.infer<typeof ClearSessionInputSchema>;

// =============================================================================
// Read-only device request
// =============================================================================

/**
 * The device requests the connector will run. This is an explicit list, never a name pattern: the
 * device has no read-only mode of its own and its REST service runs any request it is given, so
 * this list is the only control.
 */
export const ALLOWED_RPCS = [
  'get-software-information',
  'get-system-information',
  'get-chassis-inventory',
  'get-interface-information',
  // `show security zones`. The device refuses get-security-zone-information as a syntax error:
  // proven on a vSRX on Junos 23.2R2.21, where this name is the one it answers.
  'get-zones-information',
  'get-commit-information',
  'get-configuration',
] as const;

/** The configuration subtrees a configuration read may ask for. A whole-configuration read, the system subtree and the key and encryption subtrees are not on the list, because they can expose secrets. */
export const ALLOWED_HIERARCHIES = [
  'security-policies',
  'security-address-book',
  'applications',
  'security-zones',
] as const;

export type AllowedHierarchy = (typeof ALLOWED_HIERARCHIES)[number];

const RpcParameterSchema = lazySchema(() =>
  z
    .object({
      name: z
        .string()
        .max(MAX_RPC_PARAMETER_NAME_LENGTH)
        .regex(RPC_PARAMETER_NAME_PATTERN, {
          message:
            'A parameter name is a lower-case word of letters, digits and dashes, for example source-prefix.',
        })
        .describe('Parameter name, for example source-prefix.'),
      value: z
        .string()
        .max(MAX_RPC_PARAMETER_VALUE_LENGTH)
        .describe('Parameter value as plain text. The connector escapes it before it is sent.'),
    })
    .strict()
);

interface ExecuteRpcShape {
  rpc: string;
  hierarchy?: string;
  compare?: string;
  rollbackIndex?: number;
  parameters?: unknown[];
}

/**
 * The configuration read takes the subtree, the database and the comparison, and its filter is the
 * subtree rather than a parameter list; the other requests take none of those. A comparison index
 * is only meaningful with a comparison.
 */
const configurationReadIsConsistent = (input: ExecuteRpcShape) => {
  const isConfigurationRead = input.rpc === 'get-configuration';
  if (isConfigurationRead !== (input.hierarchy !== undefined)) return false;
  if (!isConfigurationRead && (input.compare !== undefined || input.rollbackIndex !== undefined)) {
    return false;
  }
  if (isConfigurationRead && input.parameters !== undefined) return false;
  return input.rollbackIndex === undefined || input.compare !== undefined;
};
const EXECUTE_RPC_MESSAGE =
  'get-configuration needs hierarchy and takes no parameters; every other request takes no hierarchy, compare or rollbackIndex, and rollbackIndex is only valid together with compare.';

export const ExecuteRpcInputSchema = lazySchema(() =>
  z
    .object({
      rpc: z
        .enum(ALLOWED_RPCS)
        .describe('The device request to run. Only these names are accepted.'),
      parameters: z
        .array(RpcParameterSchema)
        .max(MAX_RPC_PARAMETERS)
        .optional()
        .describe(
          `Plain name-and-value parameters for the request, at most ${MAX_RPC_PARAMETERS}. No nesting and no attributes; raw request text is never accepted.`
        ),
      hierarchy: z
        .enum(ALLOWED_HIERARCHIES)
        .optional()
        .describe(
          'Which part of the configuration to read. Required for get-configuration and not accepted for any other request; no other part is allowed, and a whole-configuration read is refused.'
        ),
      database: z
        .enum(DATABASES)
        .default('candidate')
        .describe('For get-configuration: the staged configuration or the one in force.'),
      compare: z
        .enum(['rollback'])
        .optional()
        .describe(
          'For get-configuration: return the difference against an earlier committed configuration instead of the configuration itself.'
        ),
      rollbackIndex: z
        .number()
        .int()
        .min(0)
        .max(MAX_ROLLBACK_INDEX)
        .optional()
        .describe(
          'Which earlier committed configuration the comparison is made against. Only valid together with compare.'
        ),
    })
    .strict()
    .refine(configurationReadIsConsistent, { message: EXECUTE_RPC_MESSAGE })
);
export type ExecuteRpcInput = z.infer<typeof ExecuteRpcInputSchema>;
