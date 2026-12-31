# @kbn/core-user-profile-browser-hooks

Use [`useCurrentUser`](src/use_current_user.ts) to combine the authenticated user's identity with profile data such as their avatar. In tests, `currentUserMock.createResult()` from `@kbn/core-user-profile-browser-hooks/mocks` supplies a hook result.

## Why this package is separate

The hook reads the [React context](/src/core/packages/user-profile/browser-context/README.md) shared across plugin bundles. The [browser service](/src/core/packages/user-profile/browser/README.md) doesn't need React. Keeping `currentUserMock` here avoids a TypeScript project cycle: the mock needs the hook's result type, and the hook already depends on the service contract.
