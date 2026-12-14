/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { i18n } from '@kbn/i18n';
import { z, lazySchema } from '@kbn/zod/v4';
import type { ConnectorSpec } from '../../connector_spec';
import { GRAPH_BASE, listAllPages, userUrl } from './client';
import {
  ConfirmUsersCompromisedInputSchema,
  DeleteOAuth2PermissionGrantInputSchema,
  GetDeviceInputSchema,
  GetRiskyUserInputSchema,
  GetServicePrincipalInputSchema,
  GetUserInputSchema,
  GroupMembershipInputSchema,
  ListOAuth2PermissionGrantsInputSchema,
  ListUserAuthenticationMethodsInputSchema,
  ListUserRegisteredDevicesInputSchema,
  RevokeUserSignInSessionsInputSchema,
  SetDeviceAccountEnabledInputSchema,
  SetServicePrincipalAccountEnabledInputSchema,
  SetUserAccountEnabledInputSchema,
} from './types';
import type {
  ConfirmUsersCompromisedInput,
  DeleteOAuth2PermissionGrantInput,
  GetDeviceInput,
  GetRiskyUserInput,
  GetServicePrincipalInput,
  GetUserInput,
  GroupMembershipInput,
  ListOAuth2PermissionGrantsInput,
  ListUserAuthenticationMethodsInput,
  ListUserRegisteredDevicesInput,
  RevokeUserSignInSessionsInput,
  SetDeviceAccountEnabledInput,
  SetServicePrincipalAccountEnabledInput,
  SetUserAccountEnabledInput,
} from './types';

const TOKEN_URL_PLACEHOLDER = 'https://login.microsoftonline.com/{tenant-id}/oauth2/v2.0/token';
const GRAPH_DEFAULT_SCOPE = 'https://graph.microsoft.com/.default';

const USER_SELECT =
  'id,displayName,userPrincipalName,mail,accountEnabled,userType,createdDateTime,onPremisesSyncEnabled';
const DEVICE_SELECT =
  'id,deviceId,displayName,accountEnabled,operatingSystem,operatingSystemVersion,trustType,registrationDateTime,approximateLastSignInDateTime,isManaged,isCompliant';
const SERVICE_PRINCIPAL_SELECT =
  'id,appId,displayName,accountEnabled,appOwnerOrganizationId,servicePrincipalType,publisherName,verifiedPublisher,replyUrls,signInAudience,tags';

const GraphListOutputSchema = lazySchema(() =>
  z.object({
    value: z.array(z.any()).describe('Items returned by Microsoft Graph'),
    truncated: z
      .boolean()
      .describe('true when more pages existed than the connector follows; narrow the request'),
  })
);

const TOKEN_URL_HELP_TEXT = i18n.translate('connectorSpecs.microsoftGraph.auth.tokenUrl.helpText', {
  defaultMessage:
    "Replace '{tenant-id}' with your Microsoft Entra tenant ID. The app registration needs Microsoft Graph application permissions: User.Read.All, User.EnableDisableAccount.All, User.RevokeSessions.All, UserAuthenticationMethod.Read.All, Device.ReadWrite.All, Application.ReadWrite.All, DelegatedPermissionGrant.ReadWrite.All, GroupMember.ReadWrite.All, IdentityRiskyUser.ReadWrite.All, Organization.Read.All.",
});

const tokenUrlMeta = { placeholder: TOKEN_URL_PLACEHOLDER, helpText: TOKEN_URL_HELP_TEXT };

export const MicrosoftGraph: ConnectorSpec = {
  metadata: {
    id: '.microsoft_graph',
    displayName: 'Microsoft Graph',
    description: i18n.translate('connectorSpecs.microsoftGraph.metadata.description', {
      defaultMessage:
        'Look up Entra ID users, devices, apps, and consent grants, and contain compromised identities',
    }),
    minimumLicense: 'enterprise',
    isTechnicalPreview: true,
    supportedFeatureIds: ['workflows', 'agentBuilder'],
  },

  auth: {
    types: [
      {
        type: 'oauth_client_credentials',
        defaults: { scope: GRAPH_DEFAULT_SCOPE },
        overrides: {
          meta: {
            scope: { hidden: true },
            tokenUrl: tokenUrlMeta,
          },
        },
      },
      {
        type: 'oauth_client_credentials_private_key_jwt',
        defaults: {
          scope: GRAPH_DEFAULT_SCOPE,
          algorithm: 'PS256',
          certificateBinding: 'x5t#S256',
        },
        overrides: {
          meta: {
            scope: { hidden: true },
            tokenUrl: tokenUrlMeta,
          },
        },
      },
    ],
  },

  actions: {
    // https://learn.microsoft.com/en-us/graph/api/organization-list
    getOrganization: {
      isTool: true,
      scope: 'read',
      description:
        'Return the Entra tenant the connector is authenticated to: tenant id, display name, and verified domains. Call this first to confirm the connector points at the expected tenant before any containment action.',
      input: lazySchema(() => z.object({})),
      handler: async (ctx) => {
        const response = await ctx.client.get(`${GRAPH_BASE}/organization`, {
          params: { $select: 'id,displayName,verifiedDomains,tenantType' },
        });
        return response.data;
      },
    },

    // https://learn.microsoft.com/en-us/graph/api/user-get
    getUser: {
      isTool: true,
      scope: 'read',
      description:
        'Get an Entra ID user by object ID or userPrincipalName. Returns id, displayName, userPrincipalName, mail, accountEnabled, userType, and createdDateTime. Use the returned `id` for actions that only accept an object ID.',
      input: GetUserInputSchema,
      handler: async (ctx, input: GetUserInput) => {
        const response = await ctx.client.get(userUrl(input.userId), {
          params: { $select: USER_SELECT },
        });
        return response.data;
      },
    },

    // https://learn.microsoft.com/en-us/graph/api/authentication-list-methods
    listUserAuthenticationMethods: {
      isTool: true,
      scope: 'read',
      description:
        "List a user's registered authentication methods (password, phone, Microsoft Authenticator, FIDO2/passkey, Windows Hello, Temporary Access Pass, email). Each item's `@odata.type` names the method type. Use this to find methods an attacker registered.",
      input: ListUserAuthenticationMethodsInputSchema,
      output: GraphListOutputSchema,
      handler: async (ctx, input: ListUserAuthenticationMethodsInput) =>
        listAllPages(ctx, `${userUrl(input.userId)}/authentication/methods`),
    },

    // https://learn.microsoft.com/en-us/graph/api/user-list-registereddevices
    listUserRegisteredDevices: {
      isTool: true,
      scope: 'read',
      description:
        'List the devices a user registered in Entra ID. Each device has `id` (the directory object ID used by getDevice and setDeviceAccountEnabled), `deviceId`, displayName, accountEnabled, operatingSystem, trustType, and registrationDateTime. A device registered during the incident window is a likely attacker device.',
      input: ListUserRegisteredDevicesInputSchema,
      output: GraphListOutputSchema,
      handler: async (ctx, input: ListUserRegisteredDevicesInput) =>
        listAllPages(ctx, `${userUrl(input.userId)}/registeredDevices`),
    },

    // https://learn.microsoft.com/en-us/graph/api/device-get
    getDevice: {
      isTool: true,
      scope: 'read',
      description:
        'Get one Entra ID device by directory object ID. Returns id, deviceId, displayName, accountEnabled, operatingSystem, trustType, registrationDateTime, and approximateLastSignInDateTime. Use it to read the state back after setDeviceAccountEnabled.',
      input: GetDeviceInputSchema,
      handler: async (ctx, input: GetDeviceInput) => {
        const response = await ctx.client.get(
          `${GRAPH_BASE}/devices/${encodeURIComponent(input.deviceObjectId)}`,
          { params: { $select: DEVICE_SELECT } }
        );
        return response.data;
      },
    },

    // https://learn.microsoft.com/en-us/graph/api/serviceprincipal-get
    getServicePrincipal: {
      isTool: true,
      scope: 'read',
      description:
        "Get a service principal (enterprise app) by object ID or by appId. Returns id, appId, displayName, accountEnabled, appOwnerOrganizationId (the publisher's tenant), publisherName, verifiedPublisher, and replyUrls. Use the returned `id` for listOAuth2PermissionGrants clientId and setServicePrincipalAccountEnabled.",
      input: GetServicePrincipalInputSchema,
      handler: async (ctx, input: GetServicePrincipalInput) => {
        const url = input.appId
          ? `${GRAPH_BASE}/servicePrincipals(appId='${input.appId}')`
          : `${GRAPH_BASE}/servicePrincipals/${encodeURIComponent(input.servicePrincipalId ?? '')}`;
        const response = await ctx.client.get(url, {
          params: { $select: SERVICE_PRINCIPAL_SELECT },
        });
        return response.data;
      },
    },

    // https://learn.microsoft.com/en-us/graph/api/oauth2permissiongrant-list
    listOAuth2PermissionGrants: {
      isTool: true,
      scope: 'read',
      description:
        'List delegated OAuth consent grants, filtered by the consenting user (principalId), the client service principal (clientId), or both. Each grant has id, clientId, consentType (Principal for one user, AllPrincipals for admin consent), principalId, resourceId, and the space-separated `scope` string. Use the grant `id` with deleteOAuth2PermissionGrant.',
      input: ListOAuth2PermissionGrantsInputSchema,
      output: GraphListOutputSchema,
      handler: async (ctx, input: ListOAuth2PermissionGrantsInput) => {
        const filters = [
          input.principalId && `principalId eq '${input.principalId}'`,
          input.clientId && `clientId eq '${input.clientId}'`,
        ].filter(Boolean);
        return listAllPages(ctx, `${GRAPH_BASE}/oauth2PermissionGrants`, {
          $filter: filters.join(' and '),
        });
      },
    },

    // https://learn.microsoft.com/en-us/graph/api/riskyuser-get
    getRiskyUser: {
      isTool: true,
      scope: 'read',
      description:
        "Get a user's Entra ID Protection risk state: riskLevel, riskState, riskDetail, and riskLastUpdatedDateTime. Requires Entra ID P2. Returns 404 when the user has never been risky. Use it to read the state back after confirmUsersCompromised.",
      input: GetRiskyUserInputSchema,
      handler: async (ctx, input: GetRiskyUserInput) => {
        const response = await ctx.client.get(
          `${GRAPH_BASE}/identityProtection/riskyUsers/${encodeURIComponent(input.userId)}`
        );
        return response.data;
      },
    },

    // https://learn.microsoft.com/en-us/graph/api/user-revokesigninsessions
    revokeUserSignInSessions: {
      isTool: true,
      scope: 'destroy',
      description:
        "Revoke a user's refresh tokens and browser session cookies so every app must re-authenticate. Access tokens already issued stay valid until they expire (up to about an hour) unless the app supports Continuous Access Evaluation. Pair with setUserAccountEnabled false so the user cannot sign back in. Returns { value: true } on success.",
      input: RevokeUserSignInSessionsInputSchema,
      handler: async (ctx, input: RevokeUserSignInSessionsInput) => {
        // Graph answers 415 to a bodyless POST sent as form-urlencoded; send JSON explicitly.
        const response = await ctx.client.post(
          `${userUrl(input.userId)}/revokeSignInSessions`,
          {},
          { headers: { 'Content-Type': 'application/json' } }
        );
        return response.data;
      },
    },

    // https://learn.microsoft.com/en-us/graph/api/user-update
    setUserAccountEnabled: {
      isTool: true,
      scope: 'destroy',
      description:
        'Enable or disable a user account. Disabling blocks new sign-ins but does not end live sessions, so also call revokeUserSignInSessions. Reversible: call again with accountEnabled true. Read the state back with getUser.',
      input: SetUserAccountEnabledInputSchema,
      handler: async (ctx, input: SetUserAccountEnabledInput) => {
        await ctx.client.patch(userUrl(input.userId), { accountEnabled: input.accountEnabled });
        return { userId: input.userId, accountEnabled: input.accountEnabled };
      },
    },

    // https://learn.microsoft.com/en-us/graph/api/riskyuser-confirmcompromised
    confirmUsersCompromised: {
      isTool: true,
      scope: 'destroy',
      description:
        'Mark one or more users as confirmed compromised in Entra ID Protection, which sets their user risk to high so risk-based Conditional Access policies block them or force a secure password change. Requires Entra ID P2. Undo it in the Entra portal (dismiss user risk). Read the state back with getRiskyUser.',
      input: ConfirmUsersCompromisedInputSchema,
      handler: async (ctx, input: ConfirmUsersCompromisedInput) => {
        await ctx.client.post(`${GRAPH_BASE}/identityProtection/riskyUsers/confirmCompromised`, {
          userIds: input.userIds,
        });
        return { userIds: input.userIds, confirmedCompromised: true };
      },
    },

    // https://learn.microsoft.com/en-us/graph/api/group-post-members
    addGroupMember: {
      isTool: true,
      scope: 'write',
      description:
        'Add a user, device, or service principal to a group, e.g. a quarantine group targeted by a Conditional Access block policy. This blocks sign-in without disabling the account. Reversible with removeGroupMember. Graph returns 400 if the object is already a member.',
      input: GroupMembershipInputSchema,
      handler: async (ctx, input: GroupMembershipInput) => {
        await ctx.client.post(
          `${GRAPH_BASE}/groups/${encodeURIComponent(input.groupId)}/members/$ref`,
          {
            '@odata.id': `${GRAPH_BASE}/directoryObjects/${input.memberId}`,
          }
        );
        return { groupId: input.groupId, memberId: input.memberId, member: true };
      },
    },

    // https://learn.microsoft.com/en-us/graph/api/group-delete-members
    removeGroupMember: {
      isTool: true,
      scope: 'destroy',
      description:
        'Remove a user, device, or service principal from a group, e.g. release a user from a Conditional Access quarantine group during recovery.',
      input: GroupMembershipInputSchema,
      handler: async (ctx, input: GroupMembershipInput) => {
        await ctx.client.delete(
          `${GRAPH_BASE}/groups/${encodeURIComponent(input.groupId)}/members/${encodeURIComponent(
            input.memberId
          )}/$ref`
        );
        return { groupId: input.groupId, memberId: input.memberId, member: false };
      },
    },

    // https://learn.microsoft.com/en-us/graph/api/serviceprincipal-update
    setServicePrincipalAccountEnabled: {
      isTool: true,
      scope: 'destroy',
      description:
        'Enable or disable a service principal. Disabling stops the app getting new tokens in this tenant, both app-only and on behalf of users; tokens already issued stay valid until they expire. Reversible: call again with accountEnabled true. Read the state back with getServicePrincipal.',
      input: SetServicePrincipalAccountEnabledInputSchema,
      handler: async (ctx, input: SetServicePrincipalAccountEnabledInput) => {
        await ctx.client.patch(
          `${GRAPH_BASE}/servicePrincipals/${encodeURIComponent(input.servicePrincipalId)}`,
          { accountEnabled: input.accountEnabled }
        );
        return {
          servicePrincipalId: input.servicePrincipalId,
          accountEnabled: input.accountEnabled,
        };
      },
    },

    // https://learn.microsoft.com/en-us/graph/api/device-update
    setDeviceAccountEnabled: {
      isTool: true,
      scope: 'destroy',
      description:
        'Enable or disable an Entra ID device. Disabling stops device-based sign-in and Primary Refresh Token renewal from that device. Reversible: call again with accountEnabled true. Read the state back with getDevice.',
      input: SetDeviceAccountEnabledInputSchema,
      handler: async (ctx, input: SetDeviceAccountEnabledInput) => {
        await ctx.client.patch(
          `${GRAPH_BASE}/devices/${encodeURIComponent(input.deviceObjectId)}`,
          {
            accountEnabled: input.accountEnabled,
          }
        );
        return { deviceObjectId: input.deviceObjectId, accountEnabled: input.accountEnabled };
      },
    },

    // https://learn.microsoft.com/en-us/graph/api/oauth2permissiongrant-delete
    deleteOAuth2PermissionGrant: {
      // Not offered to agents: deleting a grant is eradication and only partly reversible.
      isTool: false,
      scope: 'destroy',
      description:
        "Delete a delegated OAuth consent grant, removing the app's delegated access for the users it covers. Record the grant's clientId, principalId, resourceId, and scope first (listOAuth2PermissionGrants); recreating it needs a new consent. Tokens already issued to the app stay valid until they expire.",
      input: DeleteOAuth2PermissionGrantInputSchema,
      handler: async (ctx, input: DeleteOAuth2PermissionGrantInput) => {
        await ctx.client.delete(
          `${GRAPH_BASE}/oauth2PermissionGrants/${encodeURIComponent(input.grantId)}`
        );
        return { grantId: input.grantId, deleted: true };
      },
    },
  },

  test: {
    enabled: true,
    description: i18n.translate('connectorSpecs.microsoftGraph.test.description', {
      defaultMessage:
        'Verifies the connection by reading the Entra tenant the app is registered in',
    }),
    handler: async (ctx) => {
      const response = await ctx.client.get(`${GRAPH_BASE}/organization`, {
        params: { $select: 'id,displayName' },
      });
      const [org] = response.data?.value ?? [];
      return { tenantId: org?.id, tenantDisplayName: org?.displayName };
    },
  },

  skill: [
    '## Microsoft Graph containment guide',
    '',
    'Call `getOrganization` first and confirm the tenant id is the one under investigation.',
    '',
    '### Contain a compromised user',
    '1. `getUser` to resolve the userPrincipalName to an object `id` and record `accountEnabled`.',
    '2. `setUserAccountEnabled` with false, then `revokeUserSignInSessions`. Disabling alone does not end sessions; revoking alone lets the user sign back in.',
    '3. Optionally `confirmUsersCompromised` (Entra ID P2) or `addGroupMember` to a Conditional Access quarantine group.',
    '4. Read the state back with `getUser` / `getRiskyUser`. A 2xx response is not proof the token endpoint has caught up; Entra can take a few seconds.',
    '',
    '### Find attacker persistence on a user',
    '- `listUserAuthenticationMethods`: look for methods registered in the incident window.',
    '- `listUserRegisteredDevices`: a device registered in the window is a likely Primary Refresh Token source; disable it with `setDeviceAccountEnabled` using the device `id`, not `deviceId`.',
    '- `listOAuth2PermissionGrants` with principalId: delegated consents the user gave.',
    '',
    '### Contain a malicious OAuth app',
    '1. `getServicePrincipal` with the appId from the consent or sign-in log; check `appOwnerOrganizationId` and `verifiedPublisher`.',
    '2. `setServicePrincipalAccountEnabled` with false.',
    '3. `listOAuth2PermissionGrants` with the service principal `id` as clientId to see who consented and to what scopes.',
    '',
    '### Limits',
    '- Access tokens already issued survive revoke and disable until they expire unless the resource enforces Continuous Access Evaluation.',
    '- List actions follow at most 10 pages; when `truncated` is true, narrow the filter.',
  ].join('\n'),
};
