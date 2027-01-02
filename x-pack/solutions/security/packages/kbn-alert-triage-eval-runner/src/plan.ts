/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CorpusRecord, Kind, Split } from '@kbn/alert-triage-testbed';
import { sha256 } from '@kbn/alert-triage-testbed';
import { buildDecisionRequest } from './decision_input';
import type {
  ChoiceOrder,
  DecisionContext,
  DecisionDefinition,
  DecisionFieldSet,
  ExtraQuestion,
  StateFormat,
  VerdictType,
} from './decision_input';
import type { EnrichmentSetting, KnownToOrgSetting } from './enrichment';
import type { HistorySetting } from './history';
import { corpusHistoryDetailLinesOf, corpusHistoryLinesOf } from './corpus_history';
import { priorLinesOf } from './prior_verdicts';
import type { PriorSetting } from './prior_verdicts';
import { buildPrompt } from './product_prompt';
import type { Arm } from './product_prompt';

export type Target = 'decision' | 'llm';

export interface PlanOptions {
  target: Target;
  split: Split;
  kinds?: Kind[];
  limit?: number;
  seed: string;
  includeMiddle: boolean;
  batchSize: number;
  repeats: number;
  fields: DecisionFieldSet[];
  contexts: DecisionContext[];
  redact: boolean[];
  arms: Arm[];
  esql: boolean[];
  definition?: DecisionDefinition;
  notEnoughEvidence?: boolean;
  choiceOrder?: ChoiceOrder;
  state?: StateFormat;
  extraQuestions?: readonly ExtraQuestion[];
  verdictType?: VerdictType;
  histories?: HistorySetting[];
  enrichments?: EnrichmentSetting[];
  knownToOrg?: KnownToOrgSetting;
  inventoryNote?: boolean;
  priors?: PriorSetting[];
  corpusHistory?: boolean;
  historyDetail?: number;
}

export interface PlannedRequest {
  requestId: string;
  variantKey: string;
  recordIds: string[];
  input: string;
  questions?: Record<string, Record<string, unknown>>;
  extraQuestions?: readonly string[];
  verdictType?: VerdictType;
  approxTokens: number;
  overLimit: boolean;
  missing: string[];
}

export interface VariantSummary {
  variantKey: string;
  requests: number;
  calls: number;
  totalTokens: number;
  maxTokens: number;
  overLimit: number;
  missingContext: number;
}

export interface Plan {
  requests: PlannedRequest[];
  variants: VariantSummary[];
  records: number;
  calls: number;
  repeats: number;
  batchSize: number;
  target: Target;
  split: Split;
}

export const sampleOf = (records: CorpusRecord[], limit: number, seed: string): CorpusRecord[] => {
  const byTruth = new Map<string, CorpusRecord[]>();
  for (const record of records) {
    byTruth.set(record.truth, [...(byTruth.get(record.truth) ?? []), record]);
  }
  const queues = [...byTruth.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, group]) =>
      group
        .map((record) => ({ record, order: sha256(`${seed}|${record.id}`) }))
        .sort((a, b) => a.order.localeCompare(b.order))
        .map(({ record }) => record)
    );
  const picked: CorpusRecord[] = [];
  for (
    let round = 0;
    picked.length < limit && queues.some((queue) => round < queue.length);
    round++
  ) {
    for (const queue of queues) {
      if (picked.length < limit && round < queue.length) picked.push(queue[round]);
    }
  }
  return picked;
};

export const selectRecords = (records: CorpusRecord[], options: PlanOptions): CorpusRecord[] => {
  const kept = records.filter(
    (record) =>
      record.split === options.split &&
      (options.includeMiddle || record.truth !== 'expected_middle') &&
      (!options.kinds?.length || options.kinds.includes(record.kind))
  );
  return options.limit ? sampleOf(kept, options.limit, options.seed) : kept;
};

export const batchesOf = (records: CorpusRecord[], batchSize: number): CorpusRecord[][] => {
  const byRule = new Map<string, CorpusRecord[]>();
  for (const record of records) {
    byRule.set(record.rule.uuid, [...(byRule.get(record.rule.uuid) ?? []), record]);
  }
  return [...byRule.values()].flatMap((group) =>
    Array.from({ length: Math.ceil(group.length / batchSize) }, (_, at) =>
      group.slice(at * batchSize, (at + 1) * batchSize)
    )
  );
};

const designSuffixOf = (
  options: PlanOptions,
  history?: HistorySetting,
  enrichment?: EnrichmentSetting,
  prior?: PriorSetting
): string =>
  [
    options.definition && options.definition !== 'input' ? `def=${options.definition}` : '',
    options.notEnoughEvidence ? 'choices=3' : '',
    options.choiceOrder && options.choiceOrder !== 'attack_first'
      ? `order=${options.choiceOrder}`
      : '',
    options.state && options.state !== 'lines' ? `state=${options.state}` : '',
    options.verdictType && options.verdictType !== 'choice' ? `verdict=${options.verdictType}` : '',
    options.extraQuestions?.length ? `q=${options.extraQuestions.join('+')}` : '',
    history ? `history=${history}` : '',
    options.corpusHistory ? 'history=corpus' : '',
    options.historyDetail ? `history_detail=${options.historyDetail}` : '',
    enrichment ? `enrichment=${enrichment}` : '',
    options.knownToOrg ? `known=${options.knownToOrg}` : '',
    options.inventoryNote ? 'note=inventory' : '',
    prior ? `priors=${prior}` : '',
  ]
    .filter(Boolean)
    .map((part) => `|${part}`)
    .join('');

const variantsOf = (
  options: PlanOptions,
  corpus: CorpusRecord[],
  scored: CorpusRecord[]
): Array<{
  key: string;
  build: (b: CorpusRecord[]) => Omit<PlannedRequest, 'requestId' | 'variantKey' | 'recordIds'>;
}> => {
  if (options.target === 'llm') {
    return options.arms.flatMap((arm) =>
      options.esql.map((includeEsql) => ({
        key: `llm|arm=${arm}|esql=${includeEsql ? 'on' : 'off'}|batch=${options.batchSize}`,
        build: (batch: CorpusRecord[]) => {
          const built = buildPrompt(batch, { arm, includeEsql });
          return {
            input: built.prompt,
            approxTokens: built.approxTokens,
            overLimit: false,
            missing: built.missing,
          };
        },
      }))
    );
  }
  const histories: Array<HistorySetting | undefined> = options.histories?.length
    ? options.histories
    : [undefined];
  const enrichments: Array<EnrichmentSetting | undefined> = options.enrichments?.length
    ? options.enrichments
    : [undefined];
  const priors: Array<PriorSetting | undefined> = options.priors?.length
    ? options.priors
    : [undefined];
  const counts = options.corpusHistory ? corpusHistoryLinesOf(corpus) : undefined;
  const detail = options.historyDetail
    ? corpusHistoryDetailLinesOf(corpus, options.historyDetail)
    : undefined;
  const corpusHistoryLines =
    counts || detail
      ? new Map(
          corpus.map((record) => [
            record.id,
            [...(counts?.get(record.id) ?? []), ...(detail?.get(record.id) ?? [])],
          ])
        )
      : undefined;
  return priors.flatMap((prior) => {
    const priorLines = prior
      ? new Map(scored.map((record) => [record.id, priorLinesOf(record, corpus, prior)]))
      : undefined;
    return histories.flatMap((history) =>
      enrichments.flatMap((enrichment) =>
        options.fields.flatMap((fields) =>
          options.contexts.flatMap((context) =>
            options.redact.map((redact) => ({
              key: `decision|fields=${fields}|context=${context}|redact=${redact ? 'on' : 'off'}${designSuffixOf(options, history, enrichment, prior)}|batch=${options.batchSize}`,
              build: (batch: CorpusRecord[]) => {
                const built = buildDecisionRequest(batch, {
                  fields,
                  context,
                  redact,
                  definition: options.definition,
                  notEnoughEvidence: options.notEnoughEvidence,
                  choiceOrder: options.choiceOrder,
                  state: options.state,
                  extraQuestions: options.extraQuestions,
                  verdictType: options.verdictType,
                  history,
                  enrichment,
                  knownToOrg: options.knownToOrg,
                  inventoryNote: options.inventoryNote,
                  priorLines,
                  corpusHistoryLines,
                });
                return {
                  input: built.input,
                  questions: built.questions,
                  extraQuestions: options.extraQuestions,
                  verdictType: options.verdictType,
                  approxTokens: built.approxTokens,
                  overLimit: built.overLimit,
                  missing: built.missing,
                };
              },
            }))
          )
        )
      )
    );
  });
};

const summarizeVariant = (
  variantKey: string,
  requests: PlannedRequest[],
  repeats: number
): VariantSummary => ({
  variantKey,
  requests: requests.length,
  calls: requests.length * repeats,
  totalTokens: requests.reduce((sum, request) => sum + request.approxTokens, 0) * repeats,
  maxTokens: Math.max(0, ...requests.map((request) => request.approxTokens)),
  overLimit: requests.filter((request) => request.overLimit).length,
  missingContext: requests.filter((request) => request.missing.length > 0).length,
});

export const buildPlan = (records: CorpusRecord[], options: PlanOptions): Plan => {
  const selected = selectRecords(records, options);
  const batches = batchesOf(selected, options.batchSize);
  const requests = variantsOf(options, records, selected).flatMap(({ key, build }) =>
    batches.map((batch) => {
      const recordIds = batch.map((record) => record.id);
      return {
        requestId: sha256(`${key}\n${recordIds.join('\n')}`).slice(0, 16),
        variantKey: key,
        recordIds,
        ...build(batch),
      };
    })
  );
  const variants = [...new Set(requests.map((request) => request.variantKey))].map((key) =>
    summarizeVariant(
      key,
      requests.filter((request) => request.variantKey === key),
      options.repeats
    )
  );
  return {
    requests,
    variants,
    records: selected.length,
    calls: requests.length * options.repeats,
    repeats: options.repeats,
    batchSize: options.batchSize,
    target: options.target,
    split: options.split,
  };
};
