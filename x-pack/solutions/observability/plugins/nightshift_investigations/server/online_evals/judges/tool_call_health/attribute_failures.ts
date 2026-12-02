/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { posix } from 'path';
import type { ToolCallEvidence } from '@kbn/evals-plugin/server';
import { findInText, findWarningsAbout, OUR_AGENT_TEXT, type AgentText } from './agent_text';
import {
  FAILURE_CAUSES,
  REMOTE_CAUSES,
  toArguments,
  toResults,
  type DetectedFailure,
} from './failure_causes';

/**
 * Who a failure points at. `our_text` is the one to fix in code: our guidance names something
 * the sandbox didn't have. `our_warning` means our guidance already warns about it and the agent
 * still tripped, so rewording it again is unlikely to help. `environment` is a remote service
 * refusing, or a sandbox file our text names tried outside the sandbox.
 */
export const FAILURE_SOURCES = [
  'our_text',
  'our_warning',
  'customer_text',
  'environment',
  'agent',
] as const;

export type FailureSource = (typeof FAILURE_SOURCES)[number];

export interface AttributedFailure extends DetectedFailure {
  source: FailureSource;
  /** Where the agent read the name, for `our_text`, `our_warning` and `customer_text`. */
  foundIn: string[];
}

/** The tool ids of `nightshift_sandbox_bash`, `nightshift_sandbox_view_file` and the rest. */
const SANDBOX_TOOL_PREFIX = 'nightshift_sandbox_';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

interface LoadedSkill extends AgentText {
  /** The call that loaded it, 1-based. */
  call: number;
}

/** Skills the agent loaded in this round: guidance the customer wrote. */
const loadedSkills = (steps: readonly ToolCallEvidence[]): LoadedSkill[] =>
  steps.flatMap(({ tool_id: toolId, result }, index) =>
    toolId?.endsWith('load_skill')
      ? toResults(result).flatMap((item) => {
          const data = isRecord(item) ? item.data : undefined;
          if (!isRecord(data) || typeof data.content !== 'string') return [];
          const skillId = isRecord(data.skill) ? data.skill.id : undefined;
          return [
            {
              source: `skill ${String(skillId ?? '')}`.trim(),
              text: data.content,
              call: index + 1,
            },
          ];
        })
      : []
  );

/**
 * Whether `path` is under `/workspace` and our text names it or a directory of it below
 * `/workspace`, such as `/workspace/wiki` for `/workspace/wiki/a.md`.
 */
const isSandboxPathWeName = (path: string, ourText: readonly AgentText[]): boolean => {
  const parts = posix.normalize(path).replace(/\/$/, '').split('/');
  if (parts[0] !== '' || parts[1] !== 'workspace') return false;
  return parts
    .slice(2)
    .some(
      (_, index) =>
        findInText(ourText, parts.slice(0, index + 3).join('/'), { asPath: true }).length > 0
    );
};

export const attributeFailures = (
  failures: readonly DetectedFailure[],
  steps: readonly ToolCallEvidence[],
  ourText: readonly AgentText[] = OUR_AGENT_TEXT
): AttributedFailure[] => {
  const skills = loadedSkills(steps);
  return failures.map((failure) => {
    const { cause, subject, subjectKind } = failure;
    // A skill loaded after the call can't have led to it.
    const customerText = skills.filter(({ call }) => call < failure.call);
    if (REMOTE_CAUSES.has(cause) || failure.remote) {
      return { ...failure, source: 'environment', foundIn: [] };
    }
    if (subject && subjectKind === 'query_word') {
      const warnings = findWarningsAbout(ourText, subject);
      return warnings.length > 0
        ? { ...failure, source: 'our_warning', foundIn: warnings }
        : { ...failure, source: 'agent', foundIn: [] };
    }
    // Only a call that ran in the sandbox shows the sandbox lacks a name. Agent Builder's own
    // `bash` and file tools have a `/workspace` of their own, without the sandbox's files, so a
    // sandbox file our text names, missing there, is down to the environment. Any other
    // `/workspace` path there can be one the agent wrote itself.
    const step = steps[failure.call - 1];
    const inSandbox = step?.tool_id?.startsWith(SANDBOX_TOOL_PREFIX) ?? false;
    if (!inSandbox && subjectKind === 'path' && subject && isSandboxPathWeName(subject, ourText)) {
      return { ...failure, source: 'environment', foundIn: [] };
    }
    // A connector's variables exist only in a call given its `connector_id`, as our text says, so
    // our text didn't lead to one missing from a call without it. A skill still may have.
    const withoutConnector =
      subjectKind === 'variable' &&
      Boolean(subject?.startsWith('CONNECTOR_')) &&
      !toArguments(step?.arguments).connector_id;
    if (subject && subjectKind && subjectKind !== 'query_word') {
      const options = { asCommand: subjectKind === 'command', asPath: subjectKind === 'path' };
      const inOurs = inSandbox && !withoutConnector ? findInText(ourText, subject, options) : [];
      if (inOurs.length > 0) {
        return { ...failure, source: 'our_text', foundIn: inOurs };
      }
      const inCustomer = findInText(customerText, subject, options);
      if (inCustomer.length > 0) {
        return { ...failure, source: 'customer_text', foundIn: inCustomer };
      }
    }
    return { ...failure, source: 'agent', foundIn: [] };
  });
};

/**
 * One `failure:<cause>:<source>` tag per pair the round had, from fixed vocabularies, so no
 * customer text gets in. Separate cause and source tags would let a filter on both match a round
 * that had each only with something else.
 */
export const failureTags = (failures: readonly AttributedFailure[]): string[] => [
  ...new Set(failures.map(({ cause, source }) => `failure:${cause}:${source}`)),
];

export const FAILURE_TAGS: readonly string[] = FAILURE_CAUSES.flatMap((cause) =>
  FAILURE_SOURCES.map((source) => `failure:${cause}:${source}`)
);
