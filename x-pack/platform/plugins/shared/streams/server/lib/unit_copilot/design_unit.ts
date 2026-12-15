/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import YAML from 'yaml';
import { z, lazySchema } from '@kbn/zod/v4';
import { MessageRole } from '@kbn/inference-common';
import type { BoundInferenceClient, Message } from '@kbn/inference-common';
import { findDuplicateUnitComponentIds, streamsUnitSchema } from '@kbn/streams-schema';
import type { ComponentCatalogue, StreamsUnit } from '@kbn/streams-schema';
import type { UnitDraftSetupItem } from '../../../common/unit_copilot';
import { serializeUnitYaml } from '../unit_config/unit_yaml';
import { COMMIT_UNIT_TOOL, DesignUnitPrompt } from './design_unit_prompt';
import { findCredentialsNeedingSecret } from './draft_credentials';
import type { DraftCredential } from './draft_credentials';
import { lintUnitDraft } from './lint_unit_draft';
import { renderCatalogue } from './render_catalogue';
import { stabilizeUnitDraft } from './stabilize_unit_draft';

type UnitConfiguration = StreamsUnit.Configuration;
type UnitDiagnostic = StreamsUnit.Diagnostic;

/** How often the model may submit a unit before the design gives up. */
export const DEFAULT_MAX_DESIGN_ATTEMPTS = 4;

const MAX_SUMMARY_LENGTH = 2000;
const MAX_LEFT_OUT = 20;
const MAX_DIAGNOSTICS_SHOWN = 20;

export interface UnitDraftVerdict {
  valid: boolean;
  diagnostics: UnitDiagnostic[];
}

/**
 * Checks a draft the way a save would, without writing it. It resolves with the verdict of the
 * unit, and rejects only for failures the model cannot fix by changing the unit.
 */
export type ValidateUnitDraft = (params: {
  unit: UnitConfiguration;
  signal?: AbortSignal;
}) => Promise<UnitDraftVerdict>;

/**
 * A step of the design as it starts, for whoever tells the user what is happening. `fixing` is a
 * draft after a rejected one, with the first of the problems the model was sent back with.
 */
export type DesignUnitProgress =
  | { step: 'drafting'; attempt: number }
  | { step: 'checking'; attempt: number }
  | { step: 'fixing'; attempt: number; problem: UnitDiagnostic; problemCount: number };

export interface DesignUnitParams {
  /** What the user asked for, in their words. */
  instruction: string;
  /** The unit on the Streams Map, unsaved edits included. */
  currentUnit: UnitConfiguration;
  catalogue: ComponentCatalogue;
  inferenceClient: BoundInferenceClient;
  validate: ValidateUnitDraft;
  signal?: AbortSignal;
  maxAttempts?: number;
  onProgress?: (progress: DesignUnitProgress) => void;
}

export interface DesignUnitResult {
  unit: UnitConfiguration;
  summary: string;
  /** Components that need a secret, which the draft leaves out for the user to add on the Map. */
  needsSetup: UnitDraftSetupItem[];
  /** Warnings and notes of the accepted unit. */
  diagnostics: UnitDiagnostic[];
  /** How many units the model submitted, the accepted one included. */
  attempts: number;
  /** What was wrong with each unit that was sent back, in the order they were submitted. */
  rejections: UnitDiagnostic[][];
}

/** The model did not produce a unit that passes validation within the allowed attempts. */
export class UnitDesignError extends Error {
  constructor(
    message: string,
    /** What was wrong with the last unit the model submitted. */
    public readonly diagnostics: UnitDiagnostic[],
    public readonly attempts: number
  ) {
    super(message);
    this.name = 'UnitDesignError';
  }
}

const commitArgumentsSchema = lazySchema(() =>
  z.object({
    unit_yaml: z.string().trim().min(1),
    summary: z.string().trim().min(1),
    left_out: z
      .array(
        z.object({
          type: z.string().trim().min(1).max(100),
          name: z.string().trim().min(1).max(200),
        })
      )
      .max(MAX_LEFT_OUT)
      .optional(),
  })
);

interface SubmittedDraft {
  unit: UnitConfiguration;
  summary: string;
  needsSetup: UnitDraftSetupItem[];
}

/** What a schema issue usually means in a unit, for the issues whose own message does not say. */
const SHAPE_HINTS: Record<string, string> = {
  invalid_union:
    '. A rule of routes sends records either to destinations or to pipelines: give it exactly one of the two, as a list of ids. Its other keys are when, action, telemetry and processors. A pipeline config entry is named sources, processors, destinations or routes.',
  too_small: '. Leave out a list that would be empty.',
  unrecognized_keys: '. Use only the keys shown in the unit description.',
};

const localProblem = (code: string, message: string): UnitDiagnostic => ({
  severity: 'error',
  code,
  message,
});

const errorsOf = (diagnostics: UnitDiagnostic[]): UnitDiagnostic[] =>
  diagnostics.filter(({ severity }) => severity === 'error');

type DraftCheck =
  | ({ accepted: true; diagnostics: UnitDiagnostic[] } & SubmittedDraft)
  | { accepted: false; problems: UnitDiagnostic[] };

const rejected = (problems: UnitDiagnostic[]): DraftCheck => ({ accepted: false, problems });

/** Parses what the model submitted into a unit, or says why it is not one. */
const parseSubmittedUnit = (
  submitted: unknown
): SubmittedDraft | { problems: UnitDiagnostic[] } => {
  const args = commitArgumentsSchema.safeParse(submitted);
  if (!args.success) {
    return {
      problems: [
        localProblem(
          'invalid_arguments',
          `${COMMIT_UNIT_TOOL} needs a non-empty unit_yaml string, a non-empty summary string and, when given, left_out as a list of at most ${MAX_LEFT_OUT} { type, name } objects.`
        ),
      ],
    };
  }

  let document: unknown;
  try {
    document = YAML.parse(args.data.unit_yaml);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { problems: [localProblem('invalid_yaml', `unit_yaml is not valid YAML: ${detail}`)] };
  }

  const parsed = streamsUnitSchema.safeParse(document);
  if (!parsed.success) {
    return {
      problems: parsed.error.issues.map(({ code, message, path }) => ({
        severity: 'error',
        code: 'invalid_unit_shape',
        message: `${message}${SHAPE_HINTS[code] ?? ''}`,
        path: `/${path.join('/')}`,
      })),
    };
  }

  const duplicateIds = findDuplicateUnitComponentIds(parsed.data);
  if (duplicateIds.length > 0) {
    return {
      problems: [
        localProblem(
          'duplicate_id',
          `Ids must be unique across sources, processors, destinations and pipelines. Used more than once: ${duplicateIds.join(
            ', '
          )}`
        ),
      ],
    };
  }

  return {
    unit: parsed.data,
    summary: args.data.summary.slice(0, MAX_SUMMARY_LENGTH),
    needsSetup: (args.data.left_out ?? []).map(({ type, name }) => ({
      component_type: type,
      name,
    })),
  };
};

const componentIdsOf = ({
  sources,
  processors = [],
  destinations,
}: UnitConfiguration): Set<string> =>
  new Set([...sources, ...processors, ...destinations].map(({ id }) => id));

/**
 * Why a draft cannot carry this credential. The Map takes a secret only in the form that creates
 * the component, so a component drafted with one could never be saved.
 */
const describeSecretProblem = (
  { component_id: id, component_type: type, field, credential }: DraftCredential,
  isOnMap: boolean
): UnitDiagnostic =>
  localProblem(
    'needs_user_secret',
    isOnMap
      ? `"${id}" is on the Map with a secret the user entered. Changing its ${field} or its endpoint needs that secret again, which a draft cannot carry. Keep "${id}" exactly as it is and say in the summary that the user has to change it on the Map.`
      : `"${id}" (${type}) refers to the credential "${credential}" in ${field}, a secret only the user can enter, which a draft cannot carry. Remove "${id}" and every reference to it from the unit, list it in left_out, and say in the summary that the user has to add it on the Map. Only a new elasticsearch destination keeps its api_key reference, with a credential name no other component uses.`
  );

const checkDraft = async ({
  submitted,
  currentUnit,
  validate,
  signal,
}: {
  submitted: unknown;
  currentUnit: UnitConfiguration;
  validate: ValidateUnitDraft;
  signal?: AbortSignal;
}): Promise<DraftCheck> => {
  const parsed = parseSubmittedUnit(submitted);
  if ('problems' in parsed) {
    return rejected(parsed.problems);
  }

  // The unit that is checked is the unit that is staged: what the model left alone is put back
  // exactly as the Map holds it first.
  const unit = stabilizeUnitDraft({ unit: parsed.unit, currentUnit });

  // What Kibana can tell without compiling is reported in one go, so one retry can fix it all.
  const idsOnMap = componentIdsOf(currentUnit);
  const secretProblems = findCredentialsNeedingSecret({ unit, baseline: currentUnit }).map(
    (credential) => describeSecretProblem(credential, idsOnMap.has(credential.component_id))
  );
  const lint = lintUnitDraft({ unit, currentUnit });
  if (secretProblems.length > 0 || lint.errors.length > 0) {
    return rejected([...secretProblems, ...lint.errors]);
  }

  const { valid, diagnostics } = await validate({ unit, signal });
  const errors = errorsOf(diagnostics);
  if (!valid || errors.length > 0) {
    return rejected(
      errors.length > 0
        ? errors
        : [localProblem('invalid_unit', 'The unit was rejected without a reason.')]
    );
  }

  return { accepted: true, ...parsed, unit, diagnostics: [...diagnostics, ...lint.warnings] };
};

const describeProblem = ({ code, message, path }: UnitDiagnostic): string =>
  `- [${code}] ${message}${path ? ` (at ${path})` : ''}`;

/** What the model reads when its unit is rejected. */
const describeRejection = (problems: UnitDiagnostic[]): string => {
  const shown = problems.slice(0, MAX_DIAGNOSTICS_SHOWN).map(describeProblem);
  const more =
    problems.length > shown.length ? [`- and ${problems.length - shown.length} more`] : [];
  return [
    'The unit was rejected. Fix these problems and call the tool again with the whole unit:',
    ...shown,
    ...more,
  ].join('\n');
};

/**
 * Turns an instruction into a unit that passes validation: the model submits a whole unit, the
 * unit is checked, and a rejected unit goes back to the model with its diagnostics until one is
 * accepted or the attempts run out. A unit that adds a component needing a secret of the user is
 * rejected too: the model leaves the component out and reports it. Nothing is saved.
 */
export const designUnit = async ({
  instruction,
  currentUnit,
  catalogue,
  inferenceClient,
  validate,
  signal,
  maxAttempts = DEFAULT_MAX_DESIGN_ATTEMPTS,
  onProgress,
}: DesignUnitParams): Promise<DesignUnitResult> => {
  const input = {
    catalogue: renderCatalogue(catalogue),
    current_unit_yaml: serializeUnitYaml(currentUnit).trimEnd(),
    instruction,
  };
  const history: Message[] = [];
  const rejections: UnitDiagnostic[][] = [];
  let lastProblems: UnitDiagnostic[] = [];

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const [problem] = lastProblems;
    onProgress?.(
      problem
        ? { step: 'fixing', attempt, problem, problemCount: lastProblems.length }
        : { step: 'drafting', attempt }
    );
    const response = await inferenceClient.prompt({
      prompt: DesignUnitPrompt,
      input,
      prevMessages: history,
      abortSignal: signal,
    });
    const [commitCall, ...otherCalls] = response.toolCalls;

    if (!commitCall) {
      lastProblems = [localProblem('no_unit', 'The model answered without submitting a unit.')];
      rejections.push(lastProblems);
      history.push(
        { role: MessageRole.Assistant, content: response.content },
        {
          role: MessageRole.User,
          content: `Call ${COMMIT_UNIT_TOOL} with the whole unit and a summary.`,
        }
      );
      continue;
    }

    onProgress?.({ step: 'checking', attempt });
    const check = await checkDraft({
      submitted: commitCall.function.arguments,
      currentUnit,
      validate,
      signal,
    });
    if (check.accepted) {
      return {
        unit: check.unit,
        summary: check.summary,
        needsSetup: check.needsSetup,
        diagnostics: check.diagnostics,
        attempts: attempt,
        rejections,
      };
    }

    lastProblems = check.problems;
    rejections.push(lastProblems);
    // The rejection has to follow the call it answers, or the provider refuses the next turn.
    history.push(
      {
        role: MessageRole.Assistant,
        content: response.content,
        toolCalls: response.toolCalls,
      },
      {
        role: MessageRole.Tool,
        name: commitCall.function.name,
        toolCallId: commitCall.toolCallId,
        response: {
          error: describeRejection(check.problems),
          attempts_left: maxAttempts - attempt,
        },
      },
      ...otherCalls.map((call): Message => ({
        role: MessageRole.Tool,
        name: call.function.name,
        toolCallId: call.toolCallId,
        response: { error: 'Only the first call of a turn is read. Submit one unit per turn.' },
      }))
    );
  }

  throw new UnitDesignError(
    `No valid unit after ${maxAttempts} attempts.`,
    lastProblems,
    maxAttempts
  );
};
