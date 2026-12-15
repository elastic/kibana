---
navigation_title: <CONNECTOR_NAME>
type: reference
applies_to:
  stack: preview X.Y
  serverless: preview
description: Instructions and best practices for creating <CONNECTOR_NAME> in Elastic.
---

% For each new connector, also update the connector TOC at https://github.com/elastic/kibana/blob/main/docs/reference/toc.yml and add a sorted entry in the right group of docs/reference/connectors-kibana/_snippets/data-context-sources-connectors-list.md (or the matching list).
% Rules for connector pages are in docs/AGENTS.md. The navigation_title must equal the connector's name in the Kibana connector list.

# <CONNECTOR_NAME> connector [connector-name-action-type]

Include a short description of the connector type.

% State where the connector is available to match supportedFeatureIds (for example: You can use this connector in **Agent Builder** and **Workflows**.).
% If some actions are not exposed to agents, explain the marker once here and say where they can run. Use _(Not exposed to agents)_ once Workflows is supported (or _(API only)_ / _(not yet available)_ / _(Not exposed to agents)_ when Agent Builder only).

## Prerequisites [connector-name-prerequisites]

% Bullets of things the reader needs before starting, such as the license, the admin role in the third-party service, or network reachability. Do not list steps that the page describes later.

- Prerequisite 1
- Prerequisite 2

## Create connectors in {{kib}} [define-connector-name-type]

You can create connectors in **{{stack-manage-app}}** → **{{connectors-ui}}**.

% Add a screenshot (optional)

% :::{image} ../images/connector-type.png
% :alt: <CONNECTOR_NAME> connector
% :screenshot:
% :::

### Get API credentials [connector-name-api-credentials]

Describe how to get the credentials for this connector in the third-party service, and list the scopes or permissions it needs. Grant only what the actions need.

### Connector configuration [connector-name-connector-configuration]

<CONNECTOR_NAME> connectors have the following configuration properties:

% List of user-facing connector configurations. Use the labels from the Create connector flyout form verbatim. This should align with the fields available in the Create connector flyout form for this connector type. To include these configuration details in the API documentation, add appropriate files in x-pack/platform/plugins/shared/actions/docs/openapi/components/schemas/ and reference them from oas_docs/overlays/connectors.overlays.yaml

Property1
:   A short description of this property.

Property2
:   A short description of this property. This can be specified in `this specific format`.

% Add preconfigured settings for this connector type in [alerting-settings.yml](https://github.com/elastic/kibana/edit/main/docs/reference/configuration-reference/alerting-settings.yml) and an example in [pre-configured-connectors.md](https://github.com/elastic/kibana/edit/main/docs/reference/connectors-kibana/pre-configured-connectors.md).

### Connector networking configuration [connector-name-connector-networking-configuration]

% Describe the proxy, TLS and custom host settings that apply to this connector, or link to them.

### Test connectors [connector-name-connector-test]

% Say what the test verifies (for example, that the credentials can reach the API) and that it can be skipped.

## Connector actions [connector-name-connector-actions]

% One entry per action. State the outcome, how it can fail and how to undo it. Do not describe how the request is built. Mark actions that agents cannot call with _(Not exposed to agents)_ (or _(API only)_ / _(not yet available)_ for Agent Builder-only connectors).

Action1
:   A short description of what this action does and returns. This can be specified in `this specific format`.

Action2
:   A short description of what this action does and returns.

% Provide additional configuration details here.
