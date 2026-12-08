/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { execFileSync } from 'child_process';
import Fs from 'fs';
import Path from 'path';
import { parse as parseYaml } from 'yaml';
import type { EvalsSuiteMetadataEntry } from './eval_pipeline.ts';
import { matchesDecisionPaths } from './evals_gate_rules.ts';

// Reads the real config, unlike `eval_pipeline.test.ts` which mocks `fs` with a fixture. These
// mistakes are only reachable by hand-editing the file, so a PR-time check is the cheapest guard.
const suites = (
  JSON.parse(Fs.readFileSync(Path.join(__dirname, 'evals.suites.json'), 'utf-8')) as {
    suites: EvalsSuiteMetadataEntry[];
  }
).suites;

const TIER_FEATURE_IDS = ['alertzero_efficient', 'alertzero_balanced'];

/** Every list of steps nested under a step, per the kbn-workflows step schema. */
const nestedStepLists = (step: Record<string, any>): Array<Array<Record<string, any>>> => {
  const lists: unknown[] = [
    step.steps,
    step.else,
    step.default,
    step['on-failure']?.fallback,
    step['iteration-on-failure']?.fallback,
    ...(Array.isArray(step.cases) ? step.cases.map((branch: any) => branch?.steps) : []),
    ...(Array.isArray(step.branches) ? step.branches.map((branch: any) => branch?.steps) : []),
  ];
  return lists.filter((list): list is Array<Record<string, any>> => Array.isArray(list));
};

const asList = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((id): id is string => typeof id === 'string')
    : typeof value === 'string'
      ? [value]
      : [];

/** Feature ids a step resolves its model from, in order: `with.feature_id`, then `connector-id-by-feature`; each is a string or a list. */
const stepFeatureIds = (step: Record<string, any>): string[] => [
  ...asList(step.with?.feature_id),
  ...asList(step['connector-id-by-feature']),
];

/** The first step named `name`, descending into every nested step container. */
const findStepByName = (
  steps: Array<Record<string, any>>,
  name: string
): Record<string, any> | undefined => {
  for (const step of steps) {
    if (step.name === name) return step;
    const nested = nestedStepLists(step)
      .map((list) => findStepByName(list, name))
      .find((found) => found !== undefined);
    if (nested) return nested;
  }
  return undefined;
};

/** Tier feature ids used by a step list, descending into every nested step container. */
const findTierFeatureUses = (
  steps: Array<Record<string, any>>
): Array<{ stepName: string; featureId: string }> =>
  steps.flatMap((step) => [
    ...stepFeatureIds(step)
      .filter((featureId) => TIER_FEATURE_IDS.includes(featureId))
      .map((featureId) => ({ stepName: String(step.name ?? '?'), featureId })),
    ...nestedStepLists(step).flatMap(findTierFeatureUses),
  ]);

describe('findTierFeatureUses', () => {
  const tier = (name: string) => ({
    name,
    type: 'ai.agent',
    'connector-id-by-feature': ['alertzero_balanced'],
  });

  it.each([
    ['steps', (inner: Record<string, any>) => ({ name: 'outer', steps: [inner] })],
    ['else', (inner: Record<string, any>) => ({ name: 'outer', else: [inner] })],
    ['default', (inner: Record<string, any>) => ({ name: 'outer', default: [inner] })],
    [
      'on-failure.fallback',
      (inner: Record<string, any>) => ({ name: 'outer', 'on-failure': { fallback: [inner] } }),
    ],
    [
      'iteration-on-failure.fallback',
      (inner: Record<string, any>) => ({
        name: 'outer',
        'iteration-on-failure': { fallback: [inner] },
      }),
    ],
    [
      'cases[].steps',
      (inner: Record<string, any>) => ({ name: 'outer', cases: [{ match: 1, steps: [inner] }] }),
    ],
    [
      'branches[].steps',
      (inner: Record<string, any>) => ({
        name: 'outer',
        branches: [{ name: 'a', steps: [inner] }],
      }),
    ],
  ])('finds a tier feature nested under %s', (_container, wrap) => {
    expect(findTierFeatureUses([wrap(tier('inner'))])).toEqual([
      { stepName: 'inner', featureId: 'alertzero_balanced' },
    ]);
  });

  it('finds a tier feature written as a single string', () => {
    expect(
      findTierFeatureUses([
        { name: 'one-line', type: 'ai.agent', 'connector-id-by-feature': 'alertzero_balanced' },
      ])
    ).toEqual([{ stepName: 'one-line', featureId: 'alertzero_balanced' }]);
  });

  it('reads feature_id and connector-id-by-feature on the same step', () => {
    expect(
      findTierFeatureUses([
        {
          name: 'both',
          with: { feature_id: ['alertzero_frontier'] },
          'connector-id-by-feature': ['alertzero_efficient'],
        },
      ])
    ).toEqual([{ stepName: 'both', featureId: 'alertzero_efficient' }]);
  });

  it('ignores the frontier feature', () => {
    expect(
      findTierFeatureUses([
        { name: 'ok', 'connector-id-by-feature': ['alertzero_frontier'], steps: [] },
      ])
    ).toEqual([]);
  });
});

const shardedSuites = suites.filter((suite) => (suite.shards?.length ?? 0) > 0);

// `run_suite.sh` lowercases the id and rewrites every other character to `-` to build the step key,
// so ids outside this set are not distinct from each other once keyed. Requiring the safe form up
// front keeps the id and the key identical, with no transform to reason about.
const STEP_KEY_SAFE_ID = /^[a-z0-9]+(?:[_-][a-z0-9]+)*$/;

// A shard split across agents, `<base>-<index>-of-<count>`: every slice runs the same spec files
// and the suite picks its part of the examples from the id.
const SLICE_SHARD_ID = /^(.+)-(\d+)-of-(\d+)$/;

const isOneShardSliced = (shardIds: string[]): boolean => {
  const bases = new Set(shardIds.map((id) => SLICE_SHARD_ID.exec(id)?.[1]));
  return bases.size === 1 && !bases.has(undefined);
};

describe('evals.suites.json shards', () => {
  it('gives every shard an id that survives step-key slugification, unique within its suite', () => {
    const problems: string[] = [];

    for (const { id: suiteId, shards = [] } of shardedSuites) {
      const seen = new Set<string>();

      shards.forEach((shard, index) => {
        const shardId = shard.id?.trim();
        if (!shardId) {
          // An empty id leaves the step key unsuffixed, so two of them collide and Buildkite
          // rejects the whole fanout upload.
          problems.push(`${suiteId}: shard at index ${index} has no id`);
          return;
        }
        if (!STEP_KEY_SAFE_ID.test(shardId)) {
          // e.g. `feature/a` and `feature-a` both key as `feature-a`, colliding the step keys and
          // merging the two shards' failure-log metadata.
          problems.push(`${suiteId}: shard id "${shardId}" is not lowercase [a-z0-9_-]`);
        }
        if (seen.has(shardId)) {
          problems.push(`${suiteId}: duplicate shard id "${shardId}"`);
        }
        seen.add(shardId);
      });
    }

    expect(problems).toEqual([]);
  });

  it('gives every shard at least one spec file to run', () => {
    const problems = shardedSuites.flatMap(({ id: suiteId, shards = [] }) =>
      shards
        // A shard with no spec files runs the whole suite, overlapping every other shard.
        .filter((shard) => !shard.specFiles?.length)
        .map((shard) => `${suiteId}: shard "${shard.id}" lists no specFiles`)
    );

    expect(problems).toEqual([]);
  });

  it('keeps spec file paths safe to interpolate into the fanout pipeline', () => {
    // The paths are space-joined into one env var and re-split by the fanout step, then written
    // into a double-quoted YAML scalar that Buildkite interpolates. Whitespace would split one path
    // into two; `\` and `"` would break the scalar; `$` would be substituted away.
    const problems = shardedSuites.flatMap(({ id: suiteId, shards = [] }) =>
      shards.flatMap((shard) =>
        (shard.specFiles ?? [])
          .filter((specFile) => !/^[\w./-]+\.spec\.ts$/.test(specFile))
          .map((specFile) => `${suiteId}: shard "${shard.id}" has unsafe specFile "${specFile}"`)
      )
    );

    expect(problems).toEqual([]);
  });

  it('never lists the same spec file in two shards of a suite, except slices of one shard', () => {
    const problems = shardedSuites.flatMap(({ id: suiteId, shards = [] }) => {
      const owners = new Map<string, string[]>();

      for (const shard of shards) {
        for (const specFile of shard.specFiles ?? []) {
          owners.set(specFile, [...(owners.get(specFile) ?? []), shard.id]);
        }
      }

      return [...owners]
        .filter(([, shardIds]) => shardIds.length > 1 && !isOneShardSliced(shardIds))
        .map(([specFile, shardIds]) => `${suiteId}: "${specFile}" is in [${shardIds.join(', ')}]`);
    });

    expect(problems).toEqual([]);
  });

  it('gives fanoutConcurrency and shardStepTimeoutInMinutes a positive integer when set', () => {
    // run_suite.sh writes them into the fanout YAML as is, so a bad value only fails at upload.
    const problems = suites.flatMap((suite) =>
      (['fanoutConcurrency', 'shardStepTimeoutInMinutes'] as const)
        .filter((field) => {
          const value = suite[field];
          return value !== undefined && (!Number.isInteger(value) || value < 1);
        })
        .map((field) => `${suite.id}: ${field} is ${suite[field]}`)
    );

    expect(problems).toEqual([]);
  });

  it('gives concurrency groups names that are already step-key safe', () => {
    // run_suite.sh slugifies the name into the group key, so `a b` and `a-b` would share a queue.
    const problems = suites.flatMap(({ id, concurrencyGroups = {} }) =>
      Object.keys(concurrencyGroups)
        .filter((group) => !STEP_KEY_SAFE_ID.test(group))
        .map((group) => `${id}: concurrency group "${group}" is not lowercase [a-z0-9_-]`)
    );

    expect(problems).toEqual([]);
  });

  it('gives every slice of a shard the same spec files', () => {
    // A slice that lists other specs would leave part of the sliced specs' examples unrun.
    const problems = shardedSuites.flatMap(({ id: suiteId, shards = [] }) => {
      const specsByBase = new Map<string, Set<string>>();
      for (const { id, specFiles = [] } of shards) {
        const base = SLICE_SHARD_ID.exec(id)?.[1];
        if (!base) continue;
        specsByBase.set(
          base,
          (specsByBase.get(base) ?? new Set()).add([...specFiles].sort().join(' '))
        );
      }
      return [...specsByBase]
        .filter(([, specLists]) => specLists.size > 1)
        .map(([base]) => `${suiteId}: slices of "${base}" list different spec files`);
    });

    expect(problems).toEqual([]);
  });

  it('only names concurrency groups the suite defines, each with a positive limit', () => {
    // Every suite, not only sharded ones: a step that runs the whole suite takes its tightest group.
    const problems = suites.flatMap(({ id: suiteId, shards = [], concurrencyGroups = {} }) => [
      ...Object.entries(concurrencyGroups)
        .filter(([, limit]) => !Number.isInteger(limit) || limit < 1)
        .map(([group, limit]) => `${suiteId}: concurrency group "${group}" has limit ${limit}`),
      ...shards
        .filter(
          ({ concurrencyGroup }) => concurrencyGroup && !(concurrencyGroup in concurrencyGroups)
        )
        .map(
          ({ id, concurrencyGroup }) =>
            `${suiteId}: shard "${id}" names undefined concurrency group "${concurrencyGroup}"`
        ),
    ]);

    expect(problems).toEqual([]);
  });

  it('numbers the slices of a shard 1 to count, each once', () => {
    const problems = shardedSuites.flatMap(({ id: suiteId, shards = [] }) => {
      const slicesByBase = new Map<string, Array<{ index: number; count: number }>>();
      for (const { id } of shards) {
        const match = SLICE_SHARD_ID.exec(id);
        if (!match) continue;
        const [, base, index, count] = match;
        slicesByBase.set(base, [
          ...(slicesByBase.get(base) ?? []),
          { index: Number(index), count: Number(count) },
        ]);
      }
      return [...slicesByBase].flatMap(([base, slices]) => {
        const [{ count }] = slices;
        const indices = slices.map(({ index }) => index).sort((left, right) => left - right);
        const expected = Array.from({ length: count }, (_, position) => position + 1);
        return slices.every((slice) => slice.count === count) &&
          indices.join(',') === expected.join(',')
          ? []
          : [`${suiteId}: slices of "${base}" are not 1-of-${count} through ${count}-of-${count}`];
      });
    });

    expect(problems).toEqual([]);
  });
});

describe('evals.suites.json Scout arch/domain', () => {
  it('only uses arches run_suite.sh and the evals CLI support, with a domain for serverless', () => {
    const problems = suites.flatMap(({ id, scoutArch, scoutDomain }) => {
      if (scoutArch === undefined) return [];
      if (scoutArch !== 'stateful' && scoutArch !== 'serverless') {
        return [`${id}: scoutArch "${scoutArch}" is not stateful or serverless`];
      }
      // `node scripts/evals start` refuses a serverless suite without a domain; catch it at PR time.
      if (scoutArch === 'serverless' && !scoutDomain) {
        return [`${id}: scoutArch "serverless" has no scoutDomain`];
      }
      return [];
    });

    expect(problems).toEqual([]);
  });
});

interface WeeklyStep {
  env?: Record<string, string | undefined>;
  steps?: WeeklyStep[];
}

// `[suiteId, requested model groups]` for every suite step in llm_evals.yml, including those
// nested in groups.
const weeklySuiteModelGroups = (steps: WeeklyStep[]): Array<[string, Set<string>]> =>
  steps.flatMap(({ env = {}, steps: nested = [] }) => [
    ...(env.EVAL_SUITE_ID
      ? [
          [
            env.EVAL_SUITE_ID,
            new Set((env.EVAL_MODEL_GROUPS ?? '').split(',').filter(Boolean)),
          ] as [string, Set<string>],
        ]
      : []),
    ...weeklySuiteModelGroups(nested),
  ]);

const weeklyModelGroupsBySuite = new Map(
  weeklySuiteModelGroups(
    (parseYaml(Fs.readFileSync(Path.join(__dirname, 'llm_evals.yml'), 'utf-8')) as WeeklyStep)
      .steps ?? []
  )
);

describe('evals.suites.json weeklyEisModelGroups', () => {
  it('is covered by the EVAL_MODEL_GROUPS of the suite step in llm_evals.yml', () => {
    // The weekly job requests EVAL_MODEL_GROUPS, not weeklyEisModelGroups, so a model present only
    // in evals.suites.json is provisioned but never gets a step. Fail on the PR that drifts.
    const problems = suites
      .filter((suite) => (suite.weeklyEisModelGroups?.length ?? 0) > 0)
      .flatMap(({ id, weeklyEisModelGroups = [] }) => {
        const requested = weeklyModelGroupsBySuite.get(id);
        if (!requested) {
          return [`${id}: has weeklyEisModelGroups but no step in llm_evals.yml`];
        }
        return weeklyEisModelGroups
          .filter((model) => !requested.has(model))
          .map((model) => `${id}: "${model}" is in weeklyEisModelGroups but not in llm_evals.yml`);
      });

    expect(problems).toEqual([]);
  });
});

describe('evals.suites.json requiredModelGroups (AZ tier coverage)', () => {
  // The Attack Discovery Worker suite must always run the AZ tier models the worker itself uses:
  // its `requiredModelGroups` is unioned into every request (PR labels and on-demand fanout), so
  // worker eval scores always cover the current tier model set. The worker resolves
  // `alertzero_template_models` then `alertzero_frontier` for generation and review, so the
  // Frontier tier is the set to cover (an unset cyber-domain row falls through to it).
  const WORKER_SUITE_ID = 'security-attack-discovery-worker';
  const workerSuite = suites.find(({ id }) => id === WORKER_SUITE_ID);
  if (!workerSuite) throw new Error(`${WORKER_SUITE_ID} is missing from evals.suites.json`);

  // `.openai-gpt-6-sol-chat_completion` -> `eis/openai-gpt-6-sol` (generate_eis_connectors.js keys
  // connectors by slugified model id; `connectorMatchesModelGroup` matches the `eis/<modelId>` form).
  const endpointToModelGroup = (endpoint: string): string | null => {
    const match = /^\.[a-z0-9.-]+-chat_completion$/.exec(endpoint);
    if (!match) return null;
    return `eis/${endpoint.slice(1, -'_chat_completion'.length)}`;
  };

  it('pins a non-empty requiredModelGroups list', () => {
    expect(workerSuite.requiredModelGroups?.length ?? 0).toBeGreaterThan(0);
  });

  it('covers every FRONTIER_RECOMMENDED_ENDPOINTS model the worker generation/review resolve to', () => {
    // `.buildkite` cannot import from `@kbn/alertzero-common`, so parse the source. Any edit to
    // the Frontier tier (a model added, swapped or dropped) must update the pin in the same PR.
    const source = Fs.readFileSync(
      Path.join(
        __dirname,
        '../../../x-pack/solutions/security/packages/kbn-alertzero-common/inference_recommended_endpoints.ts'
      ),
      'utf-8'
    );
    const frontierMatch =
      /const ALERTZERO_FRONTIER_RECOMMENDED_ENDPOINTS\b[^=]*= \[([\s\S]*?)\];/.exec(source);
    if (!frontierMatch) {
      throw new Error(
        'ALERTZERO_FRONTIER_RECOMMENDED_ENDPOINTS not found in inference_recommended_endpoints.ts'
      );
    }
    const frontierEndpoints = [...frontierMatch[1].matchAll(/'(\.[^']+)'/g)].map((m) => m[1]);
    if (frontierEndpoints.length === 0) {
      throw new Error('ALERTZERO_FRONTIER_RECOMMENDED_ENDPOINTS parsed as empty');
    }

    const pinned = new Set(workerSuite.requiredModelGroups ?? []);
    const frontierGroups = new Set<string>();
    const problems = frontierEndpoints.flatMap((endpoint) => {
      const group = endpointToModelGroup(endpoint);
      if (!group) {
        return [`could not map Frontier endpoint "${endpoint}" to an eis/ model group`];
      }
      frontierGroups.add(group);
      return pinned.has(group)
        ? []
        : [`"${group}" is Frontier but not pinned in requiredModelGroups`];
    });

    // Reverse direction: a model dropped from Frontier must leave the pin too, or it keeps running
    // in every request and fails the per-group connector assertion once EIS stops provisioning it.
    for (const group of pinned) {
      if (!frontierGroups.has(group)) {
        problems.push(`"${group}" is pinned in requiredModelGroups but not a Frontier endpoint`);
      }
    }

    expect(problems).toEqual([]);
  });

  it('stays aligned when the worker workflows change tier feature ids', () => {
    // The pin tracks what the worker actually calls. If a workflow switches tier (e.g. the FP/TP
    // review moves to balanced) or adds another tier feature, the required list must be re-reviewed.
    const DEFINITIONS = Path.join(
      __dirname,
      '../../../src/platform/packages/shared/kbn-workflows/managed/definitions/alertzero'
    );
    const WORKER_YAMLS = [
      'attack_discovery_batched_generation.yaml',
      'attack_discovery_fp_tp_analysis.yaml',
    ];
    const problems: string[] = [];
    for (const file of WORKER_YAMLS) {
      const parsed = parseYaml(Fs.readFileSync(Path.join(DEFINITIONS, file), 'utf-8')) as {
        steps?: Array<Record<string, any>>;
        'on-failure'?: { fallback?: Array<Record<string, any>> };
      };
      const onFailureFallback = parsed['on-failure']?.fallback;
      problems.push(
        ...findTierFeatureUses([
          ...(parsed.steps ?? []),
          ...(Array.isArray(onFailureFallback) ? onFailureFallback : []),
        ]).map(
          ({ stepName, featureId }) =>
            `${file}: step "${stepName}" uses tier feature "${featureId}", which the ` +
            `requiredModelGroups pin (Frontier) does not cover. Update the pin in the same PR.`
        )
      );
    }

    expect(problems).toEqual([]);
  });
});

describe('evals.suites.json evals decision', () => {
  const decisionSuites = suites.filter((suite) => suite.requireDecisionOnPaths !== undefined);
  const gatedSuites = suites.filter((suite) => suite.regressionGate !== undefined);

  let trackedFilesCache: string[] | undefined;
  const getTrackedFiles = (): string[] => {
    trackedFilesCache ??=
      decisionSuites.length > 0
        ? execFileSync('git', ['ls-files'], {
            cwd: Path.resolve(__dirname, '../../..'),
            encoding: 'utf-8',
            maxBuffer: 256 * 1024 * 1024,
          }).split('\n')
        : [];
    return trackedFilesCache;
  };

  it('only requires a decision for files that run CI', () => {
    // A PR changing only CI-skippable files (e.g. `.md`) never reaches the eval trigger, so a gated
    // run label on it would wait forever. Such files must be excluded from the decision paths.
    const prPipeline = (
      JSON.parse(Fs.readFileSync(Path.join(__dirname, '../../pull_requests.json'), 'utf-8')) as {
        jobs: Array<{ pipelineSlug: string; skip_ci_on_only_changed?: string[] }>;
      }
    ).jobs.find(({ pipelineSlug }) => pipelineSlug === 'kibana-pull-request');
    const skippable = (prPipeline?.skip_ci_on_only_changed ?? []).map((re) => new RegExp(re, 'i'));

    const problems = decisionSuites.flatMap(({ id, requireDecisionOnPaths }) =>
      getTrackedFiles()
        .filter(
          (file) =>
            requireDecisionOnPaths !== undefined &&
            matchesDecisionPaths(file, requireDecisionOnPaths) &&
            skippable.some((re) => re.test(file))
        )
        .map((file) => `${id}: ${file} requires a decision but doesn't run CI`)
    );

    expect(problems).toEqual([]);
  });

  it('never hides a prompt behind an exclude', () => {
    // Suites include whole plugins and exclude the folders that don't change agent behaviour, so a
    // new folder is gated by default. An exclude is the one way a prompt can slip out, so none may
    // cover a prompt file, except test artefacts, docs and online eval judge prompts, which aren't
    // agent prompts. Plain `.md` is exempt because the agent's prompts are `.md.text`.
    const isPromptFile = (file: string): boolean =>
      file.endsWith('.text') ||
      /prompt/i.test(Path.basename(file)) ||
      file.includes('/instructions/');
    const isExemptPromptFile = (file: string): boolean =>
      /\.test\.tsx?$/.test(file) ||
      /\.(snap|md)$/.test(file) ||
      /\.mock\.ts$/.test(file) ||
      /\/(__snapshots__|__fixtures__|test)\//.test(file) ||
      file.includes('/online_evals/') ||
      Path.basename(file).includes('online_evals');

    const problems = decisionSuites.flatMap(({ id, requireDecisionOnPaths }) => {
      const { include = [], exclude = [] } = requireDecisionOnPaths ?? {};
      return getTrackedFiles()
        .filter(
          (file) =>
            isPromptFile(file) &&
            !isExemptPromptFile(file) &&
            include.some((glob) => Path.matchesGlob(file, glob))
        )
        .flatMap((file) =>
          exclude
            .filter((glob) => Path.matchesGlob(file, glob))
            .map((glob) => `${id}: exclude "${glob}" hides the prompt file ${file}`)
        );
    });

    expect(problems).toEqual([]);
  });

  it('lists include globs that each match a tracked file', () => {
    // A glob that matches nothing (e.g. after a directory move) silently stops requiring a decision.
    const trackedFiles = getTrackedFiles();

    const problems = decisionSuites.flatMap(({ id, requireDecisionOnPaths }) => {
      const { include = [], exclude = [] } = requireDecisionOnPaths ?? {};
      if (include.length === 0) {
        return [`${id}: requireDecisionOnPaths has no include globs`];
      }
      return [
        ...[...include, ...exclude]
          .filter((glob) => typeof glob !== 'string' || glob.trim() === '')
          .map(() => `${id}: requireDecisionOnPaths has an empty glob`),
        ...include
          .filter((glob) => {
            // Narrow to the glob's literal prefix first; a full scan per glob is seconds slow.
            const prefix = glob.split(/[*?{[]/)[0];
            return !trackedFiles.some(
              (file) => file.startsWith(prefix) && Path.matchesGlob(file, glob)
            );
          })
          .map((glob) => `${id}: include glob "${glob}" matches no tracked file`),
      ];
    });

    expect(problems).toEqual([]);
  });

  it('gives every suite that requires a decision a default model', () => {
    // Without one, the run label satisfies the gate but selects nothing to run.
    const problems = decisionSuites
      .filter(({ defaultModelGroups }) => !defaultModelGroups?.length)
      .map(({ id }) => `${id}: requireDecisionOnPaths needs defaultModelGroups`);

    expect(problems).toEqual([]);
  });

  it('gives every regression gate a default model, decision paths and sane thresholds', () => {
    const problems = gatedSuites.flatMap(
      ({ id, regressionGate, defaultModelGroups, requireDecisionOnPaths }) => {
        if (!regressionGate) return [];
        const { dataset, evaluator, alpha, minAbsoluteDrop, maxBaselineAgeDays } = regressionGate;
        return [
          // The verdict is computed for the default model, so the gate needs one to run.
          ...(defaultModelGroups?.length ? [] : [`${id}: regressionGate needs defaultModelGroups`]),
          // The gate only checks suites whose decision paths a PR touches.
          ...(requireDecisionOnPaths ? [] : [`${id}: regressionGate needs requireDecisionOnPaths`]),
          ...(dataset?.trim() ? [] : [`${id}: regressionGate.dataset is empty`]),
          ...(evaluator?.trim() ? [] : [`${id}: regressionGate.evaluator is empty`]),
          ...(alpha > 0 && alpha < 1 ? [] : [`${id}: regressionGate.alpha must be in (0, 1)`]),
          ...(minAbsoluteDrop > 0 && minAbsoluteDrop <= 1
            ? []
            : [`${id}: regressionGate.minAbsoluteDrop must be in (0, 1]`]),
          ...(Number.isInteger(maxBaselineAgeDays) && maxBaselineAgeDays > 0
            ? []
            : [`${id}: regressionGate.maxBaselineAgeDays must be a positive integer`]),
        ];
      }
    );

    expect(problems).toEqual([]);
  });

  it('rejects a suite carrying both regressionGate and the pinned report', () => {
    // Two rule engines on one suite compute two verdicts over the same results that can
    // disagree in one PR comment. The report runs for any pinnedBaseline suite (with or
    // without regressionReportGates overrides) and is a temporary path until it folds
    // into regressionGate: https://github.com/elastic/search-team/issues/17503
    const problems = suites
      .filter(
        (suite) => suite.regressionGate && (suite.pinnedBaseline || suite.regressionReportGates)
      )
      .map(({ id }) => `${id}: regressionGate and the pinned report are mutually exclusive`);

    expect(problems).toEqual([]);
  });
});

describe('worker model-calling steps feature chain', () => {
  const DEFINITIONS = Path.join(
    __dirname,
    '../../../src/platform/packages/shared/kbn-workflows/managed/definitions/alertzero'
  );
  const stepsOf = (file: string): Array<Record<string, any>> =>
    (
      parseYaml(Fs.readFileSync(Path.join(DEFINITIONS, file), 'utf-8')) as {
        steps: Array<Record<string, any>>;
      }
    ).steps;

  it.each([
    ['attack_discovery_batched_generation.yaml', 'run_batch'],
    ['attack_discovery_fp_tp_analysis.yaml', 'analyze'],
  ])('%s step %s resolves template models, then Frontier', (file, stepName) => {
    const step = findStepByName(stepsOf(file), stepName);
    if (!step) throw new Error(`${file} has no step "${stepName}"`);
    expect(stepFeatureIds(step)).toEqual(['alertzero_template_models', 'alertzero_frontier']);
  });

  it('attack_discovery_batched_generation.yaml step run_batch lets an explicit connector_id input win over the feature ids', () => {
    const step = findStepByName(stepsOf('attack_discovery_batched_generation.yaml'), 'run_batch');
    if (!step) throw new Error('attack_discovery_batched_generation.yaml has no step "run_batch"');
    expect(step.with?.connector_id).toBe('{{ inputs.connector_id }}');
  });
});

describe('Nightshift CI coverage', () => {
  it('runs the Customer-0 stored datasets alongside isolated ORCA and reinforcement specs', () => {
    const suite = suites.find(({ id }) => id === 'nightshift-investigations');
    expect(suite?.ciLabels).toEqual(['evals:nightshift-investigations']);
    expect(suite?.shards?.map(({ id }) => id)).toEqual([
      'customer0-golden',
      'customer0-connector-probes',
      'orcabench-1-of-5',
      'orcabench-2-of-5',
      'orcabench-3-of-5',
      'orcabench-4-of-5',
      'orcabench-5-of-5',
      'reinforcement',
    ]);
    // Every shard of one model can run at once, and the shards that run 16 sandbox investigations
    // each are capped together across builds, so overlapping PR runs can't overload the pool.
    const shardsByGroup = new Map<string | undefined, number>();
    for (const { concurrencyGroup } of suite?.shards ?? []) {
      shardsByGroup.set(concurrencyGroup, (shardsByGroup.get(concurrencyGroup) ?? 0) + 1);
    }
    for (const [group, count] of shardsByGroup) {
      const limit = group ? suite?.concurrencyGroups?.[group] : suite?.fanoutConcurrency;
      expect(limit).toBeGreaterThanOrEqual(count);
    }
    expect(
      suite?.shards
        ?.filter(({ concurrencyGroup }) => concurrencyGroup === 'sandbox-heavy')
        .map(({ id }) => id)
    ).toEqual(['customer0-golden', 'customer0-connector-probes']);
    expect(suite?.concurrencyGroups).toEqual({ 'sandbox-heavy': 2 });
    const files = [...new Set(suite?.shards?.flatMap(({ specFiles }) => specFiles) ?? [])];
    expect(files).toEqual([
      'evals/investigation/stored.spec.ts',
      'evals/connector_probe/stored.spec.ts',
      'evals/investigation/orcabench.spec.ts',
      'evals/reinforcement/reinforcement.spec.ts',
    ]);
    const configPath = suite?.configPath;
    expect(configPath).toBeDefined();
    if (!configPath) throw new Error('Nightshift config is missing');
    const suiteRoot = Path.dirname(Path.resolve(__dirname, '../../..', configPath));
    for (const file of files) expect(Fs.existsSync(Path.join(suiteRoot, file))).toBe(true);
  });

  it('gates golden goal_pass for the production model, the one the daily run baselines', () => {
    const suite = suites.find(({ id }) => id === 'nightshift-investigations');
    // daily_evals.yml runs Sonnet 5.5 on main; the gate compares against that baseline.
    expect(suite?.defaultModelGroups).toEqual(['eis/anthropic-claude-5.5-sonnet']);
    expect(suite?.regressionGate).toEqual({
      dataset: 'ns-investigation-golden-2710',
      evaluator: 'goal_pass',
      minAbsoluteDrop: 0.1,
      alpha: 0.05,
      maxBaselineAgeDays: 3,
    });
  });

  it('runs the writeup eval alone, with a default model, when a PR carries its label', () => {
    const suite = suites.find(({ id }) => id === 'nightshift-investigations-writeup');
    expect(suite?.ciLabels).toEqual(['evals:nightshift-investigations-writeup']);
    expect(suite?.defaultModelGroups?.length).toBeGreaterThan(0);
    // Replay needs model and judge connectors only: no Nightshift Vault secret, hook or server.
    expect(suite?.configPath).toMatch(/\/writeup\.playwright\.config\.ts$/);
    expect(suite).not.toHaveProperty('vaultSecret');
    expect(suite).not.toHaveProperty('scoutHook');
    expect(suite).not.toHaveProperty('serverConfigSet');
    // One results identity: the daily run publishes under the same suite id the PR run compares to.
    const daily = Fs.readFileSync(Path.resolve(__dirname, 'daily_evals.yml'), 'utf8');
    expect(daily).toContain("EVAL_SUITE_ID: 'nightshift-investigations-writeup'");
    // One spec, so no shards; the daily step names the same judge PR runs get from defaultJudge.
    expect(suite).not.toHaveProperty('shards');
    expect(suite?.defaultJudge).toBeDefined();
    expect(daily).toContain(`EVAL_CONNECTOR_ID: '${suite?.defaultJudge}'`);
    // The label comes from .github/paths-labeller.yml, on changes to the reply rules.
    const repoRoot = Path.resolve(__dirname, '../../..');
    const labeller = parseYaml(
      Fs.readFileSync(Path.join(repoRoot, '.github/paths-labeller.yml'), 'utf8')
    ) as Array<Record<string, string[]>>;
    const paths = labeller.find((entry) => 'evals:nightshift-investigations-writeup' in entry)?.[
      'evals:nightshift-investigations-writeup'
    ];
    const responseStyle =
      'x-pack/solutions/observability/plugins/nightshift_investigations/server/agents/investigation/instructions/response_style.md.text';
    expect(paths).toContain(responseStyle);
    expect(Fs.existsSync(Path.join(repoRoot, responseStyle))).toBe(true);
  });
});
