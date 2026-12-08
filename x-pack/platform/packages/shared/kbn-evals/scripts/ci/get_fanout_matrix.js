#!/usr/bin/env node
/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Builds the fanout matrix for `run_suite.sh`: one JSON object per line (JSONL) on stdout, each
// `{ connectorId, shardId, specFiles }` (`specFiles` is an array), plus `judge` when the shard pins
// its evaluation connector and `concurrencyGroup` when it runs in one of the suite's named groups.
// `run_suite.sh` reads the fields with `jq`, so there is no positional/tab parsing that could
// mangle an empty shard id.
//
// Weekly (`KBN_EVALS_WEEKLY`) + `specModelGroups[]` with models: for each shard (or one virtual
// batch of `specModelGroups[].files` when there are no shards), each connector matching
// EVAL_MODEL_GROUPS gets only the spec files in that batch that listed it. A spec in a shard with no
// `specModelGroups[]` entry keeps the full weekly list. `specModelGroups[]` and `shards[]` stay
// independent: models vs CI batching.
//
// Otherwise (PR, on-demand, grep, or no `specModelGroups` overrides): every requested connector runs
// every spec, batched by `shards` when present, else the whole suite.

const { parseMaybeBase64Json } = require('./ai_connectors');
const {
  connectorMatchesModelGroup,
  describeAvailableModels,
  parseModelGroups,
  selectConnectorIds,
} = require('./connector_matching');

const isTruthy = (value) => /^(1|true)$/i.test(String(value || '').trim());

const noConnectorMatchError = (groups, connectors) =>
  new Error(
    `No connectors matched EVAL_MODEL_GROUPS="${groups.join(',')}". ` +
      `Available models: ${describeAvailableModels(connectors).join(',')}`
  );

const noRequiredConnectorError = (group, connectors, suiteId) =>
  new Error(
    `No connectors matched requiredModelGroups entry "${group}" of suite "${
      suiteId || 'unknown'
    }". ` + `Available models: ${describeAvailableModels(connectors).join(',')}`
  );

// `requiredModelGroups` fail per group: a required model with no connector would otherwise
// silently drop out of the matrix. Operator-requested groups (EVAL_MODEL_GROUPS) keep the
// list-level rule: partly matched requests run on the connectors that did match, and only a
// request that matched nothing fails.
const assertRequestedConnectors = (
  connectors,
  operatorModelGroups,
  requiredModelGroups,
  suiteId
) => {
  for (const group of requiredModelGroups) {
    if (group === 'all') continue;
    if (selectConnectorIds(connectors, [group]).length === 0) {
      throw noRequiredConnectorError(group, connectors, suiteId);
    }
  }
  if (
    operatorModelGroups.length > 0 &&
    !operatorModelGroups.includes('all') &&
    selectConnectorIds(connectors, operatorModelGroups).length === 0
  ) {
    throw noConnectorMatchError(operatorModelGroups, connectors);
  }
  return selectConnectorIds(connectors, [
    ...new Set([...operatorModelGroups, ...requiredModelGroups]),
  ]);
};

// `specModelGroups[].files` -> `models`, for entries that set a non-empty model list.
const modelsByFileFromSpecs = (specModelGroups) => {
  const modelsByFile = new Map();
  for (const spec of specModelGroups) {
    const files = Array.isArray(spec?.files) ? spec.files : [];
    const models = Array.isArray(spec?.models) ? spec.models : [];
    if (models.length === 0) {
      continue;
    }
    for (const file of files) {
      modelsByFile.set(file, models);
    }
  }
  return modelsByFile;
};

// Resolve every batch file's model list once: its own `specModelGroups` entry, else `fallback`
// (the suite weekly list, or the requested universe when the suite has none). The suite's required
// groups join an override too, so a spec with its own list still runs on the tier models.
const resolveBatchModels = (batches, overrides, fallback, requiredModelGroups) => {
  const modelsByFile = new Map();
  for (const batch of batches) {
    for (const file of Array.isArray(batch.specFiles) ? batch.specFiles : []) {
      const own = overrides.get(file);
      modelsByFile.set(file, own ? [...new Set([...own, ...requiredModelGroups])] : fallback);
    }
  }
  return modelsByFile;
};

const assertListedModelsHaveConnectors = (connectors, groups) => {
  for (const group of groups) {
    if (group === 'all') {
      continue;
    }
    if (selectConnectorIds(connectors, [group]).length === 0) {
      throw new Error(
        `No connector in KIBANA_TESTING_INFERENCE_ENDPOINTS matched model "${group}". ` +
          `Available models: ${describeAvailableModels(connectors).join(',')}`
      );
    }
  }
};

// The suite concurrency group with the lowest limit, or '' when the suite defines none.
const tightestConcurrencyGroup = (concurrencyGroups) => {
  const [tightest] = Object.entries(
    concurrencyGroups && typeof concurrencyGroups === 'object' ? concurrencyGroups : {}
  ).sort(([, left], [, right]) => left - right);
  return tightest ? tightest[0] : '';
};

// A shard's `judge` pins the evaluation connector of its steps; otherwise the suite-wide judge applies.
// A shard's `concurrencyGroup` names the suite group its steps share a concurrency limit in.
// A step that isn't one shard (a grep run, or a suite without shards) can run any spec, so it takes
// the suite's tightest group rather than the suite-wide limit.
const shardConcurrencyGroup = (shard, concurrencyGroups) => {
  const named = typeof shard?.concurrencyGroup === 'string' ? shard.concurrencyGroup.trim() : '';
  if (named) return named;
  if (shard?.id) return '';
  return tightestConcurrencyGroup(concurrencyGroups);
};

const shardFields = (shard, concurrencyGroups) => {
  const judge = typeof shard?.judge === 'string' ? shard.judge.trim() : '';
  const concurrencyGroup = shardConcurrencyGroup(shard, concurrencyGroups);
  return { ...(judge ? { judge } : {}), ...(concurrencyGroup ? { concurrencyGroup } : {}) };
};

// Connector x shard: every requested connector runs every spec file in each shard, or the whole
// suite (one step per connector, empty specFiles) when there are no shards.
function buildConnectorShardMatrix({
  connectors,
  shards,
  requestedModelGroups,
  requiredModelGroups,
  suiteId,
  concurrencyGroups,
}) {
  const connectorIds = assertRequestedConnectors(
    connectors,
    requestedModelGroups,
    requiredModelGroups,
    suiteId
  );
  const effectiveShards = shards.length === 0 ? [{ id: '', specFiles: [] }] : shards;
  const rows = [];
  for (const shard of effectiveShards) {
    const shardId = shard.id || '';
    const specFiles = Array.isArray(shard.specFiles) ? shard.specFiles : [];
    const fields = shardFields(shard, concurrencyGroups);
    for (const connectorId of connectorIds) {
      rows.push({ connectorId, shardId, specFiles, ...fields });
    }
  }
  return rows;
}

/**
 * Resolve the fanout steps for a suite.
 *
 * @param {object} params
 * @param {object} params.connectors           parsed KIBANA_TESTING_INFERENCE_ENDPOINTS map
 * @param {object} params.suiteInfo            get_suite_info.js output (shards, specModelGroups, weeklyEisModelGroups, requiredModelGroups)
 * @param {string[]} params.requestedModelGroups  EVAL_MODEL_GROUPS (the provisioned universe)
 * @param {boolean} params.perSpec            weekly run (`KBN_EVALS_WEEKLY`); apply `specModelGroups` overrides
 * @param {boolean} params.grepOverride       whether EVAL_GREP / EVAL_GREP_INVERT is set
 * @returns {Array<{connectorId: string, shardId: string, specFiles: string[], judge?: string, concurrencyGroup?: string}>}
 */
function buildFanoutMatrix({
  connectors,
  suiteInfo,
  requestedModelGroups,
  perSpec: perSpecFlag,
  grepOverride,
}) {
  const specModelGroups = Array.isArray(suiteInfo.specModelGroups) ? suiteInfo.specModelGroups : [];
  const suiteWeeklyModelGroups = Array.isArray(suiteInfo.weeklyEisModelGroups)
    ? suiteInfo.weeklyEisModelGroups
    : [];
  // `requiredModelGroups` is always unioned into the request; see `assertRequestedConnectors`
  // for the required-group vs operator-request rule.
  const requiredModelGroups = Array.isArray(suiteInfo.requiredModelGroups)
    ? suiteInfo.requiredModelGroups
    : [];
  const configuredShards = Array.isArray(suiteInfo.shards) ? suiteInfo.shards : [];

  const overrides = modelsByFileFromSpecs(specModelGroups);
  const perSpec = perSpecFlag && !grepOverride && overrides.size > 0;

  if (!perSpec) {
    const shards = grepOverride ? [] : configuredShards;
    return buildConnectorShardMatrix({
      connectors,
      shards,
      requestedModelGroups,
      requiredModelGroups,
      suiteId: suiteInfo.id,
      concurrencyGroups: suiteInfo.concurrencyGroups,
    });
  }

  const connectorIds = assertRequestedConnectors(
    connectors,
    requestedModelGroups,
    requiredModelGroups,
    suiteInfo.id
  );
  const batches =
    configuredShards.length > 0
      ? configuredShards
      : [
          {
            id: '',
            specFiles: specModelGroups.flatMap((spec) =>
              Array.isArray(spec?.files) ? spec.files : []
            ),
          },
        ];

  // Required groups join the fallback: their connectors are in `connectorIds`, so a spec without
  // its own model list must still run on them.
  const fallbackModelGroups = [
    ...new Set([
      ...(suiteWeeklyModelGroups.length > 0 ? suiteWeeklyModelGroups : requestedModelGroups),
      ...requiredModelGroups,
    ]),
  ];
  const modelsByFile = resolveBatchModels(
    batches,
    overrides,
    fallbackModelGroups,
    requiredModelGroups
  );
  assertListedModelsHaveConnectors(connectors, [...new Set([...modelsByFile.values()].flat())]);

  const rows = [];
  for (const batch of batches) {
    const shardId = batch.id || '';
    const batchFiles = Array.isArray(batch.specFiles) ? batch.specFiles : [];
    const fields = shardFields(batch, suiteInfo.concurrencyGroups);
    for (const connectorId of connectorIds) {
      const connector = connectors[connectorId];
      const specFiles = batchFiles.filter((file) =>
        modelsByFile
          .get(file)
          .some((group) => connectorMatchesModelGroup(connectorId, connector, group))
      );
      if (specFiles.length > 0) {
        rows.push({ connectorId, shardId, specFiles, ...fields });
      }
    }
  }
  // An empty matrix would make run_suite.sh take its "nothing provisioned" fallback and run the
  // whole suite on the judge connector, which is never what a per-spec run asked for.
  if (rows.length === 0) {
    throw new Error(
      `Per-spec resolution produced no steps for EVAL_MODEL_GROUPS="${requestedModelGroups.join(
        ','
      )}": no spec in evals.suites.json lists any of the requested models`
    );
  }
  return rows;
}

// One JSON object per line (JSONL). `run_suite.sh` reads each field with `jq`, so an empty shardId
// or specFiles array round-trips unambiguously (no tab collapsing).
function formatFanoutMatrix(rows) {
  return rows
    .map(({ connectorId, shardId, specFiles, judge, concurrencyGroup }) =>
      JSON.stringify({
        connectorId,
        shardId: shardId || '',
        specFiles,
        ...(judge ? { judge } : {}),
        ...(concurrencyGroup ? { concurrencyGroup } : {}),
      })
    )
    .join('\n');
}

function main() {
  let suiteInfo = {};
  try {
    const parsed = JSON.parse(process.env.EVAL_SUITE_INFO || '{}');
    if (parsed && typeof parsed === 'object') {
      suiteInfo = parsed;
    }
  } catch {
    // Leave suiteInfo empty; the suite then behaves as unsharded (one step per connector).
  }

  try {
    const rows = buildFanoutMatrix({
      connectors: parseMaybeBase64Json(process.env.KIBANA_TESTING_INFERENCE_ENDPOINTS || ''),
      suiteInfo,
      requestedModelGroups: parseModelGroups(process.env.EVAL_MODEL_GROUPS || ''),
      perSpec: isTruthy(process.env.KBN_EVALS_WEEKLY),
      grepOverride: Boolean(
        (process.env.EVAL_GREP || '').trim() || (process.env.EVAL_GREP_INVERT || '').trim()
      ),
    });
    process.stdout.write(formatFanoutMatrix(rows));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}

if (require.main === module) {
  main();
}

module.exports = { buildFanoutMatrix, formatFanoutMatrix };
