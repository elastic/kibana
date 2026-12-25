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
  DETAILS_LEVELS,
  INDICATOR_ACTIONS,
  LIST_MAX,
  MASK_LENGTH_MAX,
  NAME_MAX,
  OFFSET_MAX,
  PAGE_LIMIT_DEFAULT,
  PAGE_LIMIT_MAX,
  RESERVED_OBSERVABLE_KEYS,
  RULE_ACTIONS,
  TEXT_MAX,
} from './constants';

const nameField = (description: string) =>
  z.string().trim().min(1).max(NAME_MAX).describe(description);

const textField = (description: string) =>
  z.string().trim().min(1).max(TEXT_MAX).optional().describe(description);

const nameListField = (description: string) =>
  z.array(z.string().trim().min(1).max(NAME_MAX)).max(LIST_MAX).describe(description);

const detailsLevelField = () =>
  z
    .enum(DETAILS_LEVELS)
    .default('standard')
    .describe('How much detail the reply holds: uid, standard (default) or full.');

const limitField = () =>
  z
    .number()
    .int()
    .min(1)
    .max(PAGE_LIMIT_MAX)
    .default(PAGE_LIMIT_DEFAULT)
    .describe('Results in this page, 1 to 500 (default 50).');

const offsetField = () =>
  z
    .number()
    .int()
    .min(0)
    .max(OFFSET_MAX)
    .default(0)
    .describe('Results to skip (default 0). The reply has from, to and total.');

// Longest text form: 15 characters for IPv4, 45 for IPv6 with an embedded IPv4 tail.
const ipv4 = () => z.ipv4().max(15);
const ipv6 = () => z.ipv6().max(45);

const ipOrCidrField = (description: string) =>
  z.union([ipv4(), ipv6(), z.cidrv4().max(18), z.cidrv6().max(49)]).describe(description);

const exactlyOne = (values: unknown[]) =>
  values.filter((value) => value !== undefined).length === 1;

// ---- Network objects and groups ----

export const BlockIpInputSchema = lazySchema(() =>
  z.strictObject({
    ip: ipOrCidrField('IPv4 or IPv6 address, or a CIDR subnet such as 192.0.2.0/24.'),
    groupName: nameField('Name of the existing block group that a drop rule uses.'),
    hostName: nameField(
      'Name of the host or network object. Default block_ plus the address, with characters other than letters, digits, ., - and _ replaced by _.'
    ).optional(),
  })
);
export type BlockIpInput = z.infer<typeof BlockIpInputSchema>;

export const UnblockIpInputSchema = lazySchema(() =>
  z.strictObject({
    ip: ipOrCidrField('The IPv4 or IPv6 address or CIDR subnet that blockIp added.'),
    groupName: nameField('Name of the block group.'),
    hostName: nameField(
      'Name of the object to remove when blockIp got a hostName; default is the name blockIp built.'
    ).optional(),
  })
);
export type UnblockIpInput = z.infer<typeof UnblockIpInputSchema>;

const nameOrUidFields = (what: string) => ({
  name: nameField(`Name of the ${what}. Give name or uid.`).optional(),
  uid: nameField(`UID of the ${what}. Give name or uid.`).optional(),
});

const NAME_OR_UID = {
  check: (input: { name?: string; uid?: string }) => exactlyOne([input.name, input.uid]),
  message: 'Give exactly one of name or uid',
};

export const UpdateGroupMembersInputSchema = lazySchema(() =>
  z
    .strictObject({
      ...nameOrUidFields('group'),
      addMembers: nameListField('Names or UIDs of existing objects to add.').optional(),
      removeMembers: nameListField('Names or UIDs of objects to remove.').optional(),
    })
    .refine(NAME_OR_UID.check, { message: NAME_OR_UID.message })
    .refine((input) => (input.addMembers?.length ?? 0) + (input.removeMembers?.length ?? 0) > 0, {
      message: 'Give at least one member in addMembers or removeMembers',
    })
    .refine((input) => !(input.addMembers?.length && input.removeMembers?.length), {
      message:
        'Give addMembers or removeMembers, not both: the server accepts one change of members per call, so run two calls',
    })
);
export type UpdateGroupMembersInput = z.infer<typeof UpdateGroupMembersInputSchema>;

export const AddNetworkInputSchema = lazySchema(() =>
  z
    .strictObject({
      name: nameField('Name of the new network object.'),
      subnet: z.union([ipv4(), ipv6()]).describe('IPv4 or IPv6 network address.'),
      maskLength: z
        .number()
        .int()
        .min(0)
        .max(MASK_LENGTH_MAX)
        .optional()
        .describe('Mask length, for example 24. Give maskLength or subnetMask.'),
      subnetMask: ipv4()
        .optional()
        .describe('IPv4 subnet mask such as 255.255.255.0. Give maskLength or subnetMask.'),
      setIfExists: z
        .boolean()
        .optional()
        .describe('true updates an existing object with the same name instead of failing.'),
      comments: textField('Comments on the object.'),
    })
    .refine((input) => exactlyOne([input.maskLength, input.subnetMask]), {
      message: 'Give exactly one of maskLength or subnetMask',
    })
);
export type AddNetworkInput = z.infer<typeof AddNetworkInputSchema>;

export const DeleteHostInputSchema = lazySchema(() =>
  z
    .strictObject(nameOrUidFields('host object'))
    .refine(NAME_OR_UID.check, { message: NAME_OR_UID.message })
);
export type DeleteHostInput = z.infer<typeof DeleteHostInputSchema>;

export const ShowObjectInputSchema = lazySchema(() =>
  z
    .strictObject({ ...nameOrUidFields('object'), detailsLevel: detailsLevelField() })
    .refine(NAME_OR_UID.check, { message: NAME_OR_UID.message })
);
export type ShowObjectInput = z.infer<typeof ShowObjectInputSchema>;

// ---- Access rules ----

const layerField = () => nameField('Name or UID of the access layer, for example Network.');

export const AddAccessRuleInputSchema = lazySchema(() =>
  z.strictObject({
    layer: layerField(),
    name: nameField('Rule name, used to find the rule again.'),
    position: z
      .string()
      .trim()
      .max(20)
      .regex(/^(top|bottom|[1-9][0-9]*)$/, 'position must be top, bottom or a rule number')
      .describe('Where to put the rule: top, bottom or a rule number such as 1.'),
    source: nameListField('Source object names or UIDs (default Any).').optional(),
    destination: nameListField('Destination object names or UIDs (default Any).').optional(),
    service: nameListField('Service names or UIDs (default Any).').optional(),
    action: z.enum(RULE_ACTIONS).optional().describe('Rule action (default Drop).'),
    enabled: z.boolean().optional().describe('Whether the rule is enabled (default true).'),
    trackType: nameField('Tracking type, for example Log or None.').optional(),
    comments: textField('Comments on the rule.'),
  })
);
export type AddAccessRuleInput = z.infer<typeof AddAccessRuleInputSchema>;

export const SetAccessRuleInputSchema = lazySchema(() =>
  z
    .strictObject({
      layer: layerField(),
      name: nameField('Current name of the rule.'),
      enabled: z.boolean().optional().describe('true enables the rule, false disables it.'),
      action: z.enum(RULE_ACTIONS).optional().describe('New rule action.'),
      newName: nameField('New name of the rule.').optional(),
      comments: textField('New comments.'),
    })
    .refine(
      (input) =>
        [input.enabled, input.action, input.newName, input.comments].some(
          (value) => value !== undefined
        ),
      { message: 'Give at least one of enabled, action, newName or comments' }
    )
);
export type SetAccessRuleInput = z.infer<typeof SetAccessRuleInputSchema>;

export const DeleteAccessRuleInputSchema = lazySchema(() =>
  z.strictObject({ layer: layerField(), name: nameField('Name of the rule.') })
);
export type DeleteAccessRuleInput = z.infer<typeof DeleteAccessRuleInputSchema>;

export const ShowAccessRulebaseInputSchema = lazySchema(() =>
  z.strictObject({
    name: nameField('Name of the access layer, for example Network.'),
    package: nameField('Name of the policy package, for example Standard.').optional(),
    filter: textField('Search text, for example a rule name.'),
    limit: limitField(),
    offset: offsetField(),
    detailsLevel: detailsLevelField(),
  })
);
export type ShowAccessRulebaseInput = z.infer<typeof ShowAccessRulebaseInputSchema>;

// ---- Threat indicators ----

export const AddThreatIndicatorInputSchema = lazySchema(() =>
  z.strictObject({
    name: nameField('Name of the indicator, also used as the observable name.'),
    observableType: z
      .string()
      .trim()
      .max(64)
      .regex(/^[A-Za-z][A-Za-z0-9-]*$/, 'observableType must be an observable key such as mail-to')
      .refine((value) => !RESERVED_OBSERVABLE_KEYS.includes(value), {
        message: `observableType must not be ${RESERVED_OBSERVABLE_KEYS.join(', ')}`,
      })
      .describe(
        'Observable key of the IOC type: ip-address, domain, url, md5, sha1, sha256 or mail-to. Sent as given; ip is not a valid key (use ip-address).'
      ),
    observableValue: z
      .string()
      .trim()
      .min(1)
      .max(TEXT_MAX)
      .describe('The IOC value: address, domain, URL, hash or mail address.'),
    action: z
      .enum(INDICATOR_ACTIONS)
      .optional()
      .describe('What threat prevention does with it (default Prevent).'),
    // Without these three the server accepts the call but the task fails and no indicator is created.
    confidence: nameField(
      'Confidence: low, medium, high (default) or critical. Sent as given.'
    ).default('high'),
    severity: nameField(
      'Severity: low, medium, high (default) or critical. Sent as given.'
    ).default('high'),
    product: nameField(
      'Blade that uses the observable: AV (Anti-Virus, default) or AB (Anti-Bot). Sent as given.'
    ).default('AV'),
    comments: textField('Comments on the indicator.'),
  })
);
export type AddThreatIndicatorInput = z.infer<typeof AddThreatIndicatorInputSchema>;

export const DeleteThreatIndicatorInputSchema = lazySchema(() =>
  z.strictObject({ name: nameField('Name of the indicator.') })
);
export type DeleteThreatIndicatorInput = z.infer<typeof DeleteThreatIndicatorInputSchema>;

export const ListThreatIndicatorsInputSchema = lazySchema(() =>
  z.strictObject({
    filter: textField('Search text, for example an indicator name.'),
    limit: limitField(),
    offset: offsetField(),
    detailsLevel: detailsLevelField(),
  })
);
export type ListThreatIndicatorsInput = z.infer<typeof ListThreatIndicatorsInputSchema>;

// ---- Sessions, policy and tasks ----

export const SessionInputSchema = lazySchema(() =>
  z.strictObject({
    uid: nameField('UID of another session; omit it for the connector session.').optional(),
  })
);
export type SessionInput = z.infer<typeof SessionInputSchema>;

export const InstallPolicyInputSchema = lazySchema(() =>
  z.strictObject({
    policyPackage: nameField('Name of the policy package, for example Standard.'),
    targets: nameListField('Gateway names or UIDs to install on (see listGateways).').min(1),
    access: z.boolean().optional().describe('Install the access control policy.'),
    threatPrevention: z.boolean().optional().describe('Install the threat prevention policy.'),
    installOnAllClusterMembersOrFail: z
      .boolean()
      .optional()
      .describe('Fail unless every cluster member installs (default true).'),
    prepareOnly: z
      .boolean()
      .optional()
      .describe('true prepares the policy without installing it (default false).'),
  })
);
export type InstallPolicyInput = z.infer<typeof InstallPolicyInputSchema>;

export const VerifyPolicyInputSchema = lazySchema(() =>
  z.strictObject({ policyPackage: nameField('Name or UID of the policy package.') })
);
export type VerifyPolicyInput = z.infer<typeof VerifyPolicyInputSchema>;

export const ShowTaskInputSchema = lazySchema(() =>
  z.strictObject({
    taskId: nameField('The task-id an asynchronous action returned.'),
    detailsLevel: detailsLevelField(),
  })
);
export type ShowTaskInput = z.infer<typeof ShowTaskInputSchema>;

export const ListGatewaysInputSchema = lazySchema(() =>
  z.strictObject({ limit: limitField(), offset: offsetField(), detailsLevel: detailsLevelField() })
);
export type ListGatewaysInput = z.infer<typeof ListGatewaysInputSchema>;
