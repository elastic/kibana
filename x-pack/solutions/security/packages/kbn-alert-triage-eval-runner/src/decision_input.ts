/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CorpusRecord } from '@kbn/alert-triage-testbed';
import {
  ANALYSIS_FIELDS,
  ABLATIONS,
  DECISION_CHOICES,
  DECISION_INSTRUCTIONS,
  DECISION_RULES,
  EXTENDED_FIELD_PREFIXES,
  EXTRA_QUESTION_TEXT,
  FALSE_POSITIVE_DEFINITION,
  IDENTIFIER_FIELDS,
  IDENTIFIER_PREFIXES,
  NOVELTY_FIELD_PREFIXES,
  INTEGRATION_FIELD_PREFIXES,
  NOT_ENOUGH_EVIDENCE_CHOICE,
  TACTIC_CRITERIA,
  TRUE_POSITIVE_DEFINITION,
} from './decision_input_text';
import { enrichmentLinesOf, knownToOrgLinesOf } from './enrichment';
import type { EnrichmentSetting, KnownToOrgSetting } from './enrichment';
import { historyLinesOf } from './history';
import type { HistorySetting } from './history';
import { falsePositiveSectionOf } from './product_prompt';

export const DECISION_CONTEXTS = [
  'name',
  'product',
  'query',
  'false_positives',
  'guide',
  'criteria',
] as const;
export type DecisionContext = (typeof DECISION_CONTEXTS)[number];

export const DECISION_FIELD_SETS = [
  'analysis',
  'analysis_integration',
  'analysis_extended',
  'analysis_extended_no_user_agent',
  'analysis_extended_no_place',
  'analysis_extended_no_auth',
  'analysis_extended_no_names',
  'analysis_novelty',
] as const;
export type DecisionFieldSet = (typeof DECISION_FIELD_SETS)[number];

export const MAX_VALUE_CHARS = 2000;
export const MAX_EXTRA_VALUE_CHARS = 300;
export const MAX_EXTRA_FIELDS = 40;
export const ENDPOINT_TOKEN_LIMIT = 8191;
export const CHARS_PER_TOKEN = 2.2;

export const DECISION_DEFINITIONS = ['input', 'choices', 'both'] as const;
export type DecisionDefinition = (typeof DECISION_DEFINITIONS)[number];

export const CHOICE_ORDERS = ['attack_first', 'attack_last'] as const;
export type ChoiceOrder = (typeof CHOICE_ORDERS)[number];

export const STATE_FORMATS = ['lines', 'json'] as const;
export type StateFormat = (typeof STATE_FORMATS)[number];

export const EXTRA_QUESTIONS = ['routine_admin', 'indicator_present', 'steering_attempt'] as const;
export type ExtraQuestion = (typeof EXTRA_QUESTIONS)[number];

export const VERDICT_TYPES = ['choice', 'predicate', 'score'] as const;
export type VerdictType = (typeof VERDICT_TYPES)[number];

export const SCORE_LEVELS = ['harmless', 'unusual', 'suspicious', 'malicious'] as const;

export interface DecisionOptions {
  fields: DecisionFieldSet;
  redact: boolean;
  context: DecisionContext;
  definition?: DecisionDefinition;
  notEnoughEvidence?: boolean;
  choiceOrder?: ChoiceOrder;
  state?: StateFormat;
  extraQuestions?: readonly ExtraQuestion[];
  verdictType?: VerdictType;
  history?: HistorySetting;
  enrichment?: EnrichmentSetting;
  knownToOrg?: KnownToOrgSetting;
  inventoryNote?: boolean;
  priorLines?: ReadonlyMap<string, readonly FieldLine[]>;
  corpusHistoryLines?: ReadonlyMap<string, readonly FieldLine[]>;
}

export interface DecisionRequest {
  input: string;
  questions: Record<string, Record<string, unknown>>;
  approxTokens: number;
  overLimit: boolean;
  missing: string[];
}

const asText = (value: unknown): string | undefined => {
  if (value === undefined || value === null || value === '') return undefined;
  if (Array.isArray(value) && value.length === 0) return undefined;
  const text = Array.isArray(value)
    ? value.join(', ')
    : typeof value === 'object'
      ? JSON.stringify(value)
      : String(value);
  return text.length > MAX_VALUE_CHARS ? `${text.slice(0, MAX_VALUE_CHARS)}...` : text;
};

const analysisFields: ReadonlySet<string> = new Set(ANALYSIS_FIELDS);
const identifierFields: ReadonlySet<string> = new Set(IDENTIFIER_FIELDS);

const isIdentifier = (field: string): boolean =>
  identifierFields.has(field) || IDENTIFIER_PREFIXES.some((prefix) => field.startsWith(prefix));

const placeholderKind = (field: string): string => {
  if (field.endsWith('.ip')) return 'ip';
  if (field.startsWith('host.')) return 'host';
  if (field === 'cloud.account.id' || field === 'github.org' || field.endsWith('.arn')) {
    return 'account';
  }
  return 'user';
};

const makePseudonymizer = (): ((field: string, text: string) => string) => {
  const seen = new Map<string, string>();
  const counts = new Map<string, number>();
  return (field, text) => {
    const kind = placeholderKind(field);
    const key = `${kind}\u0000${text}`;
    const known = seen.get(key);
    if (known !== undefined) return known;
    const next = (counts.get(kind) ?? 0) + 1;
    counts.set(kind, next);
    const placeholder = `${kind}_${next}`;
    seen.set(key, placeholder);
    return placeholder;
  };
};

type FieldLine = readonly [field: string, text: string];

const analysisLines = (alert: CorpusRecord['alert']): FieldLine[] =>
  ANALYSIS_FIELDS.flatMap((field): FieldLine[] => {
    const text = asText(alert[field]);
    return text === undefined ? [] : [[field, text]];
  });

const isExcluded = (field: string, excluded: readonly string[]): boolean =>
  excluded.some((entry) => (entry.endsWith('.') ? field.startsWith(entry) : field === entry));

const extraLines = (
  alert: CorpusRecord['alert'],
  prefixes: readonly string[],
  excluded: readonly string[]
): FieldLine[] =>
  Object.keys(alert)
    .filter(
      (field) =>
        !analysisFields.has(field) &&
        prefixes.some((prefix) => field.startsWith(prefix)) &&
        !isExcluded(field, excluded)
    )
    .sort((a, b) => a.localeCompare(b))
    .flatMap((field): FieldLine[] => {
      const text = asText(alert[field]);
      if (text === undefined) return [];
      return [
        [
          field,
          text.length > MAX_EXTRA_VALUE_CHARS ? `${text.slice(0, MAX_EXTRA_VALUE_CHARS)}...` : text,
        ],
      ];
    })
    .slice(0, MAX_EXTRA_FIELDS);

const capitalized = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

const choicesOf = (options: DecisionOptions): Record<string, string> => {
  const inChoices = (options.definition ?? 'input') !== 'input';
  const pairs: Array<[string, string]> = [
    [
      'true_positive',
      inChoices ? capitalized(TRUE_POSITIVE_DEFINITION) : DECISION_CHOICES.true_positive,
    ],
    [
      'false_positive',
      inChoices ? capitalized(FALSE_POSITIVE_DEFINITION) : DECISION_CHOICES.false_positive,
    ],
  ];
  if (options.choiceOrder === 'attack_last') pairs.reverse();
  if (options.notEnoughEvidence) pairs.push(['not_enough_evidence', NOT_ENOUGH_EVIDENCE_CHOICE]);
  return Object.fromEntries(pairs);
};

export const INVENTORY_NOTE =
  'Lines that start with inventory. say whether an address or an account is known to the organisation. Being known does not make the activity harmless, because known accounts and addresses can be compromised. Judge the activity itself.';

const verdictInstruction = (
  number: number,
  definition: DecisionDefinition,
  inventoryNote?: boolean
): string =>
  [
    definition === 'input'
      ? `Judge Alert ${number} only, using the instructions and context above.`
      : `Judge Alert ${number} only. ${DECISION_RULES}`,
    inventoryNote ? INVENTORY_NOTE : '',
  ]
    .filter(Boolean)
    .join(' ');

const extraPrefixesOf = (fields: DecisionFieldSet): readonly string[] =>
  fields === 'analysis_integration'
    ? INTEGRATION_FIELD_PREFIXES
    : [
        ...INTEGRATION_FIELD_PREFIXES,
        ...EXTENDED_FIELD_PREFIXES,
        ...(fields === 'analysis_novelty' ? NOVELTY_FIELD_PREFIXES : []),
      ];

const excludedOf = (fields: DecisionFieldSet): readonly string[] =>
  fields in ABLATIONS ? ABLATIONS[fields as keyof typeof ABLATIONS] : [];

const verdictQuestionOf = (number: number, options: DecisionOptions): Record<string, unknown> => {
  const type = options.verdictType ?? 'choice';
  if (type === 'predicate') {
    return {
      type,
      instructions: `Alert ${number} only. True or false: ${TRUE_POSITIVE_DEFINITION}`,
    };
  }
  if (type === 'score') {
    return {
      type,
      instructions: `Alert ${number} only. How concerning is the evidence in this alert to a competent analyst?`,
      levels: [...SCORE_LEVELS],
    };
  }
  return {
    type,
    instructions: verdictInstruction(number, options.definition ?? 'input', options.inventoryNote),
    choices: { ...choicesOf(options) },
  };
};

const questionsOf = (count: number, options: DecisionOptions): DecisionRequest['questions'] => {
  const extras = options.extraQuestions ?? [];
  return Object.fromEntries(
    Array.from({ length: count }, (_unused, index) => index + 1).flatMap((number) => [
      [`alert_${number}`, verdictQuestionOf(number, options)],
      ...extras.map((id) => [
        `alert_${number}_${id}`,
        {
          type: 'choice',
          instructions: `Alert ${number} only. ${EXTRA_QUESTION_TEXT[id].instruction}`,
          choices: { ...EXTRA_QUESTION_TEXT[id].choices },
        },
      ]),
    ])
  );
};

const contextLinesOf = (
  first: CorpusRecord,
  context: DecisionContext
): { lines: string[]; missing: string[] } => {
  const { rule } = first;
  const lines: string[] = [];
  const missing: string[] = [];
  if (context !== 'name') {
    if (rule.description) lines.push(`Rule description: ${rule.description}`);
    if (rule.mitre.length) {
      lines.push(
        `MITRE ATT&CK: ${rule.mitre.map((entry) => `${entry.tactic} / ${entry.technique}`).join('; ')}`
      );
    }
  }
  if (context === 'query' || context === 'false_positives' || context === 'guide') {
    if (rule.query) lines.push(`Rule query (${rule.language ?? 'unknown'}): ${rule.query}`);
    else missing.push('query');
  }
  if (context === 'false_positives') {
    if (rule.falsePositives?.length) {
      lines.push(`Known false positives: ${rule.falsePositives.join(' ')}`);
    } else missing.push('false_positives');
  }
  if (context === 'criteria') {
    const tactics = [...new Set(rule.mitre.map((entry) => entry.tactic))].filter(
      (tactic) => tactic in TACTIC_CRITERIA
    );
    if (tactics.length) {
      lines.push(
        ...tactics.flatMap((tactic) => [
          `Typical of an attack (${tactic}): ${TACTIC_CRITERIA[tactic].attack}.`,
          `Typical of normal operation (${tactic}): ${TACTIC_CRITERIA[tactic].benign}.`,
        ])
      );
    } else missing.push('tactic_criteria');
  }
  if (context === 'guide') {
    const section = falsePositiveSectionOf(rule.investigationGuide);
    if (section) lines.push(`Investigation guide, false positive analysis:\n${section}`);
    else missing.push('guide_section');
  }
  return { lines, missing };
};

export const buildDecisionRequest = (
  records: CorpusRecord[],
  options: DecisionOptions
): DecisionRequest => {
  if (!records.length) throw new Error('a request needs at least one alert');
  const [first] = records;
  if (records.some((record) => record.rule.uuid !== first.rule.uuid)) {
    throw new Error('a request holds the alerts of one rule; got alerts of several rules');
  }
  const pseudonymize = makePseudonymizer();
  const valueOf = ([field, text]: FieldLine): string =>
    options.redact && isIdentifier(field) ? pseudonymize(field, text) : text;
  const show = (line: FieldLine): string => `- ${line[0]}: ${valueOf(line)}`;
  const blocks = records.map((record, index) => {
    const lines = [
      ...analysisLines(record.alert),
      ...(options.fields === 'analysis'
        ? []
        : extraLines(record.alert, extraPrefixesOf(options.fields), excludedOf(options.fields))),
      ...(options.history ? historyLinesOf(record, options.history) : []),
      ...(options.enrichment ? enrichmentLinesOf(record, options.enrichment) : []),
      ...(options.knownToOrg ? knownToOrgLinesOf(record, options.knownToOrg) : []),
      ...(options.corpusHistoryLines?.get(record.id) ?? []),
      ...(options.priorLines?.get(record.id) ?? []),
    ];
    if (options.state === 'json') {
      const shown = Object.fromEntries(lines.map((line) => [line[0], valueOf(line)]));
      return `Alert ${index + 1}: ${JSON.stringify(shown)}`;
    }
    return `Alert ${index + 1}:\n${lines.map(show).join('\n')}`;
  });
  const context = contextLinesOf(first, options.context);
  const head = [
    ...((options.definition ?? 'input') === 'choices'
      ? []
      : [`Instructions: ${DECISION_INSTRUCTIONS}`]),
    `Rule: ${first.rule.name}`,
    ...context.lines,
  ];
  const input = `${head.join('\n')}\n\n${blocks.join('\n\n')}`;
  const questions = questionsOf(records.length, options);
  const approxTokens = Math.ceil(
    (input.length + JSON.stringify(questions).length) / CHARS_PER_TOKEN
  );
  return {
    input,
    questions,
    approxTokens,
    overLimit: approxTokens > ENDPOINT_TOKEN_LIMIT,
    missing: context.missing,
  };
};
