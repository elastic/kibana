# Elastic apps

Connects a deployment to the Elastic apps (the Elastic app for Slack today) through the Relay service. Each app lives in its own folder under `server/`. The Slack app installs and confirms a workspace, binds and unbinds channels, and keeps the `elastic-apps-slack` connector in step with the stored `relay-app-connection` saved object.

A solution turns the apps on with `registerProvider` in setup. The provider supplies the solution's own API privileges the app routes require, the agents that answer turns, the credential Relay presents, and optionally a feature gate on top of Agent Builder and the Relay client. Only the running solution's provider is used: the serverless project type, or Observability on stateful Kibana. Providers for other solutions are ignored. The routes are registered with that provider, so without one they don't exist.

Writes are refused outside the default space, because Relay runs every turn in the default space.
