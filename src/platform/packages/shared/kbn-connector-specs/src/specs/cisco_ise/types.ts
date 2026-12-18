/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';

// =============================================================================
// Shared primitives and bounds
// =============================================================================

/** Items per page the configuration API accepts; 101 is refused with HTTP 400. */
export const MAX_PAGE_SIZE = 100;
/** The page size the configuration API uses when the parameter is left out. */
export const DEFAULT_PAGE_SIZE = 20;
/** Page numbers start at 1; the cap keeps a mistyped page out of the request. */
export const MAX_PAGE = 10000;
/** Cap on the sessions the monitoring API's active list returns, which has no paging. */
export const MAX_ACTIVE_SESSIONS = 1000;
export const DEFAULT_ACTIVE_SESSIONS = 100;

const MAX_IPV4_LENGTH = 15;
// Longest textual IPv6 form is an IPv4-mapped address, e.g. "ffff:ffff:ffff:ffff:ffff:ffff:255.255.255.255".
const MAX_IPV6_LENGTH = 45;
const MAC_LENGTH = 17;
const UUID_LENGTH = 36;
const MAX_POLICY_NAME_LENGTH = 100;
const MAX_HOSTNAME_LENGTH = 255;
const MAX_FILTER_FIELD_LENGTH = 64;
const MAX_FILTER_VALUE_LENGTH = 255;
const MAX_DESCRIPTION_LENGTH = 256;
const MAX_CUSTOM_ATTRIBUTES = 50;
const MAX_CUSTOM_ATTRIBUTE_NAME_LENGTH = 128;
const MAX_CUSTOM_ATTRIBUTE_VALUE_LENGTH = 1024;

const MAC_PATTERN = /^([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$/;
// ISE node names go into the request path, so only host name characters are accepted.
const HOSTNAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export const PsnHostnameSchema = lazySchema(() =>
  z.string().max(MAX_HOSTNAME_LENGTH).regex(HOSTNAME_PATTERN, {
    message: 'Must be an ISE node host name, for example ise-psn-1.',
  })
);

const MacAddressSchema = lazySchema(() =>
  z.string().max(MAC_LENGTH).regex(MAC_PATTERN, {
    message: 'Must be a MAC address with colons, for example 00:00:5E:00:53:11',
  })
);

export const IpAddressSchema = lazySchema(() =>
  z.union([z.ipv4().max(MAX_IPV4_LENGTH), z.ipv6().max(MAX_IPV6_LENGTH)])
);

/**
 * Comparisons the configuration API accepts in a filter. Probed one by one against a live
 * node: `STARTW`, which Cisco's own documentation uses in its example, and `IN` are refused
 * with HTTP 400, so neither is offered.
 */
export const FILTER_OPERATORS = [
  'EQ',
  'NEQ',
  'CONTAINS',
  'STARTSW',
  'ENDSW',
  'NSTARTSW',
  'NENDSW',
  'NCONTAINS',
  'GT',
  'LT',
] as const;

/** `size` and `page`, shared by every list action on the configuration API. */
const pageFields = () => ({
  size: z
    .number()
    .int()
    .min(1)
    .max(MAX_PAGE_SIZE)
    .default(DEFAULT_PAGE_SIZE)
    .describe(`Items to return per page, 1 to ${MAX_PAGE_SIZE}. Defaults to ${DEFAULT_PAGE_SIZE}.`),
  page: z
    .number()
    .int()
    .min(1)
    .max(MAX_PAGE)
    .default(1)
    .describe('Page to return, starting at 1. Take the next page from SearchResult.nextPage.'),
});

/** The three parts of one filter expression, sent as `field.OPERATOR.value`. */
const filterFields = () => ({
  filterField: z
    .string()
    .trim()
    .min(1)
    .max(MAX_FILTER_FIELD_LENGTH)
    .optional()
    .describe(
      'Attribute to filter on, for example "name" or "mac". Give all three filter inputs or none.'
    ),
  filterOperator: z
    .enum(FILTER_OPERATORS)
    .optional()
    .describe(
      'Comparison to apply. STARTSW is "starts with", NSTARTSW "does not start with", NCONTAINS "does not contain".'
    ),
  filterValue: z
    .string()
    .trim()
    .min(1)
    .max(MAX_FILTER_VALUE_LENGTH)
    .optional()
    .describe('Value to compare with, for example "Android" or "00:00:5E:00:53:11".'),
});

/** All three filter inputs must be given together: ISE takes one `field.OPERATOR.value` value. */
const filterIsComplete = (input: {
  filterField?: string;
  filterOperator?: string;
  filterValue?: string;
}) => {
  const given = [input.filterField, input.filterOperator, input.filterValue].filter(
    (value) => value !== undefined
  ).length;
  return given === 0 || given === 3;
};
const FILTER_MESSAGE =
  'Give filterField, filterOperator and filterValue together, or none of them.';

const ListInputSchema = lazySchema(() =>
  z
    .object({ ...pageFields(), ...filterFields() })
    .strict()
    .refine(filterIsComplete, { message: FILTER_MESSAGE })
);

const PagedInputSchema = lazySchema(() => z.object(pageFields()).strict());

// =============================================================================
// Adaptive Network Control
// =============================================================================

const ancTargetFields = () => ({
  macAddress: MacAddressSchema.optional().describe(
    'MAC address of the endpoint, for example 00:00:5E:00:53:11. Give this or ipAddress.'
  ),
  ipAddress: IpAddressSchema.optional().describe(
    'IP address of the endpoint. ISE finds the MAC address behind it itself. Give this or macAddress.'
  ),
});

/** ISE acts on one endpoint per call, named by its MAC address or by its IP address. */
const oneTarget = (input: { macAddress?: string; ipAddress?: string }) =>
  (input.macAddress === undefined) !== (input.ipAddress === undefined);
const ONE_TARGET_MESSAGE = 'Give either macAddress or ipAddress, not both and not neither.';

export const ApplyAncPolicyInputSchema = lazySchema(() =>
  z
    .object({
      ...ancTargetFields(),
      policyName: z
        .string()
        .trim()
        .min(1)
        .max(MAX_POLICY_NAME_LENGTH)
        .describe(
          'Name of the ANC policy to apply, as listAncPolicies reports it. The policy must already exist on the node.'
        ),
    })
    .strict()
    .refine(oneTarget, { message: ONE_TARGET_MESSAGE })
);
export type ApplyAncPolicyInput = z.infer<typeof ApplyAncPolicyInputSchema>;

export const ClearAncPolicyInputSchema = lazySchema(() =>
  z
    .object({
      ...ancTargetFields(),
      policyName: z
        .string()
        .trim()
        .min(1)
        .max(MAX_POLICY_NAME_LENGTH)
        .describe(
          'Name of an ANC policy. ISE requires it but does not check it against the endpoint: the endpoint is released from whatever policy it carries.'
        ),
    })
    .strict()
    .refine(oneTarget, { message: ONE_TARGET_MESSAGE })
);
export type ClearAncPolicyInput = z.infer<typeof ClearAncPolicyInputSchema>;

export const ListAncEndpointsInputSchema = PagedInputSchema;
export type ListAncEndpointsInput = z.infer<typeof ListAncEndpointsInputSchema>;

export const ListAncPoliciesInputSchema = PagedInputSchema;
export type ListAncPoliciesInput = z.infer<typeof ListAncPoliciesInputSchema>;

export const GetAncEndpointInputSchema = lazySchema(() =>
  z
    .object({
      id: z
        .uuid()
        .max(UUID_LENGTH)
        .describe('Identifier of the quarantined endpoint record, from listAncEndpoints.'),
    })
    .strict()
);
export type GetAncEndpointInput = z.infer<typeof GetAncEndpointInputSchema>;

export const GetAncPolicyInputSchema = lazySchema(() =>
  z
    .object({
      name: z
        .string()
        .trim()
        .min(1)
        .max(MAX_POLICY_NAME_LENGTH)
        .describe('ANC policy name, which is also its identifier on this product.'),
    })
    .strict()
);
export type GetAncPolicyInput = z.infer<typeof GetAncPolicyInputSchema>;

// =============================================================================
// Endpoints, groups, network devices and nodes
// =============================================================================

export const GetEndpointInputSchema = lazySchema(() =>
  z
    .object({
      id: z
        .uuid()
        .max(UUID_LENGTH)
        .optional()
        .describe('Identifier of the endpoint record. Give this or macAddress.'),
      macAddress: MacAddressSchema.optional().describe(
        'MAC address of the endpoint, for example 00:00:5E:00:53:11. Give this or id.'
      ),
    })
    .strict()
    .refine((input) => (input.id === undefined) !== (input.macAddress === undefined), {
      message: 'Give either id or macAddress, not both and not neither.',
    })
);
export type GetEndpointInput = z.infer<typeof GetEndpointInputSchema>;

export const ListEndpointsInputSchema = ListInputSchema;
export type ListEndpointsInput = z.infer<typeof ListEndpointsInputSchema>;

export const ListEndpointGroupsInputSchema = ListInputSchema;
export type ListEndpointGroupsInput = z.infer<typeof ListEndpointGroupsInputSchema>;

export const ListNetworkDevicesInputSchema = ListInputSchema;
export type ListNetworkDevicesInput = z.infer<typeof ListNetworkDevicesInputSchema>;

export const ListIseNodesInputSchema = lazySchema(() => z.object({}).strict());
export type ListIseNodesInput = z.infer<typeof ListIseNodesInputSchema>;

export const UpdateEndpointInputSchema = lazySchema(() =>
  z
    .object({
      id: z.uuid().max(UUID_LENGTH).describe('Identifier of the endpoint record to change.'),
      description: z
        .string()
        .max(MAX_DESCRIPTION_LENGTH)
        .optional()
        .describe('New description for the endpoint, for example "contained by case 1234".'),
      customAttributes: z
        .record(
          z.string().max(MAX_CUSTOM_ATTRIBUTE_NAME_LENGTH),
          z.string().max(MAX_CUSTOM_ATTRIBUTE_VALUE_LENGTH)
        )
        .refine((value) => Object.keys(value).length <= MAX_CUSTOM_ATTRIBUTES, {
          message: `At most ${MAX_CUSTOM_ATTRIBUTES} custom attributes.`,
        })
        .optional()
        .describe(
          'Custom attribute names and values to set, for example {"investigated":"true"}. Define each attribute on the node first: ISE accepts an attribute it does not know without an error and does not store it.'
        ),
    })
    .strict()
    .refine((input) => input.description !== undefined || input.customAttributes !== undefined, {
      message: 'Give description, customAttributes, or both.',
    })
);
export type UpdateEndpointInput = z.infer<typeof UpdateEndpointInputSchema>;

export const UpdateEndpointGroupInputSchema = lazySchema(() =>
  z
    .object({
      id: z.uuid().max(UUID_LENGTH).describe('Identifier of the endpoint record to move.'),
      groupId: z
        .uuid()
        .max(UUID_LENGTH)
        .describe('Identifier of the target endpoint group, from listEndpointGroups.'),
      staticGroupAssignment: z
        .boolean()
        .optional()
        .describe(
          'Set to true to keep the endpoint in the group even when profiling would move it elsewhere. Leave it out to move the endpoint without pinning it.'
        ),
    })
    .strict()
);
export type UpdateEndpointGroupInput = z.infer<typeof UpdateEndpointGroupInputSchema>;

// =============================================================================
// Sessions and change of authorization
// =============================================================================

export const GetSessionInputSchema = lazySchema(() =>
  z
    .object({
      ip: IpAddressSchema.optional().describe(
        'IP address of the endpoint. Give this or macAddress.'
      ),
      macAddress: MacAddressSchema.optional().describe(
        'MAC address of the endpoint, for example 00:00:5E:00:53:11. Give this or ip.'
      ),
    })
    .strict()
    .refine((input) => (input.ip === undefined) !== (input.macAddress === undefined), {
      message: 'Give either ip or macAddress, not both and not neither.',
    })
);
export type GetSessionInput = z.infer<typeof GetSessionInputSchema>;

export const ListActiveSessionsInputSchema = lazySchema(() =>
  z
    .object({
      maxItems: z
        .number()
        .int()
        .min(1)
        .max(MAX_ACTIVE_SESSIONS)
        .default(DEFAULT_ACTIVE_SESSIONS)
        .describe(
          `Largest number of sessions to return, 1 to ${MAX_ACTIVE_SESSIONS}. ISE sends the whole list in one document, so this keeps the result workable.`
        ),
    })
    .strict()
);
export type ListActiveSessionsInput = z.infer<typeof ListActiveSessionsInputSchema>;

/** 0 drops the session, 1 bounces the switch port, 2 shuts the switch port down. */
export const MAX_PORT_OPTION = 2;
/** 0 default, 1 last, 2 rerun. */
export const MAX_REAUTH_TYPE = 2;

export const TerminateSessionInputSchema = lazySchema(() =>
  z
    .object({
      macAddress: MacAddressSchema.describe(
        'MAC address of the endpoint whose session is disconnected, for example 00:00:5E:00:53:11.'
      ),
      psnHostname: PsnHostnameSchema.optional().describe(
        'Host name of the policy service node that owns the session, from listIseNodes. Looked up from the session when it is left out.'
      ),
      portOption: z
        .number()
        .int()
        .min(0)
        .max(MAX_PORT_OPTION)
        .default(0)
        .describe(
          'What to do with the switch port: 0 drops the session only, 1 bounces the port, 2 shuts the port down until someone re-enables it on the switch. Defaults to 0.'
        ),
      nasIp: IpAddressSchema.optional().describe(
        'IP address of the switch or wireless controller the endpoint connected through. Taken from the session record when it is left out.'
      ),
      destinationIp: IpAddressSchema.optional().describe(
        'IP address the endpoint currently holds. Taken from the session record when it is left out.'
      ),
    })
    .strict()
);
export type TerminateSessionInput = z.infer<typeof TerminateSessionInputSchema>;

export const ReauthenticateEndpointInputSchema = lazySchema(() =>
  z
    .object({
      macAddress: MacAddressSchema.describe(
        'MAC address of the endpoint whose session is re-authenticated, for example 00:00:5E:00:53:11.'
      ),
      psnHostname: PsnHostnameSchema.optional().describe(
        'Host name of the policy service node that owns the session, from listIseNodes. Resolved from the session record when it is left out.'
      ),
      reauthType: z
        .number()
        .int()
        .min(0)
        .max(MAX_REAUTH_TYPE)
        .default(0)
        .describe(
          'Re-authentication type ISE applies: 0 default, 1 last, 2 rerun. Cisco names the three types without describing them, so the value is passed through. Defaults to 0.'
        ),
    })
    .strict()
);
export type ReauthenticateEndpointInput = z.infer<typeof ReauthenticateEndpointInputSchema>;
