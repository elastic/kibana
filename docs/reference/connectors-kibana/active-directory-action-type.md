---
navigation_title: "Active Directory"
type: reference
description: "Use the Active Directory connector to search directory entries, disable and enable accounts, reset passwords, and manage group membership over LDAP with TLS."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# Active Directory connector [active-directory-action-type]

The Active Directory connector connects to your on-premises Active Directory Domain Services domain controllers over LDAP so you can look up users, computers and groups, contain a compromised account by disabling it, and manage group membership.

You can use this connector in **Agent Builder** and **Workflows**.

::::{note}
`disableUser`, `enableUser`, `resetPassword`, `unlockAccount`, `forcePasswordChange`, `addToGroup` and `removeFromGroup` aren't available to agents. You can run them from **Workflows** or through the [Run a connector](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute) API.
::::

## Requirements [active-directory-requirements]

Every connection is encrypted with TLS, and certificate and host name verification are always on.

Before you create the connector, make sure you have:

- One or more domain controllers that accept LDAPS (port 636) or StartTLS on LDAP (port 389).
- The certificate of the CA that issued the domain controller certificates, when it is an internal CA.
- A service account with the access your actions need (see [Service account permissions](#active-directory-security)).
- Network access from {{kib}} to the domain controllers (see [Connector networking configuration](#active-directory-connector-networking-configuration)).

## Create connectors in {{kib}} [define-active-directory-ui]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Prepare the service account and connection details [active-directory-api-credentials]

1. List the domain controllers to use, in the order they should be tried, for example `ldaps://dc1.example.com:636`.
2. Note the base DN of the domain, for example `DC=example,DC=com`.
3. Create a service account and note its DN or user principal name (for example `svc-elastic@example.com`) and its password.
4. Export the issuing CA certificate in PEM format if the domain controllers use an internal CA.

### Connector configuration [active-directory-connector-configuration]

Active Directory connectors have the following configuration properties:

Domain controller URLs
:   One or more URLs separated by commas, for example `ldaps://dc1.example.com:636, ldaps://dc2.example.com:636`. Use `ldaps://` (port 636) or `ldap://` (port 389). An `ldap://` connection is always upgraded with StartTLS, and there is no unencrypted mode. The connector tries the URLs in order. It tries the next URL only when a server can't be reached or its TLS fails, never after a rejected bind. If you use the [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings) setting, each host must be in it.

Base DN
:   The default search root, for example `DC=example,DC=com`.

CA certificate
:   (Optional) The PEM certificate of the internal CA that issued the domain controller certificates. When you set it, the domain controller certificates must be issued by this CA or by a CA set in `xpack.actions.ssl`, and public CAs aren't trusted.

Global Catalog URLs
:   (Optional) Global Catalog servers for forest-wide searches, for example `ldaps://gc1.example.com:3269`. They are used only by `searchEntries` when **useGlobalCatalog** is set.

Username
:   The service account, as a DN (`CN=svc-elastic,OU=Service,DC=example,DC=com`) or as a user principal name (`svc-elastic@example.com`). Use one of these two forms. The value can't contain a colon (`:`), so use the user principal name for an account whose DN contains one.

Password
:   The password of the service account.

### Connector networking configuration [active-directory-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to control which hosts the connector can reach.

If you use the [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings) setting, add every domain controller and Global Catalog host name to it.

The connector verifies the server certificate and the host name, and you can't turn that off. If a domain controller uses a certificate from an internal CA, add the CA to the connector's **CA certificate** field, to `xpack.actions.ssl`, or to a [`xpack.actions.customHostSettings`](/reference/configuration-reference/alerting-settings.md#action-settings) entry for that host.

LDAP connections can't go through the proxy set in `xpack.actions.proxyUrl`. If a proxy is set, add the domain controller and Global Catalog hosts to `xpack.actions.proxyBypassHosts`.

The connector connects from the {{kib}} server to the domain controllers on port 636 (LDAPS) or port 389 (StartTLS), and to the Global Catalog on port 3269 or 3268. With self-managed {{kib}}, the {{kib}} host must be able to reach them on those ports.

With {{ech}} and {{serverless-full}}, the domain controllers must be reachable from the internet on those ports. On {{ech}}, you can allow the [{{ecloud}} egress static IPs](docs-content://deploy-manage/security/elastic-cloud-static-ips.md) in their firewall. {{serverless-full}} doesn't publish static IPs. The connector doesn't provide a VPN, network peering, a relay, or an agent. A domain controller that is reachable only on a private network needs a network connection that you set up yourself. Adding its host name to `xpack.actions.allowedHosts` or trusting its CA doesn't create that connection.

### Test connectors [active-directory-action-configuration]

You can test connectors when you create or edit the connector in {{kib}}. The test connects to the first reachable domain controller, completes TLS, binds as the service account, and reads the base DN.

A failed test names its cause: no domain controller could be reached, TLS or certificate trust failed, the bind was rejected, or the service account can't read the base DN.

If the test fails because the bind was rejected, correct the username or password before you test again. Active Directory counts every rejected bind toward the account lockout threshold, so repeated tests with a wrong password can lock the service account.

The connector doesn't retry a rejected bind. Every action binds again, though. When the service account password changes, update the connector right away.

If the test fails because the service account can't read the base DN, check that the DN exists and that the account has read permission on it.

## Active Directory connector actions [active-directory-connector-actions]

The Active Directory connector has the following actions. Every action takes distinguished names (DNs). For the rules that apply to every action, such as secret attributes and size limits, see [Usage notes](#active-directory-usage-notes).

`searchEntries`
:   Search with an LDAP filter and return one page of entries with their attributes. For paging, see [Usage notes](#active-directory-usage-notes).
    - **filter** (required): An RFC 4515 filter, for example `(&(objectClass=user)(sAMAccountName=jdoe))`. Escape `*`, `(`, `)` and `\` in values as `\2a`, `\28`, `\29` and `\5c`. A filter can't test a secret attribute, and an extensible match must name an attribute.
    - **baseDn** (optional): The search base. The default is the connector's base DN.
    - **scope** (optional): `base`, `one`, or `sub` (default). With `base`, the entry's `dn` is the base DN as you typed it, and `attributes.distinguishedName` holds the DN as stored.
    - **attributes** (optional): Up to 100 attribute names to return. The default is all attributes.
    - **pageSize** (optional): Entries per page, 1-1000 (default: 100).
    - **cursor** (optional): The cursor from the previous page.
    - **sizeLimit** (optional): The maximum number of entries for the whole search, 1-10000 (default: 1000). The result reports `sizeLimitExceeded` when more entries matched.
    - **useGlobalCatalog** (optional): Search the whole forest through the Global Catalog URLs. The Global Catalog holds a partial set of attributes.

`getEntry`
:   Read one user, computer, group or OU. The result includes `accountDisabled` and `lockedOut`, even when **attributes** doesn't name them. Both are `null` for an entry that isn't an account. The result has `found: false` when the DN doesn't exist. The returned `dn` is the DN as stored in the directory, which can differ in case and spacing from the DN you passed.
    - **dn** (required): The DN of the entry.
    - **attributes** (optional): Up to 100 attribute names to return. The default is all attributes.

`getUserGroups`
:   List the groups of a user or computer, including nested groups and the primary group. Each group has `dn`, `name`, `direct` and `primary`. `direct` is `true` when the account is a member of the group itself rather than through a nested group, even for users with many groups. Groups are searched under the connector's base DN. The primary group is looked up in the user's own domain.
    - **userDn** (required): The DN of the user or computer.
    - **pageSize** (optional): Groups per page, 1-1000 (default: 1000). The primary group comes first on the first page and counts toward the page size.
    - **cursor** (optional): The cursor from the previous page.

`disableUser`
:   Disable a user or computer account. The other `userAccountControl` flags are kept. Returns `changed: false` when the account is already disabled.
    - **dn** (required): The DN of the account.

`enableUser`
:   Enable a user or computer account. Returns `changed: false` when the account is already enabled.
    - **dn** (required): The DN of the account.

`resetPassword`
:   Set a new password for an account. The password must meet the domain password policy. It is sent only over the encrypted connection and is never returned.
    - **dn** (required): The DN of the account.
    - **newPassword** (required): The new password, up to 256 characters. Workflow inputs are kept in the workflow execution history, so pass the password from a source you control and limit who can read that history.

`unlockAccount`
:   Unlock a locked-out account. Returns `changed: false` when it isn't locked.
    - **dn** (required): The DN of the account.

`forcePasswordChange`
:   Require a user to change the password at next logon. Fails for an account whose password never expires.
    - **dn** (required): The DN of the user.

`addToGroup`
:   Add a user or computer to a group. Returns `changed: false` when it is already a member.
    - **groupDn** (required): The DN of the group.
    - **memberDn** (required): The DN of the user or computer.

`removeFromGroup`
:   Remove a user or computer from a group. Returns `changed: false` when it is not a member. An account cannot be removed from its primary group, and the call fails with an error.
    - **groupDn** (required): The DN of the group.
    - **memberDn** (required): The DN of the user or computer.

## Usage notes [active-directory-usage-notes]

* **Paging.** `searchEntries` and `getUserGroups` return one page per call. To get the next page, send the **cursor** from the result with the same inputs.
* **Shifting pages.** Entries added or removed between calls can shift the pages.
* **Paging limit.** Paging stops after the first 10,000 entries. Narrow the filter or the base DN to reach the rest.
* **Referrals.** The connector doesn't follow referrals to other domains. Search those domains through their own domain controllers or the Global Catalog.
* **Secret attributes.** Attributes that hold passwords or other secrets are never requested or returned, even when the service account can read them: `ms-Mcs-AdmPwd`, `msLAPS-Password`, `msLAPS-EncryptedPassword`, `msLAPS-EncryptedPasswordHistory`, `msFVE-RecoveryPassword`, `msFVE-KeyPackage`, `unicodePwd`, `dBCSPwd`, `lmPwdHistory`, `ntPwdHistory`, `supplementalCredentials`, `userPassword`, `userPKCS12` and `msDS-ManagedPassword`. `searchEntries` and `getEntry` list the ones they left out in `redactedAttributes`.
* **Attribute names.** Name attributes by their LDAP display name. An OID is refused. A misspelled attribute name isn't an error. It returns no value, and in a filter it matches nothing.
* **Response size.** A result larger than the {{kib}} response limit (`xpack.actions.maxResponseContentLength`, 1 MB by default) fails with a message to request fewer attributes or a smaller page. A search also stops at the first page it reads that is larger than the limit, including the pages it reads to reach the cursor.

## Service account permissions [active-directory-security]

The connector can only read and change what the service account is allowed to. It has no exclusion list of its own, so the permissions of the service account are the control. Use a dedicated service account that has only the access your actions need. It doesn't need to be a Domain Admin.

- The connection test, `searchEntries`, `getEntry` and `getUserGroups` need read access to the entries they search or read. The test reads the base DN. Reading users, computers and groups needs no extra rights for most attributes, but confidential attributes need explicit read rights.
- `disableUser` and `enableUser` need permission to write the `userAccountControl` attribute of the target accounts.
- `resetPassword` needs the **Reset Password** extended right on the target accounts.
- `unlockAccount` needs permission to write `lockoutTime`, and `forcePasswordChange` needs permission to write `pwdLastSet`, on the target accounts.
- `addToGroup` and `removeFromGroup` need permission to write the `member` attribute of the target groups.
- Every action that changes an entry reads the target first, so the account also needs read access to the targets. For `addToGroup` and `removeFromGroup`, that means the group and the member.

### Limit the service account to specific OUs [active-directory-scope-permissions]

Grant the write permissions only on the organizational units (OUs) that hold the accounts and groups the connector may change, not on the whole domain:

1. Put the accounts and groups that the connector may change in one or more OUs.
2. Grant the permissions on each of those OUs to the service account, or to a group that it belongs to, for the user, computer or group objects below the OU. In Active Directory Users and Computers, turn on **View** → **Advanced Features**, then open the OU's **Properties** → **Security** → **Advanced**. The `dsacls` command does the same from the command line. For example, `dsacls "OU=Staff,DC=example,DC=com" /I:S /G "EXAMPLE\svc-elastic:WP;lockoutTime;user"` lets the account write `lockoutTime` on the user accounts below that OU.

An action on an account or group that the service account has no permission on fails with an error from the domain controller, and nothing is changed.

Active Directory protects privileged accounts and groups, such as the members of Domain Admins, with the AdminSDHolder object. These accounts and groups have `adminCount=1`. They don't inherit permissions from their OU, and Active Directory regularly resets their permissions to those of AdminSDHolder. So a service account that is delegated permissions on an OU can't change them, unless it has permissions on AdminSDHolder itself.

Group membership is the exception to this scoping. `addToGroup` and `removeFromGroup` write the `member` attribute on the group, so the permission that counts is on the group, not on the account that is added or removed. A service account that can write `member` on a group inside a permitted OU can change that group's membership for accounts in any OU, including accounts it can't otherwise change and protected accounts. Withholding write access to an account doesn't protect its group memberships. Grant `member` write access only on groups where that is acceptable, and not on privileged groups.
