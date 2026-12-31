# @kbn/core-capabilities-common

[Capabilities](/docs/extend/key-concepts/security/feature-privileges.md#control-access-to-ui-elements) are boolean flags that tell the UI which features and actions are available in the current session.

Browser and server code share the [Capabilities type](src/capabilities.ts). See [how feature privileges reach the UI](/src/core/packages/capabilities/server/README.md#how-feature-privileges-reach-the-ui) for how Core, Security and Spaces determine these flags.
