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
import type { EvalsDecisionPaths, EvalsRegressionGate } from './evals_gate_rules.ts';
import {
  EVALS_ALL_LABEL,
  EVALS_SKIP_LABEL,
  EVALS_SKIP_LABEL_PREFIX,
  getDecisionPathMatches,
  isSuiteSkipped,
} from './evals_gate_rules.ts';

export const EVALS_SUITES_METADATA_RELATIVE_PATH = '.buildkite/pipelines/evals/evals.suites.json';

// Consumed by `run_suite.sh` (via jq) rather than here, but declared so this type describes the
// whole file. Each shard becomes its own fanout step running the spec files it lists, resolved
// relative to the suite root.
export interface EvalsSuiteShard {
  id: string;
  specFiles: string[];
  /** Evaluation connector for this shard's steps, overriding the suite-wide judge. */
  judge?: string;
  /** A key of the suite's `concurrencyGroups`, whose limit this shard's steps share instead. */
  concurrencyGroup?: string;
}

export interface EvalsSuiteSpecModelGroup {
  files: string[];
  models?: string[];
}

export interface EvalsSuiteMetadataEntry {
  id: string;
  name?: string;
  ciLabels?: string[];
  configPath?: string;
  serverConfigSet?: string;
  scoutArch?: string;
  scoutDomain?: string;
  weeklyEisModelGroups?: string[];
  defaultModelGroups?: string[] | null;
  defaultJudge?: string;
  shards?: EvalsSuiteShard[];
  stepTimeoutInMinutes?: number;
  /** Step timeout for one-shard fanout steps, which run a fraction of the suite. */
  shardStepTimeoutInMinutes?: number;
  /**
   * How many of the suite's fanout steps run at once, across builds; 4 when unset. Shards in one of
   * `concurrencyGroups` count against that group's limit instead.
   */
  fanoutConcurrency?: number;
  /** Named concurrency limits, across builds, for shards that set `concurrencyGroup`. */
  concurrencyGroups?: Record<string, number>;
  specModelGroups?: EvalsSuiteSpecModelGroup[];
  /** PRs changing these paths need an evals decision label (enforced by the `evals gate` status). */
  requireDecisionOnPaths?: EvalsDecisionPaths;
  /** Blocks the `evals gate` on a regression of one pre-registered metric. */
  regressionGate?: EvalsRegressionGate;
  /** Compares PR runs against the suite's pinned baseline instead of the branch tip. */
  pinnedBaseline?: boolean;
  /** `evals:all` leaves the suite out; only its own label selects it (for costly multi-model defaults). */
  excludeFromEvalsAll?: boolean;
  /** Thresholds for the pinned-baseline regression report (`evals compare --report-gates`). */
  regressionReportGates?: EvalsRegressionReportGates;
}

interface EvalsRegressionReportThresholds {
  failRelativeChange?: number;
  warnRelativeChange?: number;
  alpha?: number;
}

export interface EvalsRegressionReportGates {
  defaults?: EvalsRegressionReportThresholds;
  evaluators?: Record<string, EvalsRegressionReportThresholds>;
  /** Evaluators reported but never gated (noise floor above any useful threshold). */
  excludeEvaluators?: string[];
}

function pathExistsInGitTree(repoRelativePath: string): boolean {
  // Non-zero exit = git failed (not "path absent"); let it throw so the caller can log it.
  const output = execFileSync('git', ['ls-tree', '--name-only', 'HEAD', repoRelativePath], {
    cwd: process.cwd(),
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
  return output.length > 0;
}

/** Every suite in `evals.suites.json`, without the git-tree filter label selection applies. */
export function readRawEvalsSuites(): EvalsSuiteMetadataEntry[] {
  const filePath = Path.resolve(process.cwd(), EVALS_SUITES_METADATA_RELATIVE_PATH);
  const raw = Fs.readFileSync(filePath, 'utf-8');
  const parsed = JSON.parse(raw) as { suites?: EvalsSuiteMetadataEntry[] };
  return Array.isArray(parsed.suites) ? parsed.suites : [];
}

function readEvalsSuiteMetadata(): EvalsSuiteMetadataEntry[] {
  try {
    return readRawEvalsSuites().filter((suite) => {
      if (!suite?.configPath) return true;
      return pathExistsInGitTree(suite.configPath);
    });
  } catch (error) {
    // Best-effort: log and return no suites rather than abort generation. The parent then skips
    // the trigger; the child (same gate) turns an empty selection red (see evals_pr/pipeline.ts).
    console.error('Failed to read eval suite metadata:', error);
    return [];
  }
}

function normalizeBuildkiteKey(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

function parseGithubPrLabels(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      return parsed
        .map(String)
        .map((label) => label.trim())
        .filter(Boolean);
    }
  } catch {
    // fall through
  }

  return raw
    .split(/[\n,]+/g)
    .map((label) => label.trim())
    .filter(Boolean);
}

/**
 * PR labels forwarded to `kibana-evals-pr-llm-evals`, minus any with whitespace or `=`: they ride
 * `trigger_pipeline.ts`'s `key=value` space-delimited transport, which a spaced (e.g. `good first
 * issue`) or `=`-bearing label would truncate — dropping the `evals:*`/`models:*` labels.
 */
export function getForwardablePrLabels(githubPrLabels: string): string {
  return parseGithubPrLabels(githubPrLabels)
    .filter((label) => !/[\s=]/.test(label))
    .join(',');
}

/**
 * Default weekly EIS models for suites without a `weeklyEisModelGroups` override, under
 * `models:weekly-eis-models`. Keep in sync with &weekly_eis_core_models in llm_evals.yml.
 */
const DEFAULT_WEEKLY_EIS_MODELS: string[] = [
  'eis/anthropic-claude-4.6-sonnet',
  'eis/anthropic-claude-4.6-opus',
  'eis/google-gemini-3.0-flash',
  'eis/google-gemini-3.1-pro',
  'eis/openai-gpt-5.4',
  'eis/openai-gpt-oss-120b',
];

const WEEKLY_EIS_MODELS_ALIAS = 'weekly-eis-models';

/**
 * Model-group aliases: one `models:<alias>` label expands to several model groups for the fanout.
 * `weekly-eis-models` is handled separately (resolved per-suite; see above).
 */
const MODEL_GROUP_ALIASES: Record<string, string[]> = {};

function normalizeEvaluationConnectorId(raw: string): string {
  // `models:judge:eis/<modelId>` — judge value is a model id, not a connector id.
  if (raw.startsWith('eis/')) {
    return `eis-${normalizeBuildkiteKey(raw.slice('eis/'.length))}`;
  }

  // `models:judge:llm-gateway/<provider>-<model>` (e.g. `llm-gateway/openai-gpt-5.4`).
  if (raw.startsWith('llm-gateway/')) {
    return `llm-gateway-${normalizeBuildkiteKey(raw.slice('llm-gateway/'.length))}`;
  }

  // Native model id (`openai/gpt-5.4`)
  if (raw.includes('/')) {
    return `llm-gateway-${normalizeBuildkiteKey(raw)}`;
  }

  // Already a connector id (e.g. `llm-gateway-*` / `eis-*`).
  return raw;
}

/** A role name is lowercase words joined by `-`; `judge` has its own label handling. */
const MODEL_ROLE_PATTERN = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

/** Env var a suite reads its `<role>` model from, e.g. `dreaming` => `EVAL_MODEL_DREAMING`. */
export function modelRoleEnvName(role: string): string {
  return `EVAL_MODEL_${role.toUpperCase().replace(/-/g, '_')}`;
}

/**
 * `models:<role>:<model>` labels (other than `judge`) as `{ role: connectorId }`, so any suite can
 * pick a model for one of its own components. The first label wins when a role repeats.
 */
function parseModelRoleLabels(labels: string[]): Record<string, string> {
  const roles: Record<string, string> = {};
  for (const label of labels) {
    if (!label.startsWith('models:') || label.startsWith('models:judge:')) {
      continue;
    }
    const rest = label.slice('models:'.length);
    const separator = rest.indexOf(':');
    const role = rest.slice(0, separator);
    const model = rest.slice(separator + 1).trim();
    if (separator > 0 && model && MODEL_ROLE_PATTERN.test(role) && !(role in roles)) {
      roles[role] = normalizeEvaluationConnectorId(model);
    }
  }
  return roles;
}

/**
 * Boot disk (GB) for eval agents. These steps spell out their own agent block, so they do not
 * inherit the repo-wide agent defaults. `undefined` uses the agent manager default; set a number
 * to override it. Keep `EVAL_AGENT_DISK_SIZE_GB` in `steps/evals/run_suite.sh` and
 * `llm_evals.yml` in sync.
 */
const EVAL_AGENT_DISK_SIZE_GB: number | undefined = undefined;

/**
 * Whether heavy eval steps run on preemptible (spot) agents. Defaults to `true` (weekly/on-demand);
 * PR evals set `EVAL_PREEMPTIBLE=0` so a lost worker/timeout doesn't silently re-run the suite.
 */
function isPreemptibleEnabled(): boolean {
  const raw = (process.env.EVAL_PREEMPTIBLE ?? '').trim().toLowerCase();
  return !['0', 'false', 'no'].includes(raw);
}

/**
 * YAML double-quoted scalar with `$` escaped to `$$` so Buildkite upload won't interpolate it.
 */
function toBuildkiteYamlString(value: string): string {
  return JSON.stringify(value).replace(/\$/g, '$$$$');
}

function buildEvalsYaml({
  selectedSuites,
  resolveModelGroups,
  resolveJudge,
  resolveModelRoles,
}: {
  selectedSuites: EvalsSuiteMetadataEntry[];
  resolveModelGroups: (suite: EvalsSuiteMetadataEntry) => string[];
  resolveJudge: (suite: EvalsSuiteMetadataEntry) => EvalJudge;
  resolveModelRoles: (suite: EvalsSuiteMetadataEntry) => Record<string, string>;
}): string {
  const preemptible = isPreemptibleEnabled();
  const suiteSteps = selectedSuites
    .map((suite) => {
      const key = `kbn-evals-${normalizeBuildkiteKey(suite.id)}`;
      const label = suite.name ? `Evals: ${suite.name}` : `Evals: ${suite.id}`;
      const suiteModelGroups = resolveModelGroups(suite);
      const { evaluationConnectorId, hasEisJudge } = resolveJudge(suite);
      const modelRoles = Object.entries(resolveModelRoles(suite));
      const modelRolesEnv = modelRoles.map(
        ([role, connectorId]) =>
          `          ${modelRoleEnvName(role)}: ${toBuildkiteYamlString(connectorId)}`
      );
      // Label-derived values cross a pipeline boundary; serialize as `$`-safe YAML.
      const modelGroupsEnv =
        suiteModelGroups.length > 0
          ? `          EVAL_MODEL_GROUPS: ${toBuildkiteYamlString(suiteModelGroups.join(','))}`
          : null;
      const evaluationConnectorIdEnv = evaluationConnectorId
        ? `          EVAL_CONNECTOR_ID: ${toBuildkiteYamlString(evaluationConnectorId)}`
        : null;
      const includeEisModels =
        hasEisJudge ||
        modelRoles.some(([, connectorId]) => connectorId.startsWith('eis-')) ||
        suiteModelGroups.some((group) => group.startsWith('eis/'));
      const includeEisModelsEnv = includeEisModels
        ? `          EVAL_INCLUDE_EIS_MODELS: '1'`
        : null;
      const evalServerConfigSetEnv = suite.serverConfigSet
        ? `          EVAL_SERVER_CONFIG_SET: ${toBuildkiteYamlString(suite.serverConfigSet)}`
        : null;
      const evalScoutTargetEnv = [
        ...(suite.scoutArch
          ? [`          EVAL_SCOUT_ARCH: ${toBuildkiteYamlString(suite.scoutArch)}`]
          : []),
        ...(suite.scoutDomain
          ? [`          EVAL_SCOUT_DOMAIN: ${toBuildkiteYamlString(suite.scoutDomain)}`]
          : []),
      ];
      return [
        `      - label: ${toBuildkiteYamlString(label)}`,
        `        key: ${key}`,
        `        command: bash .buildkite/scripts/steps/evals/run_suite.sh`,
        `        env:`,
        `          KBN_EVALS: '1'`,
        `          FTR_EIS_CCM: '1'`,
        `          EVAL_SUITE_ID: ${toBuildkiteYamlString(suite.id)}`,
        `          EVAL_FANOUT: '1'`,
        ...(evaluationConnectorIdEnv ? [evaluationConnectorIdEnv] : []),
        ...modelRolesEnv,
        ...(includeEisModelsEnv ? [includeEisModelsEnv] : []),
        ...(modelGroupsEnv ? [modelGroupsEnv] : []),
        ...(evalServerConfigSetEnv ? [evalServerConfigSetEnv] : []),
        ...evalScoutTargetEnv,
        `        timeout_in_minutes: 60`,
        `        agents:`,
        `          image: family/kibana-ubuntu-2404`,
        `          imageProject: elastic-images-prod`,
        `          provider: gcp`,
        `          machineType: n2-standard-8`,
        ...(EVAL_AGENT_DISK_SIZE_GB ? [`          diskSizeGb: ${EVAL_AGENT_DISK_SIZE_GB}`] : []),
        ...(preemptible ? [`          preemptible: true`] : []),
        `        retry:`,
        `          automatic:`,
        // Preemptible only: retry lost workers (-1). Dropped otherwise so a lost
        // worker/timeout doesn't silently re-run the whole suite.
        ...(preemptible ? [`            - exit_status: '-1'`, `              limit: 3`] : []),
        `            - exit_status: '*'`,
        `              limit: 1`,
      ].join('\n');
    })
    .join('\n');

  return [
    // `getPipeline()` strips `steps:` so fragments concatenate under one top-level `steps:`.
    `  - group: LLM Evals`,
    `    key: kibana-evals`,
    // `build` is skipped when the PR build's artifact is reused, which no longer orders the evals
    // after `pre_build`, the step that pins the ES snapshot manifest for the whole build.
    `    depends_on:`,
    `      - pre_build`,
    `      - build`,
    `    steps:`,
    suiteSteps,
  ].join('\n');
}

interface EvalJudge {
  evaluationConnectorId: string | undefined;
  hasEisJudge: boolean;
}

interface EvalSelection {
  runnableSuites: EvalsSuiteMetadataEntry[];
  resolveModelGroups: (suite: EvalsSuiteMetadataEntry) => string[];
  resolveJudge: (suite: EvalsSuiteMetadataEntry) => EvalJudge;
  resolveModelRoles: (suite: EvalsSuiteMetadataEntry) => Record<string, string>;
}

/**
 * Which suites/models run for the PR labels, or `null`. Shared by `getEvalPipeline` and
 * `getEvalTriggerStep` so the label gate lives in one place.
 */
function resolveEvalSelection(githubPrLabels: string): EvalSelection | null {
  const parsedLabels = parseGithubPrLabels(githubPrLabels);

  // Most PRs carry no eval labels; bail before reading suite metadata so we don't spawn a
  // `git ls-tree` per suite on every kibana-pull-request pipeline generation.
  const hasSelectionLabel = parsedLabels.some(
    (label) =>
      (label.startsWith('evals:') &&
        label !== EVALS_SKIP_LABEL &&
        !label.startsWith(EVALS_SKIP_LABEL_PREFIX)) ||
      label.startsWith('models:')
  );
  if (!hasSelectionLabel) {
    return null;
  }

  // Run eval suite(s) when their GH label(s) are present (see `evals.suites.json`).
  const evalSuites = readEvalsSuiteMetadata();
  const runAllEvals = parsedLabels.includes(EVALS_ALL_LABEL);
  const isSelectedByOwnLabel = (suite: EvalsSuiteMetadataEntry): boolean => {
    const labels = suite.ciLabels?.length ? suite.ciLabels : [`evals:${suite.id}`];
    return labels.some((label) => parsedLabels.includes(label));
  };
  const selectedEvalSuites = evalSuites
    .filter(
      (suite) => isSelectedByOwnLabel(suite) || (runAllEvals && suite.excludeFromEvalsAll !== true)
    )
    .filter((suite) => !isSuiteSkipped(parsedLabels, suite));
  // Model filtering (models:* labels): none => skip (explicit selection required);
  // `models:<group>` => run those groups; aliases (e.g. `models:weekly-eis-models`) expand.
  const rawEvaluationConnectorId = parsedLabels
    .find((label) => label.startsWith('models:judge:'))
    ?.slice('models:judge:'.length)
    ?.trim();
  const labelEvaluationConnectorId = rawEvaluationConnectorId
    ? normalizeEvaluationConnectorId(rawEvaluationConnectorId)
    : undefined;
  const labelModelRoles = parseModelRoleLabels(parsedLabels);

  // Extract model groups + expand aliases. `weekly-eis-models` resolves per-suite (see above).
  const rawModelSelectors = parsedLabels
    .filter((label) => label.startsWith('models:') && !label.startsWith('models:judge:'))
    .map((label) => label.slice('models:'.length))
    .filter((value) => !(value.includes(':') && value.split(':')[0] in labelModelRoles))
    .map((value) => value.trim())
    .filter(Boolean);

  const useWeeklyEisModels = rawModelSelectors.includes(WEEKLY_EIS_MODELS_ALIAS);

  const explicitModelGroups = rawModelSelectors
    .filter((value) => value !== WEEKLY_EIS_MODELS_ALIAS)
    .flatMap((value) => MODEL_GROUP_ALIASES[value] ?? [value]);

  const hasGlobalModelSelection = explicitModelGroups.length > 0 || useWeeklyEisModels;

  const resolveModelGroups = (suite: EvalsSuiteMetadataEntry): string[] => {
    const weeklyModels = useWeeklyEisModels
      ? (suite.weeklyEisModelGroups ?? DEFAULT_WEEKLY_EIS_MODELS)
      : [];
    const defaultModels = suite.defaultModelGroups ?? [];
    const resolved = [...new Set([...explicitModelGroups, ...weeklyModels])];
    if (resolved.length === 0) {
      return defaultModels;
    }
    // A gated suite's verdict comes from its default model, so `models:*` labels add to it rather
    // than replace it; otherwise a model label would bypass the regression gate.
    return suite.regressionGate ? [...new Set([...defaultModels, ...resolved])] : resolved;
  };

  const resolveJudge = (suite: EvalsSuiteMetadataEntry): EvalJudge => {
    // Baselines are matched on the task model only, so a different judge on a gated run could
    // fake or hide a regression; gated suites keep their configured judge.
    const labelJudge = suite.regressionGate ? undefined : labelEvaluationConnectorId;
    const evaluationConnectorId =
      labelJudge ??
      (suite.defaultJudge ? normalizeEvaluationConnectorId(suite.defaultJudge) : undefined);
    return {
      evaluationConnectorId,
      hasEisJudge:
        (labelJudge !== undefined && !!rawEvaluationConnectorId?.startsWith('eis/')) ||
        !!evaluationConnectorId?.startsWith('eis-'),
    };
  };

  // Baselines are matched on the task model only, so gated suites ignore role models like they
  // ignore a label judge.
  const resolveModelRoles = (suite: EvalsSuiteMetadataEntry): Record<string, string> =>
    suite.regressionGate ? {} : labelModelRoles;

  if (selectedEvalSuites.length === 0) {
    return null;
  }

  // Without models:* labels, skip (running all models is expensive) — except suites with
  // `defaultModelGroups`, which use their pinned defaults.
  const suitesWithDefaults = selectedEvalSuites.filter(
    (suite) => suite.defaultModelGroups && suite.defaultModelGroups.length > 0
  );
  if (!hasGlobalModelSelection && suitesWithDefaults.length === 0) {
    return null;
  }

  const runnableSuites = hasGlobalModelSelection ? selectedEvalSuites : suitesWithDefaults;

  return {
    runnableSuites,
    resolveModelGroups,
    resolveJudge,
    resolveModelRoles,
  };
}

/** Whether any eval suite should run for the given PR labels. */
export function shouldRunEvals(githubPrLabels: string): boolean {
  return resolveEvalSelection(githubPrLabels) !== null;
}

/** The suites that would run for the given PR labels; empty when none. */
export function getRunnableEvalSuites(githubPrLabels: string): EvalsSuiteMetadataEntry[] {
  return resolveEvalSelection(githubPrLabels)?.runnableSuites ?? [];
}

/** Buildkite YAML group for the eval suites matching the PR labels, or `null`. */
export function getEvalPipeline(githubPrLabels: string): string | null {
  const selection = resolveEvalSelection(githubPrLabels);
  if (!selection) {
    return null;
  }

  return buildEvalsYaml({
    selectedSuites: selection.runnableSuites,
    resolveModelGroups: selection.resolveModelGroups,
    resolveJudge: selection.resolveJudge,
    resolveModelRoles: selection.resolveModelRoles,
  });
}

/** Whether any changed file falls under a suite's `requireDecisionOnPaths`. */
export function touchesEvalsDecisionPaths(changedFiles: readonly string[]): boolean {
  if (changedFiles.length === 0) {
    return false;
  }
  try {
    // No `git ls-tree` filtering here: this runs on every PR, and a suite missing from the tree
    // only means the trigger step later finds nothing to run.
    return readRawEvalsSuites().some(
      (suite) => getDecisionPathMatches(changedFiles, suite).length > 0
    );
  } catch (error) {
    console.error('Failed to read eval suite metadata:', error);
    return false;
  }
}

/**
 * Command step (YAML fragment) that fires the dedicated `kibana-evals-pr-llm-evals` pipeline, or `null`.
 * Emitted by `kibana-pull-request` instead of the inline `LLM Evals` group. `trigger_pr_evals.sh`
 * creates the child build (forwarding PR context for fork checkout + `KIBANA_BUILD_ID` for artifact
 * reuse). Fire-and-forget: `depends_on: build` gates on the artifact, `soft_fail` keeps a trigger
 * hiccup off the PR.
 *
 * Also emitted when `changedFiles` touch a suite's `requireDecisionOnPaths`, even without eval
 * labels: `trigger_pr_evals.sh` re-reads the live labels after the build, so a decision label added
 * while CI runs still starts the suite.
 */
export function getEvalTriggerStep(
  githubPrLabels: string,
  changedFiles: readonly string[] = [],
  changedFilesCapped = false
): string | null {
  // Gate on the SAME filtered set we forward, so the parent's decision matches what the child
  // re-selects from (a spaced/`=` selection label can't pass here yet vanish before the child).
  const forwardableLabels = getForwardablePrLabels(githubPrLabels);
  // A capped file list may leave out decision paths, so emit the step and let it decide from the
  // live labels.
  if (
    !shouldRunEvals(forwardableLabels) &&
    !changedFilesCapped &&
    !touchesEvalsDecisionPaths(changedFiles)
  ) {
    return null;
  }

  // Escaped since raw labels are hostile YAML input; see getForwardablePrLabels for the filtering.
  const forwardLabelsEnv = toBuildkiteYamlString(forwardableLabels);

  return [
    // `getPipeline()` strips `steps:` so fragments concatenate under one top-level `steps:`.
    `  - label: ':robot_face: Trigger LLM Evals'`,
    `    key: kibana-evals-trigger`,
    `    depends_on:`,
    `      - build`,
    `    command: bash .buildkite/scripts/steps/evals/trigger_pr_evals.sh`,
    `    env:`,
    `      GITHUB_PR_LABELS: ${forwardLabelsEnv}`,
    `    timeout_in_minutes: 10`,
    `    soft_fail: true`,
    `    agents:`,
    `      image: family/kibana-ubuntu-2404`,
    `      imageProject: elastic-images-prod`,
    `      provider: gcp`,
    `      machineType: n2-standard-2`,
    `    retry:`,
    `      automatic:`,
    `        - exit_status: '*'`,
    `          limit: 1`,
  ].join('\n');
}
