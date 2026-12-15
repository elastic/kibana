#!/usr/bin/env node

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Evaluates the Streams Map copilot against a running Kibana, with its real AI connector and
 * config distributor. Each case of `evaluation_cases.ts` is a request a user would type. A
 * request for an empty Map calls the design tool directly; a request that starts from a unit,
 * or takes several messages, runs through the Agent Builder chat with the unit attached, as it
 * does from the Map. The report says how often a request ends in a valid draft, how many
 * attempts that takes, whether the draft holds what was asked for, whether an edit left the
 * rest of the unit alone, and whether the agent called the tools a request needs. Nothing is
 * saved: the tool only drafts.
 *
 * Usage, from the repo root, with Kibana running, the Streams Map enabled and
 * `xpack.streams.distributor.url` set:
 *
 *   node --require ./src/setup_node_env/ \
 *     x-pack/platform/packages/shared/kbn-evals-suite-streams/scripts/unit_copilot/evaluate_unit_copilot.ts \
 *     --kibana-url http://<user>:<password>@localhost:5601
 */

import { mkdir, writeFile } from 'fs/promises';
import Path from 'path';
import { isEqual } from 'lodash';
import YAML from 'yaml';
import { run } from '@kbn/dev-cli-runner';
import { createKibanaClient } from '@kbn/kibana-api-cli';
import type { KibanaClient } from '@kbn/kibana-api-cli';
import { REPO_ROOT } from '@kbn/repo-info';
import { streamsUnitSchema } from '@kbn/streams-schema';
import { UNIT_COPILOT_EVALUATION_CASES } from './evaluation_cases';
import type { ExpectedToolCall, UnitCopilotEvaluationCase } from './evaluation_cases';
import {
  everyProcessorIsUsed,
  findUnaskedChanges,
  hasNoScopedProcessorEntries,
  type EvaluatedUnit,
  type UnitCheck,
} from './unit_checks';

/** Ids the streams plugin registers for the Map copilot. */
const DESIGN_UNIT_TOOL_ID = 'platform.streams.design_unit';
const UNIT_ATTACHMENT_TYPE = 'streams.unit';
const DEFAULT_AGENT_ID = 'elastic-ai-agent';

/** A unit id nothing is saved under, so nothing but the case decides what the Map holds. */
const DEFAULT_UNIT_ID = 'copilot-evaluation';
const DEFAULT_CONCURRENCY = 4;
const DEFAULT_OUTPUT = Path.join(REPO_ROOT, 'target', 'unit_copilot_evaluation.json');
const PUBLIC_API_VERSION = { 'elastic-api-version': '2023-10-31' };

const EMPTY_UNIT: EvaluatedUnit = { sources: [], destinations: [], pipelines: [] };

/** What every draft has to hold, whatever was asked. */
const ALWAYS_CHECKED: readonly UnitCheck[] = [everyProcessorIsUsed, hasNoScopedProcessorEntries];

/** The fields of the design tool's result this evaluation reads. */
interface DesignUnitResultData {
  status?: string;
  message?: string;
  attempts?: number;
  /** What was wrong with each unit the model had to redo. */
  retried_for?: string[];
  unit_yaml?: string;
  needs_setup?: Array<{ component_type: string; name: string }>;
  diagnostics?: Array<{ code: string; message: string; path?: string }>;
}

interface ToolResult {
  type: string;
  data: DesignUnitResultData;
}

interface ToolExecuteResponse {
  results: ToolResult[];
}

interface ToolCall {
  toolId: string;
  params: Record<string, unknown>;
}

interface ConverseResponse {
  conversation_id: string;
  steps: Array<{
    type: string;
    tool_id?: string;
    params?: ToolCall['params'];
    results?: ToolResult[];
  }>;
  response?: {
    message?: string;
    /** Questions the agent asks back in place of an answer. */
    prompts?: Array<{ questions?: Array<{ question: string }> }>;
  };
}

interface ConversationResponse {
  attachments?: Array<{
    type: string;
    current_version: number;
    versions: Array<{ version: number; data: { unit?: unknown } }>;
  }>;
}

type Transport = 'tool' | 'chat';
type Verdict = 'passed' | 'not_as_asked' | 'failed';

/** What a case did, before it is judged. */
interface CaseRun {
  /** The unit on the Map after the last message. */
  unit: EvaluatedUnit;
  designCalls: ToolResult[];
  /** Every tool the agent called, in order. Empty when the tool was called directly. */
  toolCalls: ToolCall[];
  /** The last thing the agent said. Empty when the tool was called directly. */
  answer: string;
}

interface RunOutcome {
  caseId: string;
  transport: Transport;
  verdict: Verdict;
  /** Why the case did not pass. */
  problems: string[];
  /** How often the design tool was called, and how many units the model submitted in all. */
  designCalls: number;
  attempts: number;
  /** What the design tool sent back to the model before it accepted a unit. */
  retries: string[];
  durationMs: number;
  toolCalls?: ToolCall[];
  answer?: string;
  unitYaml?: string;
}

const parseUnit = (value: unknown): EvaluatedUnit | undefined => {
  const parsed = streamsUnitSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
};

const transportOf = ({ startingUnit, turns }: UnitCopilotEvaluationCase): Transport =>
  startingUnit !== undefined || turns.length > 1 ? 'chat' : 'tool';

const runWithTool = async ({
  kibanaClient,
  instruction,
  unitId,
  connectorId,
}: {
  kibanaClient: KibanaClient;
  instruction: string;
  unitId: string;
  connectorId?: string;
}): Promise<CaseRun> => {
  const { results } = await kibanaClient.fetch<ToolExecuteResponse>(
    '/api/agent_builder/tools/_execute',
    {
      method: 'POST',
      headers: PUBLIC_API_VERSION,
      body: {
        tool_id: DESIGN_UNIT_TOOL_ID,
        tool_params: { instruction, unit_id: unitId },
        ...(connectorId ? { connector_id: connectorId } : {}),
      },
    }
  );
  const [result] = results;
  const yaml = result?.data.unit_yaml;
  return {
    unit: (yaml ? parseUnit(YAML.parse(yaml)) : undefined) ?? EMPTY_UNIT,
    designCalls: result ? [result] : [],
    toolCalls: [],
    answer: '',
  };
};

/** Sends the messages of a case to the agent one by one, with the unit attached as the Map does. */
const runWithChat = async ({
  kibanaClient,
  evaluationCase: { turns, startingUnit = EMPTY_UNIT, canEdit = true },
  unitId,
  connectorId,
}: {
  kibanaClient: KibanaClient;
  evaluationCase: UnitCopilotEvaluationCase;
  unitId: string;
  connectorId?: string;
}): Promise<CaseRun> => {
  let unit = startingUnit;
  let conversationId: string | undefined;
  let answer = '';
  const designCalls: ToolResult[] = [];
  const toolCalls: ToolCall[] = [];

  for (const input of turns) {
    const round = await kibanaClient.fetch<ConverseResponse>('/api/agent_builder/converse', {
      method: 'POST',
      headers: PUBLIC_API_VERSION,
      body: {
        agent_id: DEFAULT_AGENT_ID,
        input,
        ...(conversationId ? { conversation_id: conversationId } : {}),
        ...(connectorId ? { connector_id: connectorId } : {}),
        attachments: [
          {
            id: `streams-unit-${unitId}`,
            type: UNIT_ATTACHMENT_TYPE,
            data: {
              unit_id: unitId,
              unit,
              has_unsaved_changes: !isEqual(unit, startingUnit),
              can_edit: canEdit,
            },
          },
        ],
      },
    });
    conversationId = round.conversation_id;
    answer = [
      round.response?.message ?? '',
      ...(round.response?.prompts ?? []).flatMap(({ questions = [] }) =>
        questions.map(({ question }) => question)
      ),
    ]
      .filter((text) => text !== '')
      .join('\n');
    designCalls.push(
      ...round.steps.flatMap(({ type, tool_id: toolId, results = [] }) =>
        type === 'tool_call' && toolId === DESIGN_UNIT_TOOL_ID ? results.slice(0, 1) : []
      )
    );
    toolCalls.push(
      ...round.steps.flatMap(({ type, tool_id: toolId, params = {} }) =>
        type === 'tool_call' && toolId ? [{ toolId, params }] : []
      )
    );

    // A draft replaces the attachment, which is where the Map would read it from.
    const conversation = await kibanaClient.fetch<ConversationResponse>(
      `/api/agent_builder/conversations/${conversationId}`,
      { method: 'GET', headers: PUBLIC_API_VERSION, body: undefined }
    );
    const attachment = conversation.attachments?.find(({ type }) => type === UNIT_ATTACHMENT_TYPE);
    const current = attachment?.versions.find(
      ({ version }) => version === attachment.current_version
    );
    unit = parseUnit(current?.data.unit) ?? unit;
  }

  return { unit, designCalls, toolCalls, answer };
};

/** What is missing of the tool calls a case expects, in words. */
const findToolCallProblems = (
  expectToolCalls: readonly ExpectedToolCall[],
  forbidToolCalls: readonly string[],
  toolCalls: ToolCall[]
): string[] => [
  ...expectToolCalls.flatMap(({ tool, params: checkParams }) => {
    const calls = toolCalls.filter(({ toolId }) => toolId === tool);
    if (calls.length === 0) {
      const called = toolCalls.map(({ toolId }) => toolId).join(', ') || 'no tool';
      return [`the agent did not call ${tool} (it called ${called})`];
    }
    if (!checkParams) {
      return [];
    }
    // One call that is right is enough: an agent may look twice.
    const complaints = calls.map(({ params }) => checkParams(params));
    return complaints.every((complaint) => complaint !== undefined)
      ? [`${tool}: ${complaints[0]}, called with ${JSON.stringify(calls[0].params)}`]
      : [];
  }),
  ...forbidToolCalls
    .filter((tool) => toolCalls.some(({ toolId }) => toolId === tool))
    .map((tool) => `the agent called ${tool}`),
];

const describeFailedCall = ({ data: { message, diagnostics = [] } }: ToolResult): string =>
  [
    message ?? 'The design tool failed.',
    ...diagnostics.map(({ code, message: text }) => `[${code}] ${text}`),
  ]
    .join(' ')
    .slice(0, 600);

/** What the case asked for and the run does not show, in words. */
const findProblems = (
  {
    checks = [],
    startingUnit,
    mayChange,
    mayRemove,
    leftOutTypes = [],
    answerIncludes = [],
    expectToolCalls = [],
    forbidToolCalls = [],
  }: UnitCopilotEvaluationCase,
  { unit, designCalls, toolCalls, answer }: CaseRun,
  transport: Transport
): string[] => {
  const leftOut = new Set(
    designCalls.flatMap(({ data }) =>
      (data.needs_setup ?? []).map(({ component_type: type }) => type)
    )
  );
  const lowerAnswer = answer.toLowerCase();
  return [
    ...[...ALWAYS_CHECKED, ...checks].flatMap((check) => check(unit) ?? []),
    ...(startingUnit
      ? findUnaskedChanges({ before: startingUnit, after: unit, mayChange, mayRemove })
      : []),
    ...leftOutTypes
      .filter((type) => !leftOut.has(type))
      .map((type) => `${type} not reported as left out`),
    ...(transport === 'chat'
      ? answerIncludes
          .filter((text) => !lowerAnswer.includes(text.toLowerCase()))
          .map((text) => `the answer does not mention "${text}"`)
      : []),
    ...(transport === 'chat'
      ? findToolCallProblems(expectToolCalls, forbidToolCalls, toolCalls)
      : []),
  ];
};

const describeMissingDraft = ({ designCalls, answer }: CaseRun): string => {
  const failedCall = designCalls.find(({ type }) => type === 'error');
  if (failedCall) {
    return describeFailedCall(failedCall);
  }
  return designCalls.length === 0
    ? `The agent did not call the design tool. It answered: ${answer.slice(0, 300)}`
    : 'The design tool changed nothing.';
};

const judge = (
  evaluationCase: UnitCopilotEvaluationCase,
  caseRun: CaseRun,
  transport: Transport
): Pick<RunOutcome, 'verdict' | 'problems'> => {
  const { startingUnit = EMPTY_UNIT, expectUnchanged = false } = evaluationCase;
  const hasDraft = !isEqual(caseRun.unit, startingUnit);

  if (!expectUnchanged && !hasDraft) {
    return { verdict: 'failed', problems: [describeMissingDraft(caseRun)] };
  }

  const problems = [
    ...(expectUnchanged && hasDraft ? ['the Map did not end as it started'] : []),
    ...findProblems(evaluationCase, caseRun, transport),
  ];
  return { verdict: problems.length > 0 ? 'not_as_asked' : 'passed', problems };
};

const runCase = async ({
  kibanaClient,
  evaluationCase,
  unitId,
  connectorId,
  forceChat,
}: {
  kibanaClient: KibanaClient;
  evaluationCase: UnitCopilotEvaluationCase;
  unitId: string;
  connectorId?: string;
  forceChat: boolean;
}): Promise<RunOutcome> => {
  const startedAt = Date.now();
  const transport = forceChat ? 'chat' : transportOf(evaluationCase);
  const base = { caseId: evaluationCase.id, transport };

  let caseRun: CaseRun;
  try {
    caseRun =
      transport === 'chat'
        ? await runWithChat({ kibanaClient, evaluationCase, unitId, connectorId })
        : await runWithTool({
            kibanaClient,
            instruction: evaluationCase.turns[0],
            unitId,
            connectorId,
          });
  } catch (error) {
    return {
      ...base,
      verdict: 'failed',
      problems: [error instanceof Error ? error.message : String(error)],
      designCalls: 0,
      attempts: 0,
      retries: [],
      durationMs: Date.now() - startedAt,
    };
  }

  return {
    ...base,
    ...judge(evaluationCase, caseRun, transport),
    designCalls: caseRun.designCalls.length,
    attempts: caseRun.designCalls.reduce((sum, { data }) => sum + (data.attempts ?? 0), 0),
    retries: caseRun.designCalls.flatMap(({ data }) => data.retried_for ?? []),
    durationMs: Date.now() - startedAt,
    ...(caseRun.toolCalls.length > 0 ? { toolCalls: caseRun.toolCalls } : {}),
    ...(caseRun.answer ? { answer: caseRun.answer } : {}),
    unitYaml: YAML.stringify(caseRun.unit),
  };
};

/** Runs `tasks` a few at a time and keeps their order. */
const runPooled = async <T>(tasks: Array<() => Promise<T>>, concurrency: number): Promise<T[]> => {
  const results: T[] = new Array(tasks.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < tasks.length) {
      const at = next++;
      results[at] = await tasks[at]();
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, tasks.length) }, worker));
  return results;
};

const percent = (part: number, whole: number): string =>
  whole === 0 ? 'n/a' : `${Math.round((part / whole) * 100)}%`;

const summarize = (outcomes: RunOutcome[]) => {
  const calls = outcomes.reduce((sum, { designCalls }) => sum + designCalls, 0);
  const attempts = outcomes.reduce((sum, outcome) => sum + outcome.attempts, 0);
  return {
    runs: outcomes.length,
    passed: outcomes.filter(({ verdict }) => verdict === 'passed').length,
    not_as_asked: outcomes.filter(({ verdict }) => verdict === 'not_as_asked').length,
    failed: outcomes.filter(({ verdict }) => verdict === 'failed').length,
    design_calls: calls,
    mean_attempts_per_design_call: calls === 0 ? undefined : Number((attempts / calls).toFixed(2)),
    mean_duration_ms:
      outcomes.length === 0
        ? undefined
        : Math.round(
            outcomes.reduce((sum, { durationMs }) => sum + durationMs, 0) / outcomes.length
          ),
  };
};

const VERDICT_LABELS: Record<Verdict, string> = {
  passed: 'PASSED',
  not_as_asked: 'NOT AS ASKED',
  failed: 'FAILED',
};

const report = (log: { info: (message: string) => void }, outcomes: RunOutcome[]) => {
  for (const outcome of outcomes) {
    const { caseId, transport, verdict, problems, designCalls, attempts, retries, durationMs } =
      outcome;
    log.info(
      [
        VERDICT_LABELS[verdict].padEnd(13),
        caseId.padEnd(34),
        transport.padEnd(4),
        `calls ${designCalls}`,
        `attempts ${attempts}`,
        `${Math.round(durationMs / 1000)}s`,
      ].join(' ')
    );
    for (const problem of problems) {
      log.info(`    ${problem}`);
    }
    for (const retry of retries) {
      log.info(`    retried for: ${retry}`);
    }
  }

  const summary = summarize(outcomes);
  const { runs } = summary;
  log.info('');
  log.info(
    `Passed:                   ${summary.passed}/${runs} (${percent(summary.passed, runs)})`
  );
  log.info(`Valid, not as asked:      ${summary.not_as_asked}/${runs}`);
  log.info(`Failed:                   ${summary.failed}/${runs}`);
  log.info(
    `Attempts per design call: ${summary.mean_attempts_per_design_call ?? 'n/a'} (${
      summary.design_calls
    } calls)`
  );
  log.info(`Mean time per case:       ${summary.mean_duration_ms ?? 'n/a'} ms`);
  return summary;
};

run(
  async ({ log, flagsReader, addCleanupTask }) => {
    const controller = new AbortController();
    addCleanupTask(() => controller.abort());

    const unitId = flagsReader.string('unit-id') ?? DEFAULT_UNIT_ID;
    const connectorId = flagsReader.string('connector-id');
    const repeat = flagsReader.number('repeat') ?? 1;
    const concurrency = flagsReader.number('concurrency') ?? DEFAULT_CONCURRENCY;
    const only = flagsReader.arrayOfStrings('case') ?? [];
    const forceChat = flagsReader.boolean('chat');
    const output = flagsReader.path('out') ?? DEFAULT_OUTPUT;

    const cases = UNIT_COPILOT_EVALUATION_CASES.filter(
      ({ id }) => only.length === 0 || only.some((wanted) => id.includes(wanted))
    );
    if (cases.length === 0) {
      throw new Error(`No evaluation case matches --case ${only.join(', ')}`);
    }

    const kibanaClient = await createKibanaClient({
      log,
      signal: controller.signal,
      baseUrl: flagsReader.string('kibana-url'),
    });

    const tasks = Array.from({ length: repeat }, () => cases).flatMap((round) =>
      round.map(
        (evaluationCase) => () =>
          runCase({ kibanaClient, evaluationCase, unitId, connectorId, forceChat })
      )
    );
    log.info(`Running ${tasks.length} cases, ${concurrency} at a time`);
    const outcomes = await runPooled(tasks, concurrency);

    const summary = report(log, outcomes);
    await mkdir(Path.dirname(output), { recursive: true });
    await writeFile(
      output,
      JSON.stringify(
        { unit_id: unitId, connector_id: connectorId, repeat, summary, runs: outcomes },
        null,
        2
      )
    );
    log.info(`Details written to ${output}`);
  },
  {
    description:
      'Evaluate the Streams Map copilot: how often a request ends in a valid draft that does what was asked.',
    flags: {
      string: ['kibana-url', 'unit-id', 'connector-id', 'case', 'repeat', 'concurrency', 'out'],
      boolean: ['chat'],
      help: `
        --kibana-url     Kibana URL with credentials. Discovered on localhost:5601 when omitted
        --unit-id        Unit id the cases use. Defaults to "${DEFAULT_UNIT_ID}", which nothing is saved under
        --connector-id   AI connector to use. Defaults to the default connector
        --case           Run only the cases whose id contains this text. Can be passed more than once
        --repeat         How many times to run every case. Defaults to 1
        --concurrency    How many cases run at once. Defaults to ${DEFAULT_CONCURRENCY}
        --chat           Run every case through the chat, also the ones that can call the tool directly
        --out            Where to write the details. Defaults to target/unit_copilot_evaluation.json
      `,
    },
  }
);
