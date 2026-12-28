# @kbn/core-user-profile-browser

Browser plugins use [`coreStart.userProfile`](src/service.ts) to read and update personal data such as an avatar or display preferences. `getCurrent()` returns user information by default. Pass `dataPath` to request the profile data your UI needs.

## When is a change saved?

The [Security client](/x-pack/platform/plugins/shared/security/public/account_management/user_profile/user_profile_api_client.ts) updates `getUserProfile$()` optimistically and restores the previous value if the write fails. Wait for the write promise or listen to `getDataUpdates$()` if you need to act only after persistence. By then the client has cleared its cache of `getCurrent` requests.

Use `getEnabled$()` to decide whether to offer profile controls. Anonymous users don't have a profile. Only Security should register a delegate during `setup`. At `start`, [Core](src/user_profile_service.ts) uses that delegate or a [fallback](src/utils/default_implementation.ts) that reports profiles as disabled and doesn't persist writes.
