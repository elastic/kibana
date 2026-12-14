/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';

const GUID_PATTERN =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

// Graph has no documented cap on confirmCompromised userIds; 100 is above any single incident.
const MAX_CONFIRM_COMPROMISED_USERS = 100;

const ObjectIdSchema = lazySchema(() =>
  z.string().max(36).regex(GUID_PATTERN, { message: 'Must be a directory object ID (GUID)' })
);

const UserRefSchema = lazySchema(() =>
  z
    .string()
    .min(1)
    .max(1024)
    .describe('The user object ID (GUID) or userPrincipalName, e.g. "alice@contoso.com"')
);

export const GetUserInputSchema = lazySchema(() =>
  z.object({
    userId: UserRefSchema,
  })
);
export type GetUserInput = z.infer<typeof GetUserInputSchema>;

export const ListUserAuthenticationMethodsInputSchema = lazySchema(() =>
  z.object({
    userId: UserRefSchema,
  })
);
export type ListUserAuthenticationMethodsInput = z.infer<
  typeof ListUserAuthenticationMethodsInputSchema
>;

export const ListUserRegisteredDevicesInputSchema = lazySchema(() =>
  z.object({
    userId: UserRefSchema,
  })
);
export type ListUserRegisteredDevicesInput = z.infer<typeof ListUserRegisteredDevicesInputSchema>;

export const GetDeviceInputSchema = lazySchema(() =>
  z.object({
    deviceObjectId: ObjectIdSchema.describe(
      'The device directory object ID (the `id` field, not `deviceId`), returned by listUserRegisteredDevices'
    ),
  })
);
export type GetDeviceInput = z.infer<typeof GetDeviceInputSchema>;

export const GetServicePrincipalInputSchema = lazySchema(() =>
  z
    .object({
      servicePrincipalId: ObjectIdSchema.optional().describe(
        'The service principal object ID. Provide this or appId, not both.'
      ),
      appId: ObjectIdSchema.optional().describe(
        'The application (client) ID, as seen in sign-in and consent audit logs. Provide this or servicePrincipalId, not both.'
      ),
    })
    .refine((v) => (v.servicePrincipalId === undefined) !== (v.appId === undefined), {
      message: 'Provide exactly one of servicePrincipalId or appId',
    })
);
export type GetServicePrincipalInput = z.infer<typeof GetServicePrincipalInputSchema>;

export const ListOAuth2PermissionGrantsInputSchema = lazySchema(() =>
  z
    .object({
      principalId: ObjectIdSchema.optional().describe(
        "Filter to grants made on behalf of this user object ID (a user's own consents)"
      ),
      clientId: ObjectIdSchema.optional().describe(
        'Filter to grants held by this client service principal object ID (not the appId). Use getServicePrincipal to resolve an appId to its object ID.'
      ),
    })
    .refine((v) => v.principalId !== undefined || v.clientId !== undefined, {
      message: 'Provide principalId, clientId, or both',
    })
);
export type ListOAuth2PermissionGrantsInput = z.infer<typeof ListOAuth2PermissionGrantsInputSchema>;

export const GetRiskyUserInputSchema = lazySchema(() =>
  z.object({
    userId: ObjectIdSchema.describe(
      'The user object ID (GUID). userPrincipalName is not accepted.'
    ),
  })
);
export type GetRiskyUserInput = z.infer<typeof GetRiskyUserInputSchema>;

export const RevokeUserSignInSessionsInputSchema = lazySchema(() =>
  z.object({
    userId: UserRefSchema,
  })
);
export type RevokeUserSignInSessionsInput = z.infer<typeof RevokeUserSignInSessionsInputSchema>;

export const SetUserAccountEnabledInputSchema = lazySchema(() =>
  z.object({
    userId: UserRefSchema,
    accountEnabled: z
      .boolean()
      .describe('false to block new sign-ins (contain); true to restore the account (recover)'),
  })
);
export type SetUserAccountEnabledInput = z.infer<typeof SetUserAccountEnabledInputSchema>;

export const ConfirmUsersCompromisedInputSchema = lazySchema(() =>
  z.object({
    userIds: z
      .array(ObjectIdSchema)
      .min(1)
      .max(MAX_CONFIRM_COMPROMISED_USERS)
      .describe(
        `User object IDs (GUIDs) to mark compromised, 1 to ${MAX_CONFIRM_COMPROMISED_USERS}`
      ),
  })
);
export type ConfirmUsersCompromisedInput = z.infer<typeof ConfirmUsersCompromisedInputSchema>;

export const GroupMembershipInputSchema = lazySchema(() =>
  z.object({
    groupId: ObjectIdSchema.describe(
      'The group object ID, e.g. the Conditional Access quarantine group'
    ),
    memberId: ObjectIdSchema.describe('The object ID of the user, device, or service principal'),
  })
);
export type GroupMembershipInput = z.infer<typeof GroupMembershipInputSchema>;

export const SetServicePrincipalAccountEnabledInputSchema = lazySchema(() =>
  z.object({
    servicePrincipalId: ObjectIdSchema.describe(
      'The service principal object ID (not the appId), returned by getServicePrincipal'
    ),
    accountEnabled: z
      .boolean()
      .describe('false to stop the app getting new tokens in this tenant; true to restore it'),
  })
);
export type SetServicePrincipalAccountEnabledInput = z.infer<
  typeof SetServicePrincipalAccountEnabledInputSchema
>;

export const SetDeviceAccountEnabledInputSchema = lazySchema(() =>
  z.object({
    deviceObjectId: ObjectIdSchema.describe(
      'The device directory object ID (the `id` field, not `deviceId`), returned by listUserRegisteredDevices'
    ),
    accountEnabled: z
      .boolean()
      .describe('false to stop device-based sign-in and PRT renewal; true to restore the device'),
  })
);
export type SetDeviceAccountEnabledInput = z.infer<typeof SetDeviceAccountEnabledInputSchema>;

export const DeleteOAuth2PermissionGrantInputSchema = lazySchema(() =>
  z.object({
    grantId: z
      .string()
      .min(1)
      .max(256)
      .regex(/^[A-Za-z0-9_-]+$/, { message: 'Must be an oauth2PermissionGrant id' })
      .describe('The oauth2PermissionGrant id, returned by listOAuth2PermissionGrants'),
  })
);
export type DeleteOAuth2PermissionGrantInput = z.infer<
  typeof DeleteOAuth2PermissionGrantInputSchema
>;
