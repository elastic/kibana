# @kbn/core-capabilities-browser

[Capabilities](/docs/extend/key-concepts/security/feature-privileges.md#control-access-to-ui-elements) are boolean flags that tell the UI which features and actions are available in the current session.

Core's private [CapabilitiesService](src/capabilities_service.tsx) fetches the [flags resolved for the current user and space](/src/core/packages/capabilities/server/README.md#how-feature-privileges-reach-the-ui). Plugins read `coreStart.application.capabilities` to decide which controls to show, not to enforce access.
