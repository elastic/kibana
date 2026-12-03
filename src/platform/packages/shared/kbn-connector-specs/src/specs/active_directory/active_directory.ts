/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Active Directory Connector
 *
 * Talks LDAP to the domain controllers through the pooled `ldap` client (`lib/clients/ldap`), not
 * HTTP. Every connection is TLS (ldaps:// or ldap:// with StartTLS) with certificate and host name
 * verification, and binds with the service account from the basic auth (bind DN or UPN and
 * password). Active Directory logic (userAccountControl bits, unicodePwd, nested groups, the
 * protected-account guard) lives in this folder; the client knows only LDAP.
 */
import { i18n } from '@kbn/i18n';
import { z, lazySchema } from '@kbn/zod/v4';
import type { ConnectorSpec } from '../../connector_spec';
import { parseLdapUrls } from '../../lib/clients/ldap/ldap_utils';
import { actionError, firstValue, getLdap, ldapCall } from './ad_utils';
import { getEntry, getUserGroups, searchEntries } from './read_actions';
import {
  AccountInputSchema,
  AddEntryInputSchema,
  DeleteEntryInputSchema,
  GetEntryInputSchema,
  GetUserGroupsInputSchema,
  GroupMemberInputSchema,
  ModifyEntryInputSchema,
  MoveEntryInputSchema,
  ResetPasswordInputSchema,
  SearchEntriesInputSchema,
} from './types';
import {
  addEntry,
  addToGroup,
  deleteEntry,
  disableUser,
  enableUser,
  forcePasswordChange,
  modifyEntry,
  moveEntry,
  removeFromGroup,
  resetPassword,
  unlockAccount,
} from './write_actions';

const urlList = (required: boolean) =>
  z
    .string()
    .trim()
    .max(2048)
    .refine(
      (value) => {
        try {
          return parseLdapUrls(value).length > 0 || !required;
        } catch {
          return false;
        }
      },
      {
        message:
          'Enter ldaps:// or ldap:// URLs with a host and an optional port, separated by commas',
      }
    );

export const ActiveDirectoryConnector: ConnectorSpec = {
  metadata: {
    id: '.active_directory',
    displayName: 'Active Directory',
    description: i18n.translate('connectorSpecs.activeDirectory.metadata.description', {
      defaultMessage:
        'Search Active Directory and manage accounts, passwords and group membership over LDAP with TLS',
    }),
    minimumLicense: 'enterprise',
    isTechnicalPreview: true,
    supportedFeatureIds: ['agentBuilder', 'workflows'],
  },

  auth: {
    types: ['basic'],
  },

  schema: lazySchema(() =>
    z.object({
      domainControllerUrls: urlList(true)
        .describe(
          i18n.translate('connectorSpecs.activeDirectory.config.domainControllerUrls.description', {
            defaultMessage: 'Domain controller URLs',
          })
        )
        .meta({
          widget: 'text',
          label: i18n.translate(
            'connectorSpecs.activeDirectory.config.domainControllerUrls.label',
            {
              defaultMessage: 'Domain controller URLs',
            }
          ),
          placeholder: 'ldaps://dc1.example.com:636, ldaps://dc2.example.com:636',
          helpText: i18n.translate(
            'connectorSpecs.activeDirectory.config.domainControllerUrls.helpText',
            {
              defaultMessage:
                'One or more URLs separated by commas, tried in order when connecting. Use ldaps:// (port 636) or ldap:// (port 389), which always upgrades with StartTLS. There is no unencrypted mode. Each host must be in xpack.actions.allowedHosts.',
            }
          ),
        }),
      baseDn: z
        .string()
        .trim()
        .min(1)
        .max(2048)
        .describe(
          i18n.translate('connectorSpecs.activeDirectory.config.baseDn.description', {
            defaultMessage: 'Default search base DN',
          })
        )
        .meta({
          widget: 'text',
          label: i18n.translate('connectorSpecs.activeDirectory.config.baseDn.label', {
            defaultMessage: 'Base DN',
          }),
          placeholder: 'DC=example,DC=com',
          helpText: i18n.translate('connectorSpecs.activeDirectory.config.baseDn.helpText', {
            defaultMessage:
              'Default search root, for example DC=example,DC=com. The connection test reads it.',
          }),
        }),
      caCertificate: z
        .string()
        .trim()
        .max(65536)
        .optional()
        .describe(
          i18n.translate('connectorSpecs.activeDirectory.config.caCertificate.description', {
            defaultMessage: 'CA certificate',
          })
        )
        .meta({
          widget: 'text',
          label: i18n.translate('connectorSpecs.activeDirectory.config.caCertificate.label', {
            defaultMessage: 'CA certificate (optional)',
          }),
          helpText: i18n.translate('connectorSpecs.activeDirectory.config.caCertificate.helpText', {
            defaultMessage:
              'PEM certificate of the internal CA that issued the domain controller certificates. When set, the certificates are verified against this CA instead of the public CAs. Certificate and host name verification are always on.',
          }),
        }),
      globalCatalogUrls: urlList(false)
        .optional()
        .describe(
          i18n.translate('connectorSpecs.activeDirectory.config.globalCatalogUrls.description', {
            defaultMessage: 'Global Catalog URLs',
          })
        )
        .meta({
          widget: 'text',
          label: i18n.translate('connectorSpecs.activeDirectory.config.globalCatalogUrls.label', {
            defaultMessage: 'Global Catalog URLs (optional)',
          }),
          placeholder: 'ldaps://gc1.example.com:3269',
          helpText: i18n.translate(
            'connectorSpecs.activeDirectory.config.globalCatalogUrls.helpText',
            {
              defaultMessage:
                'Global Catalog servers for forest-wide searches, separated by commas, for example ldaps://gc1.example.com:3269. Used only for searches.',
            }
          ),
        }),
      excludedDns: z
        .string()
        .trim()
        .max(16384)
        .optional()
        .describe(
          i18n.translate('connectorSpecs.activeDirectory.config.excludedDns.description', {
            defaultMessage: 'Excluded DNs',
          })
        )
        .meta({
          widget: 'text',
          label: i18n.translate('connectorSpecs.activeDirectory.config.excludedDns.label', {
            defaultMessage: 'Excluded DNs (optional)',
          }),
          helpText: i18n.translate('connectorSpecs.activeDirectory.config.excludedDns.helpText', {
            defaultMessage:
              'DNs of accounts and groups that no change may target, for example break-glass and service accounts, separated by semicolons. Compared without regard to case, spacing or escaping. A value that is not a valid DN blocks every change until it is corrected.',
          }),
        }),
      protectAdminCountAccounts: z
        .enum(['off', 'on'])
        .default('on')
        .describe(
          i18n.translate(
            'connectorSpecs.activeDirectory.config.protectAdminCountAccounts.description',
            {
              defaultMessage: 'adminCount protection',
            }
          )
        )
        .meta({
          widget: 'select',
          label: i18n.translate(
            'connectorSpecs.activeDirectory.config.protectAdminCountAccounts.label',
            {
              defaultMessage: 'Protect adminCount accounts',
            }
          ),
          helpText: i18n.translate(
            'connectorSpecs.activeDirectory.config.protectAdminCountAccounts.helpText',
            {
              defaultMessage:
                'When on (the default), changes are refused for accounts and groups with adminCount=1 (protected by AdminSDHolder), for agents and workflows alike.',
            }
          ),
        }),
    })
  ),

  actions: {
    searchEntries: {
      isTool: true,
      scope: 'read',
      description:
        'Search Active Directory with an LDAP filter. Returns one page of entries (dn, attributes), hasMore and a cursor. Pass the cursor back with the same inputs for the next page. Password and other secret attributes are never returned (redactedAttributes lists them).',
      input: SearchEntriesInputSchema,
      handler: searchEntries,
    },
    getEntry: {
      isTool: true,
      scope: 'read',
      description:
        'Read one user, computer, group or OU by DN, with accountDisabled and lockedOut flags. The returned dn is the DN as stored in the directory. Returns found false when the DN does not exist. Password and other secret attributes are never returned (redactedAttributes lists them).',
      input: GetEntryInputSchema,
      handler: getEntry,
    },
    getUserGroups: {
      isTool: true,
      scope: 'read',
      description:
        'List the groups of a user or computer by DN, including nested groups and the primary group. Each group has dn, name, direct and primary. One page per call. The primary group comes first on the first page and counts toward pageSize.',
      input: GetUserGroupsInputSchema,
      handler: getUserGroups,
    },
    disableUser: {
      isTool: true,
      scope: 'destroy',
      description:
        'Disable a user or computer account by DN, keeping its other userAccountControl flags. Returns changed false when already disabled. Undo with enableUser.',
      input: AccountInputSchema,
      handler: disableUser,
    },
    enableUser: {
      isTool: true,
      scope: 'destroy',
      description:
        'Enable a user or computer account by DN. Returns changed false when already enabled.',
      input: AccountInputSchema,
      handler: enableUser,
    },
    resetPassword: {
      isTool: false,
      scope: 'destroy',
      description:
        'Set a new password for an account by DN. The password must meet the domain password policy and is never returned.',
      input: ResetPasswordInputSchema,
      handler: resetPassword,
    },
    unlockAccount: {
      isTool: false,
      scope: 'destroy',
      description:
        'Unlock a locked-out account by DN (sets lockoutTime to 0). Returns changed false when it is not locked.',
      input: AccountInputSchema,
      handler: unlockAccount,
    },
    forcePasswordChange: {
      isTool: false,
      scope: 'destroy',
      description:
        'Make a user change the password at next logon (sets pwdLastSet to 0). Fails for accounts whose password never expires.',
      input: AccountInputSchema,
      handler: forcePasswordChange,
    },
    addToGroup: {
      isTool: true,
      scope: 'write',
      description:
        'Add a user or computer to a group by DN. Returns changed false when it is already a member. Undo with removeFromGroup.',
      input: GroupMemberInputSchema,
      handler: addToGroup,
    },
    removeFromGroup: {
      isTool: true,
      scope: 'destroy',
      description:
        'Remove a user or computer from a group by DN. Returns changed false when it is not a member.',
      input: GroupMemberInputSchema,
      handler: removeFromGroup,
    },
    modifyEntry: {
      isTool: false,
      scope: 'destroy',
      description:
        'Change attributes of an entry by DN with a list of add, replace or delete changes. Passwords, userAccountControl, member, pwdLastSet, lockoutTime, adminCount and primaryGroupID cannot be changed here.',
      input: ModifyEntryInputSchema,
      handler: modifyEntry,
    },
    moveEntry: {
      isTool: false,
      scope: 'destroy',
      description:
        'Move an entry by DN under a new parent OU in the same domain, keeping its name. Returns the new DN, and changed false when it is already there.',
      input: MoveEntryInputSchema,
      handler: moveEntry,
    },
    addEntry: {
      isTool: false,
      scope: 'write',
      description:
        'Create an entry with a DN, object classes and attributes. Passwords, member, pwdLastSet, lockoutTime, adminCount and primaryGroupID cannot be set here. A new user or computer is created disabled and without the password-not-required flag, so set the password with resetPassword and then use enableUser. An initial userAccountControl is accepted only when it keeps the account disabled and password-required.',
      input: AddEntryInputSchema,
      handler: addEntry,
    },
    deleteEntry: {
      isTool: false,
      scope: 'destroy',
      description: 'Delete a leaf entry by DN. An entry with children cannot be deleted.',
      input: DeleteEntryInputSchema,
      handler: deleteEntry,
    },
  },

  test: {
    description: i18n.translate('connectorSpecs.activeDirectory.test.description', {
      defaultMessage:
        'Connects to the first reachable domain controller over TLS, binds as the service account and reads the base DN',
    }),
    enabled: true,
    handler: async (ctx) => {
      const ldap = await getLdap(ctx);
      const rootDse = await ldapCall('test', () =>
        ldap.read('', ['defaultNamingContext', 'dnsHostName'])
      );
      const baseDn = String(ctx.config?.baseDn ?? '');
      let base;
      try {
        base = await ldap.read(baseDn, ['distinguishedName']);
      } catch (err) {
        if ((err as { code?: unknown }).code !== 50) throw actionError('test', err);
      }
      if (!base) {
        throw new Error(
          `Connected and bound, but the service account cannot read the base DN ${baseDn}: check that it exists and that the account has read permission on it`
        );
      }
      return {
        message: `Connected to ${ldap.url} and read ${base.dn}`,
        url: ldap.url,
        defaultNamingContext: rootDse
          ? (firstValue(rootDse, 'defaultNamingContext') ?? null)
          : null,
        dnsHostName: rootDse ? (firstValue(rootDse, 'dnsHostName') ?? null) : null,
      };
    },
  },

  skill: [
    '## Active Directory Connector',
    '',
    'Reads and changes Active Directory over LDAP. Every action takes distinguished names (DNs).',
    '',
    '### Find a DN first',
    '- `searchEntries` with a filter such as `(&(objectClass=user)(sAMAccountName=jdoe))` or `(userPrincipalName=jdoe@example.com)`, then use `entries[].dn`.',
    '- Escape `*`, `(`, `)` and `\\` in values you put into a filter as `\\2a`, `\\28`, `\\29`, `\\5c`.',
    '',
    '### Containment',
    '1. `getEntry` to check the account (`accountDisabled`, `lockedOut`, `memberOf`).',
    '2. `disableUser`, then `getEntry` again to confirm. `enableUser` undoes it.',
    '3. `getUserGroups` to review access. `removeFromGroup` and `addToGroup` change it.',
    '',
    '### Gotchas',
    '- Changes are refused for DNs on the exclusion list and, unless adminCount protection is switched off, for accounts and groups with adminCount=1.',
    '- `changed: false` means the target was already in the requested state. It is not an error.',
    '- Global Catalog searches (`useGlobalCatalog`) cover the forest but return a partial attribute set.',
  ].join('\n'),
};
