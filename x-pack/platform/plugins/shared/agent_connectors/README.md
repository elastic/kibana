# agentConnectors

Runs requests of agent-based connectors on Elastic Agents, so connectors can reach systems in networks that only allow outbound connections.

A connector runs on Elastic Agent when its config has `agentPolicyId` (spec connectors whose auth type sets `runsOnAgent`). This plugin implements the actions plugin's `AgentConnectorRunner`:

- **Sync:** when the connector is saved, it creates or updates a managed `connector_runner` integration policy (`connector-<connector id>`) in that agent policy. The policy holds the connector's base URL and credentials, stored as Fleet secrets. It is deleted with the connector, or when `agentPolicyId` is removed.
- **Execute:** the connector's HTTP client sends each request, without credentials, as a signed Fleet `INPUT_ACTION` (`input_type: http_action`, action `request`) to an online agent where that integration's unit is healthy. The agent verifies the signature, adds the credentials and makes the request. The response comes back in the action's ack.

It is a separate plugin because the actions plugin can't depend on Fleet.
