/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  CI_DEFAULT_JUDGE,
  CI_RUN_LIMITS,
  ciRunRequestSchema,
  type CiModel,
  type CiRunRef,
  type CiRunRequest,
  type CiRunSummary,
  type CiSuite,
} from '../../../common/ci_runs/ci_runs';
import { formMessages } from './translations';

export interface RunInCiFormState {
  title: string;
  refType: CiRunRef['type'];
  branch: string;
  pullRequest: string;
  suiteIds: string[];
  modelGroups: string[];
  judge: string;
  grep: string;
  repetitions: string;
  concurrency: string;
  spaceIds: string;
  kibanaBuildId: string;
  slackChannel: string;
}

export const INITIAL_FORM_STATE: RunInCiFormState = {
  title: '',
  refType: 'branch',
  branch: 'main',
  pullRequest: '',
  suiteIds: [],
  modelGroups: [],
  judge: '',
  grep: '',
  repetitions: '',
  concurrency: '',
  spaceIds: '',
  kibanaBuildId: '',
  slackChannel: '',
};

export const toCiRunRef = ({
  refType,
  branch,
  pullRequest,
}: RunInCiFormState): CiRunRef | undefined => {
  if (refType === 'pull_request') {
    const trimmed = pullRequest.trim().replace(/^#/, '');
    return /^\d+$/.test(trimmed) ? { type: 'pull_request', number: Number(trimmed) } : undefined;
  }
  const trimmed = branch.trim();
  return trimmed ? { type: 'branch', branch: trimmed } : undefined;
};

/**
 * Form values that re-run `run` on demand with the same code and settings. Suites and models come
 * from the run itself, since scheduled and PR builds don't set them in the build env.
 */
export const formStateFromRun = ({
  branch,
  pull_request: pullRequest,
  suite_ids: suiteIds,
  model_groups: modelGroups,
  settings,
}: Pick<
  CiRunSummary,
  'branch' | 'pull_request' | 'suite_ids' | 'model_groups' | 'settings'
>): RunInCiFormState => ({
  ...INITIAL_FORM_STATE,
  ...(pullRequest
    ? { refType: 'pull_request', pullRequest: String(pullRequest) }
    : { refType: 'branch', branch }),
  suiteIds,
  modelGroups,
  judge: settings.judge_connector_id ?? '',
  grep: settings.grep ?? '',
  repetitions: settings.repetitions !== undefined ? String(settings.repetitions) : '',
  concurrency: settings.concurrency !== undefined ? String(settings.concurrency) : '',
  spaceIds: settings.space_ids?.join(', ') ?? '',
  kibanaBuildId: settings.kibana_build_id ?? '',
  slackChannel: settings.slack_channel ?? '',
});

const optionalText = (value: string): string | undefined => value.trim() || undefined;

const optionalNumber = (value: string): number | undefined =>
  value.trim() === '' ? undefined : Number(value);

const optionalList = (value: string): string[] | undefined => {
  const items = value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  return items.length > 0 ? items : undefined;
};

export type FormValidation =
  | { valid: true; request: CiRunRequest }
  /** `incomplete`: something required is still empty. `invalid`: a value needs fixing. */
  | { valid: false; kind: 'incomplete' | 'invalid'; message: string };

const FIELD_MESSAGES: Record<string, string> = {
  title: formMessages.invalidTitle,
  ref: formMessages.invalidRef,
  suite_ids: formMessages.invalidSuites,
  model_groups: formMessages.invalidModelGroups,
  judge_connector_id: formMessages.invalidJudge,
  grep: formMessages.invalidGrep,
  repetitions: formMessages.invalidRepetitions,
  concurrency: formMessages.invalidConcurrency,
  space_ids: formMessages.invalidSpaceIds,
  kibana_build_id: formMessages.invalidKibanaBuildId,
  slack_channel: formMessages.invalidSlackChannel,
};

/** Turns form values into a request the CI runs route accepts, or a message for the user. */
export const validateRunInCiForm = (form: RunInCiFormState): FormValidation => {
  const ref = toCiRunRef(form);
  if (!ref) {
    return {
      valid: false,
      kind: 'incomplete',
      message:
        form.refType === 'pull_request'
          ? formMessages.missingPullRequest
          : formMessages.missingBranch,
    };
  }
  if (form.suiteIds.length === 0) {
    return { valid: false, kind: 'incomplete', message: formMessages.missingSuites };
  }
  if (form.modelGroups.length === 0) {
    return { valid: false, kind: 'incomplete', message: formMessages.missingModelGroups };
  }

  const result = ciRunRequestSchema.safeParse({
    ref,
    title: optionalText(form.title),
    suite_ids: form.suiteIds,
    model_groups: form.modelGroups,
    judge_connector_id: optionalText(form.judge),
    grep: optionalText(form.grep),
    repetitions: optionalNumber(form.repetitions),
    concurrency: optionalNumber(form.concurrency),
    space_ids: optionalList(form.spaceIds),
    kibana_build_id: optionalText(form.kibanaBuildId),
    slack_channel: optionalText(form.slackChannel),
  });
  if (result.success) {
    return { valid: true, request: result.data };
  }

  const field = String(result.error.issues[0]?.path[0] ?? '');
  return {
    valid: false,
    kind: 'invalid',
    message: FIELD_MESSAGES[field] ?? formMessages.invalidFallback,
  };
};

/**
 * Keeps suite defaults in sync with the selection. Newly selected suites add their
 * `defaultModelGroups` (keeping anything already chosen); removed suites take theirs back unless
 * a still-selected suite uses them too. The judge follows the selection: a single suite's
 * `defaultJudge`, else CI's default judge, unless the user picked another one.
 */
export const applySuiteDefaults = (
  form: RunInCiFormState,
  suiteIds: string[],
  suites: CiSuite[]
): RunInCiFormState => {
  const addedSuites = suites.filter(
    ({ id }) => suiteIds.includes(id) && !form.suiteIds.includes(id)
  );
  const removedSuites = suites.filter(
    ({ id }) => form.suiteIds.includes(id) && !suiteIds.includes(id)
  );
  const keptDefaults = new Set(
    suites
      .filter(({ id }) => suiteIds.includes(id))
      .flatMap(({ default_model_groups: defaults }) => defaults)
  );
  const removedDefaults = new Set(
    removedSuites
      .flatMap(({ default_model_groups: defaults }) => defaults)
      .filter((group) => !keptDefaults.has(group))
  );
  const modelGroups = Array.from(
    new Set([
      ...form.modelGroups.filter((group) => !removedDefaults.has(group)),
      ...addedSuites.flatMap(({ default_model_groups: defaults }) => defaults),
    ])
  ).slice(0, CI_RUN_LIMITS.maxModelGroups);

  const isRemovedJudge = removedSuites.some(
    ({ default_judge: judge }) => Boolean(judge) && judge === form.judge
  );
  const isDefaultJudge = form.judge === CI_DEFAULT_JUDGE;
  const judge = isRemovedJudge || isDefaultJudge ? '' : form.judge;
  const singleSuite =
    suiteIds.length === 1 ? suites.find(({ id }) => id === suiteIds[0]) : undefined;
  const fallbackJudge = suiteIds.length > 0 ? CI_DEFAULT_JUDGE : '';

  return {
    ...form,
    suiteIds,
    modelGroups,
    judge: judge || singleSuite?.default_judge || fallbackJudge,
  };
};

export interface SelectOption {
  label: string;
  value: string;
}

const dedupe = (values: string[]): string[] => Array.from(new Set(values));

const suiteModelGroups = ({
  default_model_groups: defaults,
  weekly_model_groups: weekly,
}: CiSuite): string[] => [...defaults, ...weekly];

/**
 * Models to offer: the selected suites' own model groups first, then this deployment's EIS
 * models, then model groups other suites use. Users can still type any other model group.
 */
export const getModelGroupOptions = (
  models: CiModel[],
  suites: CiSuite[],
  suiteIds: string[]
): SelectOption[] => {
  const selected = suites.filter(({ id }) => suiteIds.includes(id)).flatMap(suiteModelGroups);
  const others = suites
    .filter(({ id }) => !suiteIds.includes(id))
    .flatMap(suiteModelGroups)
    .sort();

  return dedupe([...selected, ...models.map(({ model_group: group }) => group), ...others]).map(
    (value) => ({ label: value, value })
  );
};

/**
 * Judges the selected suites pin per shard, each with the shards using it. The pipeline uses
 * these for those shards whatever judge the run sets.
 */
export const getShardJudges = (
  suites: CiSuite[],
  suiteIds: string[]
): Array<{ judge: string; shardIds: string[] }> => {
  const shardsByJudge = new Map<string, string[]>();
  for (const { id, shard_judges: shardJudges } of suites) {
    if (!suiteIds.includes(id)) continue;
    for (const { judge, shard_id: shardId } of shardJudges) {
      shardsByJudge.set(judge, [...(shardsByJudge.get(judge) ?? []), shardId]);
    }
  }
  return Array.from(shardsByJudge.entries()).map(([judge, shardIds]) => ({ judge, shardIds }));
};

const SHARD_PART_PATTERN = /^(.+)-(\d+)-of-(\d+)$/;

/**
 * Shard ids for display, with a complete set of `name-k-of-n` shards collapsed into one entry
 * (formatted by `formatSet`). Incomplete sets and other ids are listed as they are.
 */
export const summarizeShardIds = (
  shardIds: string[],
  formatSet: (name: string, total: number) => string
): string[] => {
  const parts = new Map<string, Set<number>>();
  for (const shardId of shardIds) {
    const match = shardId.match(SHARD_PART_PATTERN);
    if (match) {
      const key = `${match[1]}\u0000${match[3]}`;
      parts.set(key, (parts.get(key) ?? new Set()).add(Number(match[2])));
    }
  }

  const emitted = new Set<string>();
  const result: string[] = [];
  for (const shardId of shardIds) {
    const match = shardId.match(SHARD_PART_PATTERN);
    const key = match ? `${match[1]}\u0000${match[3]}` : undefined;
    const total = match ? Number(match[3]) : 0;
    const isComplete = key !== undefined && parts.get(key)?.size === total;
    if (!isComplete) {
      result.push(shardId);
    } else if (!emitted.has(key)) {
      emitted.add(key);
      result.push(formatSet(match?.[1] ?? shardId, total));
    }
  }
  return result;
};

/** Judges to offer: suite default judges, CI's default judge, then one per EIS model. */
export const getJudgeOptions = (models: CiModel[], suites: CiSuite[]): SelectOption[] =>
  dedupe([
    ...suites.flatMap(({ default_judge: judge }) => (judge ? [judge] : [])).sort(),
    CI_DEFAULT_JUDGE,
    ...models.map(({ connector_id: connectorId }) => connectorId),
  ]).map((value) => ({ label: value, value }));
