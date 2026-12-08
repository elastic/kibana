/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Maps requested model groups (e.g. `eis/openai-gpt-5.4`, `openrouter/openai-gpt-5.4`, or a
// connector id) to the ids of the inference endpoint definitions in a
// `KIBANA_TESTING_INFERENCE_ENDPOINTS` map that satisfy them. Used by `get_fanout_matrix.js` to
// build the connector/per-spec fanout, keeping the matching rule in one place.

const { slugifyId } = require('./slugify_id');

// Keep in sync with `chatCompletionReasoningEfforts` in `@kbn/inference-common`: these scripts run
// as plain Node in CI and cannot import the TypeScript sources.
const REASONING_EFFORT_LEVELS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh'];

const isEisEndpoint = (connector) => connector?.provider === 'elastic';

// The reasoning effort an endpoint definition is created with, if any.
const getConnectorReasoningEffort = (connector) => {
  const effort = connector?.taskTypeConfig?.reasoning?.effort;
  return typeof effort === 'string' ? effort : undefined;
};

// `eis/<model>@high` -> `{ base: 'eis/<model>', reasoningEffort: 'high' }`. A trailing `@...` that
// is not a reasoning effort level stays part of the group.
function parseModelGroup(requestedValue) {
  const at = requestedValue.lastIndexOf('@');
  const suffix = at === -1 ? undefined : requestedValue.slice(at + 1);
  if (!REASONING_EFFORT_LEVELS.includes(suffix)) {
    return { base: requestedValue, reasoningEffort: undefined };
  }
  return { base: requestedValue.slice(0, at), reasoningEffort: suffix };
}

// Whether a connector's model satisfies a group that names no reasoning effort.
function modelMatchesModelGroup(connectorId, connector, requestedValue) {
  if (requestedValue.startsWith('openrouter/') && slugifyId(requestedValue) === connectorId) {
    return true;
  }

  const modelId = connector?.providerConfig?.model_id;
  if (typeof modelId === 'string') {
    if (requestedValue === modelId) return true;
    if (
      isEisEndpoint(connector) &&
      requestedValue.startsWith('eis/') &&
      requestedValue.slice('eis/'.length) === modelId
    ) {
      return true;
    }
  }

  return false;
}

// Whether a single connector satisfies a single requested model group. A group without a
// reasoning effort never selects a reasoning effort variant, and `<group>@<level>` selects only
// the variant created with that level.
function connectorMatchesModelGroup(connectorId, connector, requestedValue) {
  if (requestedValue === connectorId) return true;

  const { base, reasoningEffort } = parseModelGroup(requestedValue);
  if (getConnectorReasoningEffort(connector) !== reasoningEffort) return false;

  return modelMatchesModelGroup(connectorId, connector, base);
}

// `<connectorId>-effort-<level>`: a suffix that survives Buildkite step-key slugification.
const buildReasoningEffortVariantId = (connectorId, reasoningEffort) =>
  `${connectorId}-effort-${reasoningEffort}`;

// Adds one definition per `eis/<model>@<level>` group: a copy of the model's EIS definition with
// its own inference endpoint id and the level in `taskTypeConfig.reasoning.effort`, so the level
// belongs to the endpoint and the fanout and the Playwright config see one project per level.
// Only EIS definitions get variants, so a `<group>@<level>` that matches no EIS model throws.
function addReasoningEffortVariants(connectors, requestedModelGroups) {
  const result = { ...connectors };
  for (const group of requestedModelGroups) {
    const { base, reasoningEffort } = parseModelGroup(group);
    if (reasoningEffort === undefined) continue;

    const matches = Object.entries(connectors).filter(
      ([connectorId, connector]) =>
        isEisEndpoint(connector) &&
        getConnectorReasoningEffort(connector) === undefined &&
        modelMatchesModelGroup(connectorId, connector, base)
    );
    if (matches.length === 0) {
      throw new Error(
        `No EIS model matched "${base}" for the reasoning effort variant "${group}". ` +
          `Reasoning effort variants are available for EIS models only.`
      );
    }

    for (const [connectorId, connector] of matches) {
      result[buildReasoningEffortVariantId(connectorId, reasoningEffort)] = {
        ...connector,
        name: `${connector.name} (${reasoningEffort} reasoning)`,
        inferenceId: `kbn-evals-${slugifyId(connector.providerConfig.model_id)}-effort-${reasoningEffort}`,
        taskTypeConfig: { ...connector.taskTypeConfig, reasoning: { effort: reasoningEffort } },
      };
    }
  }
  return result;
}

// Connector ids from `connectors` that satisfy any of `requestedModelGroups`. An empty request or
// `all` selects every connector (the "run every provisioned model" default).
function selectConnectorIds(connectors, requestedModelGroups) {
  const entries = Object.entries(connectors);
  if (requestedModelGroups.length === 0 || requestedModelGroups.includes('all')) {
    return entries.map(([id]) => id);
  }
  return entries
    .filter(([id, connector]) =>
      requestedModelGroups.some((requested) => connectorMatchesModelGroup(id, connector, requested))
    )
    .map(([id]) => id);
}

// Human-readable list of the models the connectors expose, for "nothing matched" diagnostics.
function describeAvailableModels(connectors) {
  return Object.values(connectors).flatMap((connector) => {
    const modelId = connector?.providerConfig?.model_id;
    if (typeof modelId !== 'string') return [];
    const group = isEisEndpoint(connector) ? `eis/${modelId}` : modelId;
    const reasoningEffort = getConnectorReasoningEffort(connector);
    return [reasoningEffort ? `${group}@${reasoningEffort}` : group];
  });
}

// Parse a comma-separated `EVAL_MODEL_GROUPS` value into a trimmed, non-empty list.
function parseModelGroups(raw) {
  return raw
    ? String(raw)
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean)
    : [];
}

module.exports = {
  addReasoningEffortVariants,
  connectorMatchesModelGroup,
  selectConnectorIds,
  describeAvailableModels,
  parseModelGroup,
  parseModelGroups,
};
