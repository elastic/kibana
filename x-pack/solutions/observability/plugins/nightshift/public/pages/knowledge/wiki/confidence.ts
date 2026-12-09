/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { UNOWNED_CLUSTER, type KnowledgeNode } from './knowledge_graph';

export type ConfidenceLevel = 'high' | 'medium' | 'low';

export interface Confidence {
  level: ConfidenceLevel;
  /** In [0, 1]; sorts entries within a level. */
  score: number;
  /** Why, in a sentence: shown on hover. */
  reason: string;
}

export const CONFIDENCE_LEVELS: readonly ConfidenceLevel[] = ['high', 'medium', 'low'];

export const getConfidenceLabel = (level: ConfidenceLevel): string => {
  switch (level) {
    case 'high':
      return i18n.translate('xpack.nightshift.knowledge.confidence.high', {
        defaultMessage: 'High',
      });
    case 'medium':
      return i18n.translate('xpack.nightshift.knowledge.confidence.medium', {
        defaultMessage: 'Medium',
      });
    case 'low':
      return i18n.translate('xpack.nightshift.knowledge.confidence.low', {
        defaultMessage: 'Low',
      });
  }
};

const percent = (value: number) => `${Math.round(value * 100)}%`;

const levelOf = (score: number): ConfidenceLevel =>
  score >= 0.6 ? 'high' : score >= 0.3 ? 'medium' : 'low';

/**
 * One answer to "how sure are we?" for every kind of entry, so the list, the map and the entry
 * itself agree. Each kind brings its own evidence: a person confirming an owner, later runs
 * corroborating a page, or the memory store's own confidence score.
 */
export const confidenceOf = (node: KnowledgeNode): Confidence => {
  // A person saying "this is correct" outweighs what runs inferred, without changing its status.
  const confirmation = node.confirmedBy?.[node.confirmedBy.length - 1];
  if (confirmation) {
    return {
      level: 'high',
      score: 0.95,
      reason: i18n.translate('xpack.nightshift.knowledge.confidence.personConfirmed', {
        defaultMessage: 'Confirmed by {user}',
        values: { user: confirmation.user },
      }),
    };
  }
  if (node.kind === 'memory') {
    const confidence = node.memoryConfidence ?? 0;
    const usefulness = node.memoryUsefulness;
    return {
      level: levelOf(confidence),
      score: confidence,
      reason:
        usefulness !== undefined
          ? i18n.translate('xpack.nightshift.knowledge.confidence.memoryWithUse', {
              defaultMessage: 'Memory confidence {confidence}, usefulness {usefulness}',
              values: { confidence: percent(confidence), usefulness: percent(usefulness) },
            })
          : i18n.translate('xpack.nightshift.knowledge.confidence.memory', {
              defaultMessage: 'Memory confidence {confidence}',
              values: { confidence: percent(confidence) },
            }),
    };
  }

  if (node.kind === 'team' || node.kind === 'service') {
    if (node.certainty === 'confirmed') {
      return {
        level: 'high',
        score: 0.9,
        reason:
          node.kind === 'team'
            ? i18n.translate('xpack.nightshift.knowledge.confidence.teamConfirmed', {
                defaultMessage: 'Confirmed by a person',
              })
            : i18n.translate('xpack.nightshift.knowledge.confidence.ownerConfirmed', {
                defaultMessage: 'Owner confirmed by a person',
              }),
      };
    }
    if (node.kind === 'service' && node.cluster === UNOWNED_CLUSTER) {
      return {
        level: 'low',
        score: 0.1,
        reason: i18n.translate('xpack.nightshift.knowledge.confidence.noOwner', {
          defaultMessage: 'Seen in investigations, no owner yet',
        }),
      };
    }
    return {
      level: 'medium',
      score: 0.45,
      reason: node.source
        ? i18n.translate('xpack.nightshift.knowledge.confidence.suggestedFrom', {
            defaultMessage: 'Discovered from {source}, not confirmed',
            values: { source: node.source },
          })
        : i18n.translate('xpack.nightshift.knowledge.confidence.suggested', {
            defaultMessage: 'Discovered, not confirmed',
          }),
    };
  }

  if (node.kind === 'decision_tree') {
    return node.certainty === 'confirmed'
      ? {
          level: 'high',
          score: 0.85,
          reason: i18n.translate('xpack.nightshift.knowledge.confidence.treeEstablished', {
            defaultMessage: 'Established decision tree',
          }),
        }
      : {
          level: 'medium',
          score: 0.4,
          reason: i18n.translate('xpack.nightshift.knowledge.confidence.treeTentative', {
            defaultMessage: 'Tentative decision tree, not corroborated yet',
          }),
        };
  }

  // Any other wiki page: established pages are trusted, tentative ones earn trust run by run.
  const corroborations = node.corroborations ?? 0;
  if (node.certainty === 'confirmed') {
    return {
      level: 'high',
      score: Math.min(1, 0.7 + corroborations * 0.1),
      reason:
        corroborations > 0
          ? i18n.translate('xpack.nightshift.knowledge.confidence.pageCorroborated', {
              defaultMessage:
                'Established, confirmed by {count, plural, one {# investigation} other {# investigations}}',
              values: { count: corroborations },
            })
          : i18n.translate('xpack.nightshift.knowledge.confidence.pageEstablished', {
              defaultMessage: 'Established',
            }),
    };
  }
  return corroborations > 0
    ? {
        level: 'medium',
        score: 0.35 + Math.min(0.2, corroborations * 0.1),
        reason: i18n.translate('xpack.nightshift.knowledge.confidence.pageTentativeCorroborated', {
          defaultMessage:
            'Tentative, corroborated by {count, plural, one {# investigation} other {# investigations}}',
          values: { count: corroborations },
        }),
      }
    : {
        level: 'low',
        score: 0.2,
        reason: i18n.translate('xpack.nightshift.knowledge.confidence.pageTentative', {
          defaultMessage: 'Tentative, not corroborated yet',
        }),
      };
};

/** What each level means, written from the rules in `confidenceOf`. */
export const getConfidenceMeaning = (level: ConfidenceLevel): string => {
  switch (level) {
    case 'high':
      return i18n.translate('xpack.nightshift.knowledge.confidence.meaning.high', {
        defaultMessage:
          'High: confirmed by a person, established or corroborated by 2+ investigations, an owner someone confirmed, or a memory with 60%+ confidence.',
      });
    case 'medium':
      return i18n.translate('xpack.nightshift.knowledge.confidence.meaning.medium', {
        defaultMessage:
          'Medium: suggested from a source such as PagerDuty, tentative with some corroboration, or a memory with 30–59% confidence.',
      });
    case 'low':
      return i18n.translate('xpack.nightshift.knowledge.confidence.meaning.low', {
        defaultMessage:
          'Low: not corroborated yet, no owner known, or a memory under 30% confidence.',
      });
  }
};

/**
 * Whole-number shares of a total that add up to 100, however the rounding falls (largest remainder).
 * With nothing to share, every level is 0.
 */
export const levelPercentages = (
  levels: Record<ConfidenceLevel, number>
): Record<ConfidenceLevel, number> => {
  const total = levels.high + levels.medium + levels.low;
  if (total <= 0) {
    return { high: 0, medium: 0, low: 0 };
  }
  const exact = CONFIDENCE_LEVELS.map((level) => ({
    level,
    floor: Math.floor((levels[level] / total) * 100),
    rest: ((levels[level] / total) * 100) % 1,
  }));
  let left = 100 - exact.reduce((sum, item) => sum + item.floor, 0);
  for (const item of [...exact].sort((a, b) => b.rest - a.rest)) {
    if (left <= 0) {
      break;
    }
    if (levels[item.level] > 0) {
      item.floor += 1;
      left -= 1;
    }
  }
  return Object.fromEntries(exact.map((item) => [item.level, item.floor])) as Record<
    ConfidenceLevel,
    number
  >;
};
