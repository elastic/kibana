/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const { buildFanoutMatrix, formatFanoutMatrix } = require('./get_fanout_matrix');

const CONNECTORS = {
  'eis-a': { provider: 'elastic', providerConfig: { model_id: 'a' } },
  'eis-b': { provider: 'elastic', providerConfig: { model_id: 'b' } },
  'eis-c': { provider: 'elastic', providerConfig: { model_id: 'c' } },
};

const DISCOVERY = 'evals/discovery/discovery.spec.ts';
const QUERY_GEN = 'evals/ki_query_generation/ki_query_generation.spec.ts';
const EXTRACTION = 'evals/ki_feature_extraction/ki_feature_extraction.spec.ts';
const OTHER = 'evals/other/other.spec.ts';

const SHARDED_SUITE = {
  shards: [{ id: 's1', specFiles: [DISCOVERY, QUERY_GEN] }],
  specModelGroups: [
    { files: [DISCOVERY], models: ['eis/a', 'eis/b'] },
    { files: [QUERY_GEN], models: ['eis/a', 'eis/c'] },
  ],
  weeklyEisModelGroups: ['eis/a', 'eis/b', 'eis/c'],
};

const run = (overrides) =>
  buildFanoutMatrix({
    connectors: CONNECTORS,
    suiteInfo: SHARDED_SUITE,
    requestedModelGroups: ['eis/a', 'eis/b', 'eis/c'],
    perSpec: true,
    grepOverride: false,
    ...overrides,
  });

describe('buildFanoutMatrix - weekly per-spec filter loop', () => {
  it('runs each spec only against the connectors its model list resolves to', () => {
    expect(run()).toEqual([
      { connectorId: 'eis-a', shardId: 's1', specFiles: [DISCOVERY, QUERY_GEN] },
      { connectorId: 'eis-b', shardId: 's1', specFiles: [DISCOVERY] },
      { connectorId: 'eis-c', shardId: 's1', specFiles: [QUERY_GEN] },
    ]);
  });

  it('uses the full weekly list for a shard spec with no specModelGroups[] entry', () => {
    const rows = buildFanoutMatrix({
      connectors: CONNECTORS,
      suiteInfo: {
        shards: [{ id: 's2', specFiles: [OTHER] }],
        specModelGroups: [{ files: [DISCOVERY], models: ['eis/a'] }],
        weeklyEisModelGroups: ['eis/a', 'eis/b', 'eis/c'],
      },
      requestedModelGroups: ['eis/a', 'eis/b', 'eis/c'],
      perSpec: true,
      grepOverride: false,
    });

    expect(rows).toEqual([
      { connectorId: 'eis-a', shardId: 's2', specFiles: [OTHER] },
      { connectorId: 'eis-b', shardId: 's2', specFiles: [OTHER] },
      { connectorId: 'eis-c', shardId: 's2', specFiles: [OTHER] },
    ]);
  });

  it('ignores a specModelGroups[] file that is not in any shard when shards exist', () => {
    const rows = buildFanoutMatrix({
      connectors: CONNECTORS,
      suiteInfo: {
        shards: [{ id: 's1', specFiles: [QUERY_GEN] }],
        specModelGroups: [
          { files: [DISCOVERY], models: ['eis/b'] },
          { files: [QUERY_GEN], models: ['eis/a'] },
        ],
        weeklyEisModelGroups: ['eis/a', 'eis/b', 'eis/c'],
      },
      requestedModelGroups: ['eis/a', 'eis/b', 'eis/c'],
      perSpec: true,
      grepOverride: false,
    });

    expect(rows).toEqual([{ connectorId: 'eis-a', shardId: 's1', specFiles: [QUERY_GEN] }]);
  });

  it('falls back to the requested universe when a shard spec has neither override nor weekly list', () => {
    const rows = buildFanoutMatrix({
      connectors: CONNECTORS,
      suiteInfo: {
        shards: [{ id: 's1', specFiles: [DISCOVERY, QUERY_GEN] }],
        specModelGroups: [{ files: [DISCOVERY], models: ['eis/a'] }],
      },
      requestedModelGroups: ['eis/a', 'eis/b'],
      perSpec: true,
      grepOverride: false,
    });

    expect(rows).toEqual([
      { connectorId: 'eis-a', shardId: 's1', specFiles: [DISCOVERY, QUERY_GEN] },
      { connectorId: 'eis-b', shardId: 's1', specFiles: [QUERY_GEN] },
    ]);
  });

  it('runs a spec with no specModelGroups[] entry on a required-only connector', () => {
    const rows = buildFanoutMatrix({
      connectors: CONNECTORS,
      suiteInfo: {
        shards: [{ id: 's2', specFiles: [OTHER] }],
        specModelGroups: [{ files: [DISCOVERY], models: ['eis/a'] }],
        weeklyEisModelGroups: ['eis/a'],
        requiredModelGroups: ['eis/c'],
      },
      requestedModelGroups: ['eis/a'],
      perSpec: true,
      grepOverride: false,
    });

    expect(rows).toEqual([
      { connectorId: 'eis-a', shardId: 's2', specFiles: [OTHER] },
      { connectorId: 'eis-c', shardId: 's2', specFiles: [OTHER] },
    ]);
  });

  it('runs a spec with its own model list on the required connectors too, without duplicates', () => {
    const rows = buildFanoutMatrix({
      connectors: CONNECTORS,
      suiteInfo: {
        shards: [{ id: 's1', specFiles: [DISCOVERY, OTHER] }],
        specModelGroups: [
          { files: [DISCOVERY], models: ['eis/a'] },
          { files: [OTHER], models: ['eis/a', 'eis/c'] },
        ],
        weeklyEisModelGroups: ['eis/a'],
        requiredModelGroups: ['eis/c'],
      },
      requestedModelGroups: ['eis/a'],
      perSpec: true,
      grepOverride: false,
    });

    expect(rows).toEqual([
      { connectorId: 'eis-a', shardId: 's1', specFiles: [DISCOVERY, OTHER] },
      { connectorId: 'eis-c', shardId: 's1', specFiles: [DISCOVERY, OTHER] },
    ]);
  });

  it('keeps shards as batching boundaries', () => {
    const rows = buildFanoutMatrix({
      connectors: CONNECTORS,
      suiteInfo: {
        shards: [
          { id: 'sh1', specFiles: [DISCOVERY, QUERY_GEN] },
          { id: 'sh2', specFiles: [EXTRACTION] },
        ],
        specModelGroups: [
          { files: [DISCOVERY], models: ['eis/a', 'eis/b'] },
          { files: [QUERY_GEN], models: ['eis/a', 'eis/c'] },
          { files: [EXTRACTION], models: ['eis/b', 'eis/c'] },
        ],
        weeklyEisModelGroups: ['eis/a', 'eis/b', 'eis/c'],
      },
      requestedModelGroups: ['eis/a', 'eis/b', 'eis/c'],
      perSpec: true,
      grepOverride: false,
    });

    expect(rows).toEqual([
      { connectorId: 'eis-a', shardId: 'sh1', specFiles: [DISCOVERY, QUERY_GEN] },
      { connectorId: 'eis-b', shardId: 'sh1', specFiles: [DISCOVERY] },
      { connectorId: 'eis-c', shardId: 'sh1', specFiles: [QUERY_GEN] },
      { connectorId: 'eis-b', shardId: 'sh2', specFiles: [EXTRACTION] },
      { connectorId: 'eis-c', shardId: 'sh2', specFiles: [EXTRACTION] },
    ]);
  });

  it('uses specModelGroups[].files as one virtual batch when there are no shards', () => {
    const GROK = 'evals/pattern_extraction/grok_pattern_extraction.spec.ts';
    const DISSECT = 'evals/pattern_extraction/dissect_pattern_extraction.spec.ts';
    const PARTITIONING = 'evals/partitioning/partitioning.spec.ts';

    const rows = buildFanoutMatrix({
      connectors: CONNECTORS,
      suiteInfo: {
        specModelGroups: [{ files: [GROK, DISSECT], models: ['eis/a'] }, { files: [PARTITIONING] }],
        weeklyEisModelGroups: ['eis/a', 'eis/b'],
      },
      requestedModelGroups: ['eis/a', 'eis/b'],
      perSpec: true,
      grepOverride: false,
    });

    expect(rows).toEqual([
      { connectorId: 'eis-a', shardId: '', specFiles: [GROK, DISSECT, PARTITIONING] },
      { connectorId: 'eis-b', shardId: '', specFiles: [PARTITIONING] },
    ]);
  });
});

describe('buildFanoutMatrix - fail-fast', () => {
  it('throws when a listed spec model matches no connector', () => {
    expect(() =>
      buildFanoutMatrix({
        connectors: CONNECTORS,
        suiteInfo: {
          shards: [{ id: 's1', specFiles: [DISCOVERY, QUERY_GEN] }],
          specModelGroups: [
            { files: [DISCOVERY], models: ['eis/a'] },
            { files: [QUERY_GEN], models: ['eis/not-provisioned'] },
          ],
          weeklyEisModelGroups: ['eis/a', 'eis/b', 'eis/c'],
        },
        requestedModelGroups: ['eis/a', 'eis/b', 'eis/c'],
        perSpec: true,
        grepOverride: false,
      })
    ).toThrow(/eis\/not-provisioned/);
  });

  it('throws when EVAL_MODEL_GROUPS matches no connector', () => {
    expect(() =>
      buildFanoutMatrix({
        connectors: CONNECTORS,
        suiteInfo: {},
        requestedModelGroups: ['eis/does-not-exist'],
        perSpec: false,
        grepOverride: false,
      })
    ).toThrow(/does-not-exist/);
  });

  it('throws when a required group unions in a model with no connector, even though another requested model matched', () => {
    expect(() =>
      buildFanoutMatrix({
        connectors: CONNECTORS,
        suiteInfo: {
          requiredModelGroups: ['eis/not-provisioned'],
        },
        requestedModelGroups: ['eis/a'],
        perSpec: false,
        grepOverride: false,
      })
    ).toThrow(/not-provisioned/);
  });

  it('names requiredModelGroups and the suite when a required group has no connector', () => {
    const build = () =>
      buildFanoutMatrix({
        connectors: CONNECTORS,
        suiteInfo: { id: 'tier-suite', requiredModelGroups: ['eis/not-provisioned'] },
        requestedModelGroups: ['eis/a'],
        perSpec: false,
        grepOverride: false,
      });

    expect(build).toThrow(/requiredModelGroups entry "eis\/not-provisioned" of suite "tier-suite"/);
    expect(build).not.toThrow(/EVAL_MODEL_GROUPS/);
  });

  it('throws naming the operator groups when they match no connector, even though a required group matches', () => {
    const build = () =>
      buildFanoutMatrix({
        connectors: CONNECTORS,
        suiteInfo: { requiredModelGroups: ['eis/a'] },
        requestedModelGroups: ['eis/typo-one', 'eis/typo-two'],
        perSpec: false,
        grepOverride: false,
      });

    expect(build).toThrow(/EVAL_MODEL_GROUPS="eis\/typo-one,eis\/typo-two"/);
  });

  it('runs the matched connectors when only part of an operator-requested list is provisioned', () => {
    const rows = buildFanoutMatrix({
      connectors: CONNECTORS,
      suiteInfo: {},
      requestedModelGroups: ['eis/a', 'eis/not-provisioned'],
      perSpec: false,
      grepOverride: false,
    });

    expect(rows).toEqual([{ connectorId: 'eis-a', shardId: '', specFiles: [] }]);
  });

  it('runs the matched connectors for a partly provisioned operator list in a weekly per-spec run', () => {
    const rows = run({
      requestedModelGroups: ['eis/a', 'eis/not-provisioned'],
      suiteInfo: {
        ...SHARDED_SUITE,
        weeklyEisModelGroups: ['eis/a'],
        specModelGroups: [{ files: [DISCOVERY, QUERY_GEN], models: ['eis/a'] }],
      },
    });

    expect(rows).toEqual([
      { connectorId: 'eis-a', shardId: 's1', specFiles: [DISCOVERY, QUERY_GEN] },
    ]);
  });

  it('throws for a missing required group in a weekly per-spec run', () => {
    expect(() =>
      run({
        suiteInfo: { ...SHARDED_SUITE, requiredModelGroups: ['eis/not-provisioned'] },
      })
    ).toThrow(/not-provisioned/);
  });

  it('throws when per-spec resolution leaves no step for the requested models', () => {
    expect(() =>
      run({
        requestedModelGroups: ['eis/b'],
        suiteInfo: {
          ...SHARDED_SUITE,
          specModelGroups: [
            { files: [DISCOVERY], models: ['eis/a'] },
            { files: [QUERY_GEN], models: ['eis/a', 'eis/c'] },
          ],
        },
      })
    ).toThrow(
      'Per-spec resolution produced no steps for EVAL_MODEL_GROUPS="eis/b": no spec in evals.suites.json lists any of the requested models'
    );
  });
});

describe('buildFanoutMatrix - override / no-config parity', () => {
  it('runs every requested connector against every spec when not weekly (PR / on-demand)', () => {
    expect(run({ perSpec: false })).toEqual([
      { connectorId: 'eis-a', shardId: 's1', specFiles: [DISCOVERY, QUERY_GEN] },
      { connectorId: 'eis-b', shardId: 's1', specFiles: [DISCOVERY, QUERY_GEN] },
      { connectorId: 'eis-c', shardId: 's1', specFiles: [DISCOVERY, QUERY_GEN] },
    ]);
  });

  it('unions requiredModelGroups into the request so tier coverage survives a one-model ask', () => {
    // On-demand runs pass EVAL_MODEL_GROUPS straight here (no eval_pipeline.ts label resolution),
    // so this is the only place the "always include the AZ tier models" guarantee holds for them.
    const rows = buildFanoutMatrix({
      connectors: CONNECTORS,
      suiteInfo: {
        shards: [{ id: 's1', specFiles: [DISCOVERY] }],
        requiredModelGroups: ['eis/a', 'eis/c'],
      },
      requestedModelGroups: ['eis/b'],
      perSpec: false,
      grepOverride: false,
    });

    expect(rows).toEqual([
      { connectorId: 'eis-a', shardId: 's1', specFiles: [DISCOVERY] },
      { connectorId: 'eis-b', shardId: 's1', specFiles: [DISCOVERY] },
      { connectorId: 'eis-c', shardId: 's1', specFiles: [DISCOVERY] },
    ]);
  });

  it('runs the required tier models alone when EVAL_MODEL_GROUPS is empty', () => {
    const rows = buildFanoutMatrix({
      connectors: CONNECTORS,
      suiteInfo: { requiredModelGroups: ['eis/a', 'eis/c'] },
      requestedModelGroups: [],
      perSpec: false,
      grepOverride: false,
    });

    expect(rows).toEqual([
      { connectorId: 'eis-a', shardId: '', specFiles: [] },
      { connectorId: 'eis-c', shardId: '', specFiles: [] },
    ]);
  });

  it('uses the plain connector x shard fanout for a sharded suite with no model overrides', () => {
    const rows = buildFanoutMatrix({
      connectors: CONNECTORS,
      suiteInfo: { shards: [{ id: 's1', specFiles: [DISCOVERY] }], specModelGroups: [] },
      requestedModelGroups: ['eis/a', 'eis/b'],
      perSpec: true,
      grepOverride: false,
    });

    expect(rows).toEqual([
      { connectorId: 'eis-a', shardId: 's1', specFiles: [DISCOVERY] },
      { connectorId: 'eis-b', shardId: 's1', specFiles: [DISCOVERY] },
    ]);
  });

  it('emits one unsharded step per connector for a suite without shards', () => {
    const rows = buildFanoutMatrix({
      connectors: CONNECTORS,
      suiteInfo: {},
      requestedModelGroups: ['eis/a', 'eis/b'],
      perSpec: true,
      grepOverride: false,
    });

    expect(rows).toEqual([
      { connectorId: 'eis-a', shardId: '', specFiles: [] },
      { connectorId: 'eis-b', shardId: '', specFiles: [] },
    ]);
  });

  it('disables shards and per-spec resolution under a manual grep override', () => {
    expect(run({ grepOverride: true })).toEqual([
      { connectorId: 'eis-a', shardId: '', specFiles: [] },
      { connectorId: 'eis-b', shardId: '', specFiles: [] },
      { connectorId: 'eis-c', shardId: '', specFiles: [] },
    ]);
  });

  it("carries a shard's judge onto each of its steps, PR and weekly", () => {
    const suiteInfo = {
      shards: [
        { id: 's1', specFiles: [DISCOVERY] },
        { id: 's2', specFiles: [QUERY_GEN], judge: 'eis-c' },
      ],
      specModelGroups: [{ files: [QUERY_GEN], models: ['eis/a'] }],
      weeklyEisModelGroups: ['eis/a', 'eis/b'],
    };
    const build = (perSpec) =>
      buildFanoutMatrix({
        connectors: CONNECTORS,
        suiteInfo,
        requestedModelGroups: ['eis/a', 'eis/b'],
        perSpec,
        grepOverride: false,
      });

    expect(build(false)).toEqual([
      { connectorId: 'eis-a', shardId: 's1', specFiles: [DISCOVERY] },
      { connectorId: 'eis-b', shardId: 's1', specFiles: [DISCOVERY] },
      { connectorId: 'eis-a', shardId: 's2', specFiles: [QUERY_GEN], judge: 'eis-c' },
      { connectorId: 'eis-b', shardId: 's2', specFiles: [QUERY_GEN], judge: 'eis-c' },
    ]);
    expect(build(true)).toEqual([
      { connectorId: 'eis-a', shardId: 's1', specFiles: [DISCOVERY] },
      { connectorId: 'eis-b', shardId: 's1', specFiles: [DISCOVERY] },
      { connectorId: 'eis-a', shardId: 's2', specFiles: [QUERY_GEN], judge: 'eis-c' },
    ]);
  });

  it("carries a shard's concurrency group onto each of its steps, PR and weekly", () => {
    const suiteInfo = {
      shards: [
        { id: 's1', specFiles: [DISCOVERY], concurrencyGroup: 'heavy' },
        { id: 's2', specFiles: [QUERY_GEN] },
      ],
      specModelGroups: [{ files: [DISCOVERY], models: ['eis/a'] }],
      weeklyEisModelGroups: ['eis/a'],
    };
    const build = (perSpec) =>
      buildFanoutMatrix({
        connectors: CONNECTORS,
        suiteInfo,
        requestedModelGroups: ['eis/a'],
        perSpec,
        grepOverride: false,
      });

    const expected = [
      { connectorId: 'eis-a', shardId: 's1', specFiles: [DISCOVERY], concurrencyGroup: 'heavy' },
      { connectorId: 'eis-a', shardId: 's2', specFiles: [QUERY_GEN] },
    ];
    expect(build(false)).toEqual(expected);
    expect(build(true)).toEqual(expected);
    expect(
      formatFanoutMatrix(expected)
        .split('\n')
        .map((line) => JSON.parse(line))
    ).toEqual(expected);
  });

  it("puts a step that isn't one shard in the suite's tightest concurrency group", () => {
    const suiteInfo = {
      shards: [{ id: 's1', specFiles: [DISCOVERY], concurrencyGroup: 'heavy' }],
      concurrencyGroups: { light: 6, heavy: 2 },
    };

    expect(
      buildFanoutMatrix({
        connectors: CONNECTORS,
        suiteInfo,
        requestedModelGroups: ['eis/a'],
        perSpec: false,
        grepOverride: true,
      })
    ).toEqual([{ connectorId: 'eis-a', shardId: '', specFiles: [], concurrencyGroup: 'heavy' }]);
    expect(
      buildFanoutMatrix({
        connectors: CONNECTORS,
        suiteInfo: {},
        requestedModelGroups: ['eis/a'],
        perSpec: false,
        grepOverride: true,
      })
    ).toEqual([{ connectorId: 'eis-a', shardId: '', specFiles: [] }]);
  });

  it('selects every provisioned connector for an "all" request', () => {
    const rows = buildFanoutMatrix({
      connectors: CONNECTORS,
      suiteInfo: {},
      requestedModelGroups: ['all'],
      perSpec: false,
      grepOverride: false,
    });
    expect(rows.map((r) => r.connectorId)).toEqual(['eis-a', 'eis-b', 'eis-c']);
  });
});

describe('formatFanoutMatrix', () => {
  it('serializes rows as one JSON object per line (JSONL)', () => {
    expect(formatFanoutMatrix(run())).toBe(
      [
        JSON.stringify({ connectorId: 'eis-a', shardId: 's1', specFiles: [DISCOVERY, QUERY_GEN] }),
        JSON.stringify({ connectorId: 'eis-b', shardId: 's1', specFiles: [DISCOVERY] }),
        JSON.stringify({ connectorId: 'eis-c', shardId: 's1', specFiles: [QUERY_GEN] }),
      ].join('\n')
    );
  });

  it('keeps an empty shard id and spec list unambiguous (no tab collapsing)', () => {
    const rows = [{ connectorId: 'eis-a', shardId: '', specFiles: [] }];
    const line = formatFanoutMatrix(rows);

    expect(line).toBe('{"connectorId":"eis-a","shardId":"","specFiles":[]}');
    // The JSONL round-trips through the same fields run_suite.sh reads with jq.
    expect(JSON.parse(line)).toEqual({ connectorId: 'eis-a', shardId: '', specFiles: [] });
  });

  it('writes judge only for a row that has one', () => {
    const rows = [
      { connectorId: 'eis-a', shardId: 's1', specFiles: [DISCOVERY], judge: 'eis-c' },
      { connectorId: 'eis-b', shardId: 's2', specFiles: [QUERY_GEN] },
    ];

    expect(
      formatFanoutMatrix(rows)
        .split('\n')
        .map((line) => JSON.parse(line))
    ).toEqual(rows);
  });
});
