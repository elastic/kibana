# Slack app

Connects a deployment to the Elastic app for Slack through the Relay service. It installs and confirms the Slack workspace, binds and unbinds channels, and keeps the `elastic-apps-slack` connector in step with the stored `relay-app-connection` saved object.

A solution turns it on with `registerProvider` in setup. The provider supplies the feature gate, the agents that answer Slack turns, and the credential Relay presents. Without a provider the app reports itself unavailable. Only one provider can register.

Writes are refused outside the default space, because Relay runs every Slack turn in the default space.
