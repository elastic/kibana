# Elastic apps

Connects a deployment to the Elastic apps (the Elastic app for Slack today) through the Relay service. Each app lives in its own folder under `server/`. The Slack app installs and confirms a workspace, binds and unbinds channels, and keeps the `elastic-apps-slack` connector in step with the stored `relay-app-connection` saved object.

A solution turns the apps on with `registerProvider` in setup. The provider supplies the feature gate, the API privileges the app routes require, the agents that answer turns, and the credential Relay presents. The routes are registered with the provider, so without one they don't exist. Only one provider can register.

Writes are refused outside the default space, because Relay runs every turn in the default space.
