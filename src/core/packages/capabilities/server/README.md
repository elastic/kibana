# @kbn/core-capabilities-server

[Capabilities](/docs/extend/key-concepts/security/feature-privileges.md#control-access-to-ui-elements) are boolean flags that tell the UI which features and actions are available in the current session.

## How feature privileges reach the UI

Feature privileges determine what a user's roles allow in a space. Capabilities are how the UI reflects those choices. For example, a user with read-only access to dashboards can view a dashboard without seeing editing controls.

1. The [Features plugin](/x-pack/platform/plugins/shared/features/server/ui_capabilities_for_features.ts) contributes flags for registered features through a **provider**. These include the `ui` entries in feature privileges, as well as catalogue and management entries.
2. When Core [resolves capabilities](src/resolve_capabilities.ts) for a request, **switchers** can turn flags off. [Security](/x-pack/platform/plugins/shared/security/server/authorization/authorization_service.ts) applies the user's privileges, and [Spaces](/x-pack/platform/plugins/shared/spaces/server/capabilities/capabilities_switcher.ts) accounts for features disabled in the active space.
3. Browser plugins read the result from `coreStart.application.capabilities` to decide which controls to show. Hiding a control does not protect the underlying API. [Enforce access on the server](/docs/extend/key-concepts/security/api-authorization.md).

Registering a provider alone doesn't restrict a flag by role. To tie a plugin's UI flag to feature privileges, declare it in the `ui` list of each privilege that grants it.

See the [contract examples](src/contracts.ts) for registering providers and switchers in `setup` and resolving capabilities in `start`.
