/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InvokeDatasetJudge, DatasetJudge } from '../../utils/dataset_judge';
import type { InvestigationJudgeOutput } from '../../utils/investigation_types';
import type { JudgeInputs } from '../../utils/judge_inputs';
import { buildJudgeInputs, NO_TRAJECTORY_EXPLANATION } from '../../utils/judge_inputs';
import { createRunMemo } from '../../utils/run_memo';
import { composeRecallReadsText, extractRecallReads } from './recall_evidence';
import { RecallUsageJudgePrompt, WIKI_INFLUENCE_TYPES } from './prompt';

const WIKI_CHANGED_DIRECTION_EVALUATOR = 'wiki_changed_direction';
const MEMORIES_CITED_EVALUATOR = 'memories_cited_in_answer';

interface RecallUsage {
  wikiInfluence: (typeof WIKI_INFLUENCE_TYPES)[number];
  wikiReasoning: string;
  citedMemories: string[];
  memoriesReasoning: string;
}

/** The judge may shorten or extend a path; a citation counts when it names a memory file that was read. */
const isSamePath = (cited: string, read: string): boolean =>
  cited === read || read.endsWith(cited) || cited.endsWith(read);

/**
 * `wiki_changed_direction` and `memories_cited_in_answer`, from one LLM read of the trajectory
 * and the final report. Both are n/a when the agent never opened the matching kind of file.
 */
export const createRecallUsageEvaluators = (invokeJudge: InvokeDatasetJudge): DatasetJudge[] => {
  const memo = createRunMemo<RecallUsage>();
  const assess = (
    output: InvestigationJudgeOutput,
    judge: JudgeInputs,
    reads: ReturnType<typeof extractRecallReads>
  ): Promise<RecallUsage> =>
    memo(output, async () => {
      const result = await invokeJudge<{
        wiki_influence?: string;
        wiki_reasoning?: string;
        memories_cited?: string[];
        memories_reasoning?: string;
      }>('recall_usage', RecallUsageJudgePrompt, {
        question: judge.question,
        wikiReads: composeRecallReadsText(reads, 'wiki') || '(none)',
        memoryReads: composeRecallReadsText(reads, 'memories') || '(none)',
        answer: judge.answer,
        evidence: judge.evidence,
        trajectory: judge.trajectory,
      });
      const influence = WIKI_INFLUENCE_TYPES.find((type) => type === result.wiki_influence);
      const memoryPaths = reads.filter(({ kind }) => kind === 'memories').map(({ path }) => path);
      const cited = Array.isArray(result.memories_cited) ? result.memories_cited : [];
      return {
        wikiInfluence: influence ?? 'none',
        wikiReasoning: result.wiki_reasoning ?? '',
        citedMemories: memoryPaths.filter((path) =>
          cited.some((each) => typeof each === 'string' && isSamePath(each, path))
        ),
        memoriesReasoning: result.memories_reasoning ?? '',
      };
    });

  const wikiChangedDirection: DatasetJudge = {
    name: WIKI_CHANGED_DIRECTION_EVALUATOR,
    kind: 'LLM',
    direction: 'neutral',
    evaluate: async ({ input, output, expected, metadata }) => {
      const judge = buildJudgeInputs(input, output, expected, metadata);
      const reads = extractRecallReads(output.tool_call_trajectory);
      const wikiFiles = reads.filter(({ kind }) => kind === 'wiki').map(({ path }) => path);
      if (!judge.trajectory || wikiFiles.length === 0) {
        return {
          score: null,
          label: 'n/a',
          explanation: judge.trajectory
            ? 'Investigation did not open any wiki file.'
            : NO_TRAJECTORY_EXPLANATION,
        };
      }
      const usage = await assess(output, judge, reads);
      return {
        score: usage.wikiInfluence === 'redirected' ? 1 : 0,
        label: usage.wikiInfluence,
        explanation: usage.wikiReasoning,
        metadata: { wiki_files: wikiFiles },
      };
    },
  };

  const memoriesCited: DatasetJudge = {
    name: MEMORIES_CITED_EVALUATOR,
    kind: 'LLM',
    direction: 'neutral',
    evaluate: async ({ input, output, expected, metadata }) => {
      const judge = buildJudgeInputs(input, output, expected, metadata);
      const reads = extractRecallReads(output.tool_call_trajectory);
      const memoryFiles = reads.filter(({ kind }) => kind === 'memories').map(({ path }) => path);
      if (!judge.trajectory || !judge.answer || memoryFiles.length === 0) {
        return {
          score: null,
          label: 'n/a',
          explanation: !judge.trajectory
            ? NO_TRAJECTORY_EXPLANATION
            : !judge.answer
              ? 'Investigation produced no answer to evaluate.'
              : 'Investigation did not open any memory file.',
        };
      }
      const usage = await assess(output, judge, reads);
      return {
        score: usage.citedMemories.length,
        label: usage.citedMemories.length > 0 ? 'cited' : 'not_cited',
        explanation: usage.memoriesReasoning,
        metadata: { memories_read: memoryFiles, memories_cited: usage.citedMemories },
      };
    },
  };

  return [wikiChangedDirection, memoriesCited];
};
