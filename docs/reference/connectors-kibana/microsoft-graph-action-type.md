---
navigation_title: "Microsoft Graph"
type: reference
description: "Investigate and contain compromised Microsoft Entra ID accounts from Kibana."
---

# Microsoft Graph connector (proof of concept)

You can use this connector in **Agent Builder** and **Workflows**.

The connector validates action inputs and builds the Microsoft Graph requests. Workflows decide when to act and who must approve a change. App-only authentication lets a workflow run without a signed-in user.

## Requirements

- A Kibana Enterprise or trial license.
- A Microsoft Entra app registration with a tenant ID, client ID, and either a client secret or a certificate and private key.
- Admin consent for the Microsoft Graph application permissions your workflow needs. The connection test requires `Organization.Read.All`. The example below also requires `User.Read.All`, `User.EnableDisableAccount.All`, and `User.RevokeSessions.All`.

## Example: respond to a compromised account

1. Run `getOrganization` and confirm the tenant ID matches the alert.
2. Use `getUser` to resolve the username to an object ID and record the account's current state.
3. After analyst approval, call `setUserAccountEnabled` with `accountEnabled: false` to block new sign-ins, then `revokeUserSignInSessions` to invalidate refresh tokens.
4. Run `getUser` again to verify the account is disabled. Previously issued access tokens may still work until they expire.
