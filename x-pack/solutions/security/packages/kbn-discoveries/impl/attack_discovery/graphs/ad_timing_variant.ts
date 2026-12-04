/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/*
 * TEST BUILD for security-team#20887 (Attack Discovery generation time). Not for merge.
 *
 * Hard-wires the timing levers that were measured on a local stack, so a cloud deployment built from this branch can be
 * compared with a stock deployment on the same Kibana build:
 *   skipRefine   : the refine node returns the unrefined results without a model call
 *   shortIds     : alert ids (64-hex `_id` values) are replaced by short aliases AL1, AL2, ... in the prompt and mapped back
 *   fastPoll     : the Attack Discovery run step caps its polling backoff at 300 ms
 *   nudge        : the workflow engine asks Task Manager to claim a run task right after scheduling it
 * Not enabled here: noReasoning, explainReasoning, shortDetails (prompt changes that were measured and not recommended, or still open).
 */
import type { Document } from '@langchain/core/documents';
import type { AttackDiscovery } from '@kbn/elastic-assistant-common';

import type { CombinedPrompts } from '.';

export interface AdTimingVariant {
  name?: string;
  skipRefine?: boolean;
  shortIds?: boolean;
  noReasoning?: boolean;
  /** rewords "Show your reasoning" to "Explain your analysis" (the wording of the open fix for Opus 5.5 content-filter refusals) */
  explainReasoning?: boolean;
  shortDetails?: boolean;
  /** overhead levers (not graph levers): see poll_for_workflow_completion and the workflow engine patch */
  fastPoll?: boolean;
  nudge?: boolean;
}

export const AD_TIMING_LEVERS: Readonly<AdTimingVariant> = {
  name: 'levers-hard-wired',
  skipRefine: true,
  shortIds: true,
  fastPoll: true,
  nudge: true,
};

export const readAdTimingVariant = (): AdTimingVariant => AD_TIMING_LEVERS;

const REASONING_DEFAULT =
  '- Think through the problem step by step. Show your reasoning before the json output section. This is the only output that is allowed outside of the defined json schema.';
const REASONING_REFINE =
  '- Think through the problem step by step. Show your reasoning before the JSON output section.';
const LIMITS_DEFAULT =
  'LIMIT the details markdown to 2750 characters and summary to 200 characters!';

export const applyPromptVariant = (
  prompts: CombinedPrompts,
  variant: AdTimingVariant
): { prompts: CombinedPrompts; applied: string[]; notApplied: string[] } => {
  let { default: defaultPrompt, refine } = prompts;
  const applied: string[] = [];
  const notApplied: string[] = [];
  const swap = (text: string, from: string, to: string, label: string): string => {
    if (text.includes(from)) {
      applied.push(label);
      return text.replace(from, to);
    }
    notApplied.push(label);
    return text;
  };
  if (variant.noReasoning) {
    defaultPrompt = swap(
      defaultPrompt,
      REASONING_DEFAULT,
      '- Output only the JSON. Do not write any reasoning or other text outside the JSON.',
      'noReasoning:default'
    );
    refine = swap(
      refine,
      REASONING_REFINE,
      '- Output only the JSON. Do not write any reasoning or other text outside the JSON.',
      'noReasoning:refine'
    );
  }
  if (variant.explainReasoning && !variant.noReasoning) {
    defaultPrompt = swap(
      defaultPrompt,
      REASONING_DEFAULT,
      REASONING_DEFAULT.replace('Show your reasoning', 'Explain your analysis'),
      'explainReasoning:default'
    );
    refine = swap(
      refine,
      REASONING_REFINE,
      REASONING_REFINE.replace('Show your reasoning', 'Explain your analysis'),
      'explainReasoning:refine'
    );
  }
  if (variant.shortDetails) {
    defaultPrompt = swap(
      defaultPrompt,
      LIMITS_DEFAULT,
      'LIMIT the details markdown to 500 characters and summary to 150 characters!',
      'shortDetails:default'
    );
  }
  return { prompts: { ...prompts, default: defaultPrompt, refine }, applied, notApplied };
};

const ID_LINE = /(^|\n)(_id,)([0-9a-f]{64})(?=\n|$)/;
const HEX_TOKEN = /[0-9a-f]{64}/g;
const PREFIX_CANDIDATES = ['A', 'AL', 'ID'];

const withoutIdLine = (content: string): string => content.replace(ID_LINE, '$1');

/** First alias prefix whose numbered form does not already occur in the alert text (outside the `_id` line). */
export const choosePrefix = (alerts: Document[]): string =>
  PREFIX_CANDIDATES.find(
    (prefix) =>
      !alerts.some((doc) => new RegExp(`\\b${prefix}\\d+\\b`).test(withoutIdLine(doc.pageContent)))
  ) ?? 'ZZ';

/** Number of 64-hex tokens left in the prompt text after the `_id` lines are aliased (hashes, file names). */
export const countOtherHexTokens = (alerts: Document[]): number =>
  alerts.reduce(
    (sum, doc) => sum + (withoutIdLine(doc.pageContent).match(HEX_TOKEN)?.length ?? 0),
    0
  );

export const aliasAlertIds = (
  alerts: Document[]
): { alerts: Document[]; aliasToToken: Map<string, string>; prefix: string } => {
  const aliasToToken = new Map<string, string>();
  const prefix = choosePrefix(alerts);
  const aliased = alerts.map((doc, index) => {
    const alias = `${prefix}${index + 1}`;
    const pageContent = doc.pageContent.replace(
      ID_LINE,
      (_match: string, before: string, key: string, token: string) => {
        aliasToToken.set(alias, token);
        return `${before}${key}${alias}`;
      }
    );
    return { ...doc, pageContent } as Document;
  });
  return { alerts: aliased, aliasToToken, prefix };
};

/** Tolerates quotes, backticks, brackets, trailing punctuation and lower case around an alias the model wrote. */
export const normalizeAlias = (id: string): string =>
  id
    .trim()
    .replace(/^[`'"\[(]+|[`'"\]),.;:]+$/g, '')
    .toUpperCase();

export interface RestoreStats {
  restored: number;
  restoredAfterNormalizing: number;
  unknown: number;
  aliasesInText: number;
}

/** Removes alias citations such as "(AL8-AL9)" or "AL12" that the model sometimes writes into the text fields. */
export const scrubAliasesInText = (
  text: string,
  prefix: string
): { text: string; removed: number } => {
  let removed = 0;
  const token = `${prefix}\\d+`;
  const group = new RegExp(
    `\\s*\\((?:\\s*\\b${token}\\b\\s*(?:[,;\u2013\u2014-]|and|&)?\\s*)+\\)`,
    'g'
  );
  const bare = new RegExp(`\\s*\\b${token}\\b`, 'g');
  const out = text
    .replace(group, () => {
      removed += 1;
      return '';
    })
    .replace(bare, () => {
      removed += 1;
      return '';
    });
  return { text: out, removed };
};

export const restoreAlertIdsWithStats = (
  insights: AttackDiscovery[] | null,
  aliasToToken: Map<string, string>
): { insights: AttackDiscovery[] | null; stats: RestoreStats } => {
  const stats: RestoreStats = {
    restored: 0,
    restoredAfterNormalizing: 0,
    unknown: 0,
    aliasesInText: 0,
  };
  if (insights == null) {
    return { insights: null, stats };
  }
  const [firstAlias] = [...aliasToToken.keys()];
  const aliasPrefix = firstAlias != null ? firstAlias.replace(/\d+$/, '') : null;
  const restored = insights.map((insight) => {
    const alertIds = (insight.alertIds ?? []).map((id) => {
      const direct = aliasToToken.get(id);
      if (direct != null) {
        stats.restored += 1;
        return direct;
      }
      const normalized = aliasToToken.get(normalizeAlias(id));
      if (normalized != null) {
        stats.restoredAfterNormalizing += 1;
        return normalized;
      }
      stats.unknown += 1;
      return id;
    });
    let scrubbed = {};
    if (aliasPrefix != null) {
      const fields = [
        'title',
        'summaryMarkdown',
        'detailsMarkdown',
        'entitySummaryMarkdown',
      ] as const;
      const next: Record<string, string> = {};
      fields.forEach((field) => {
        const value = insight[field];
        if (typeof value === 'string') {
          const result = scrubAliasesInText(value, aliasPrefix);
          stats.aliasesInText += result.removed;
          next[field] = result.text;
        }
      });
      scrubbed = next;
    }
    return { ...insight, ...scrubbed, alertIds };
  });
  return { insights: restored, stats };
};

export const restoreAlertIds = (
  insights: AttackDiscovery[] | null,
  aliasToToken: Map<string, string>
): AttackDiscovery[] | null => restoreAlertIdsWithStats(insights, aliasToToken).insights;
