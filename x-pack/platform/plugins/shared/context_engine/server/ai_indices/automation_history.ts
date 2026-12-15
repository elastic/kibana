/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AiIndexAutomation } from '../../common/http_api/ai_indices';
import { getSpendPeriod } from '../../common/spend';

/**
 * A period during which an automation was attached to an AI index. Storage-internal: only spend
 * reads it. A missing `attached_at` means the start is unknown and counts from the start of the
 * window; a missing `removed_at` means the automation is still attached.
 */
export interface AiIndexAutomationInterval extends AiIndexAutomation {
  attached_at?: string;
  removed_at?: string;
}

const isSameAutomation = (a: AiIndexAutomation, b: AiIndexAutomation) =>
  a.type === b.type && a.value === b.value;

/**
 * Derives the attachment history of a document write by comparing the automations stored with
 * the ones being written. Intervals that closed before the window of `now` are pruned, since no
 * spend window can reach them again.
 */
export const deriveAutomationHistory = ({
  history = [],
  previousAutomations,
  nextAutomations,
  previousModifiedAt,
  now,
}: {
  history?: readonly AiIndexAutomationInterval[];
  /** `undefined` when the document is new. */
  previousAutomations: readonly AiIndexAutomation[] | undefined;
  nextAutomations: readonly AiIndexAutomation[];
  /**
   * When the stored document was last written. An open interval whose automation is not being
   * kept and was not active in the stored document (written by a node that did not close it)
   * ends then.
   */
  previousModifiedAt?: string;
  now: Date;
}): AiIndexAutomationInterval[] => {
  const windowStart = new Date(getSpendPeriod(now).start).getTime();
  const nowIso = now.toISOString();
  const intervals = history.filter(
    ({ removed_at: removedAt }) => removedAt === undefined || Date.parse(removedAt) >= windowStart
  );
  const hasOpenInterval = (automation: AiIndexAutomation) =>
    intervals.some(
      (entry) => isSameAutomation(entry, automation) && entry.removed_at === undefined
    );

  for (const automation of previousAutomations ?? []) {
    if (!hasOpenInterval(automation)) {
      intervals.push({ type: automation.type, value: automation.value });
    }
  }

  const previous = previousAutomations ?? [];
  const result = intervals.map((entry) => {
    if (entry.removed_at !== undefined) {
      return entry;
    }
    const isNext = nextAutomations.some((automation) => isSameAutomation(automation, entry));
    const wasActive = previous.some((automation) => isSameAutomation(automation, entry));
    if (isNext && wasActive) {
      return entry;
    }
    // An open interval of an automation that was not active in the stored document was left open
    // by a writer that did not record the detach.
    return { ...entry, removed_at: wasActive ? nowIso : (previousModifiedAt ?? nowIso) };
  });

  for (const automation of nextAutomations) {
    if (!previous.some((entry) => isSameAutomation(entry, automation))) {
      result.push({ type: automation.type, value: automation.value, attached_at: nowIso });
    }
  }
  return result;
};
