/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isPlainObject } from 'lodash';
import type { Logger } from '@kbn/logging';
import { RESOLUTION_RULE_IDS } from '../../../../../../common/domain/resolution_rules/constants';
import {
  AUTOMATED_RESOLUTION_STATE_VERSION,
  type AutomatedResolutionState,
  type PerRuleLastRunStats,
  type PerRuleState,
} from './types';

const isRecord = (value: unknown): value is Record<string, unknown> => isPlainObject(value);

// The watermark is the one field fed back to Elasticsearch (as a range filter), so a
// malformed value is normalized to null (a full re-scan) rather than passed through.
const toWatermark = (value: unknown, logger: Logger): string | null => {
  if (value == null) {
    return null;
  }
  if (typeof value === 'string' && !Number.isNaN(Date.parse(value))) {
    return value;
  }
  logger.warn(`Dropping malformed automated-resolution watermark: ${String(value)}`);
  return null;
};

const toLastRun = (value: unknown): PerRuleLastRunStats | null => {
  if (
    isRecord(value) &&
    typeof value.resolutionsCreated === 'number' &&
    typeof value.skippedAmbiguousBuckets === 'number'
  ) {
    return {
      resolutionsCreated: value.resolutionsCreated,
      skippedAmbiguousBuckets: value.skippedAmbiguousBuckets,
      skippedOversizedBuckets:
        typeof value.skippedOversizedBuckets === 'number' ? value.skippedOversizedBuckets : 0,
      skippedNoopBuckets:
        typeof value.skippedNoopBuckets === 'number' ? value.skippedNoopBuckets : 0,
      cascadeRetargeted: typeof value.cascadeRetargeted === 'number' ? value.cascadeRetargeted : 0,
      cascadesBlocked: typeof value.cascadesBlocked === 'number' ? value.cascadesBlocked : 0,
    };
  }
  return null;
};

const sanitizeLastRun = (value: unknown): PerRuleState['lastRun'] => {
  if (value == null) {
    return null;
  }
  const matcherStats = toLastRun(value);
  if (matcherStats) {
    return matcherStats;
  }
  // related_user (and future non-matcher rules) store a different lastRun
  // shape. Do not coerce those into matcher stats or drop them.
  if (isRecord(value) && !Object.hasOwn(value, 'resolutionsCreated')) {
    return value as PerRuleState['lastRun'];
  }
  return null;
};

const sanitizeRule = (value: unknown, logger: Logger): PerRuleState => {
  const record = isRecord(value) ? value : {};
  return {
    lastProcessedTimestamp: toWatermark(record.lastProcessedTimestamp, logger),
    lastRun: sanitizeLastRun(record.lastRun),
    // Custom rules (lastError: any rule). Dropping any of these is safe: the rule
    // rescans, or runs in a different position next tick.
    ...(typeof record.definitionFingerprint === 'string' && {
      definitionFingerprint: record.definitionFingerprint,
    }),
    ...(typeof record.lastAttemptAt === 'string' && { lastAttemptAt: record.lastAttemptAt }),
    ...(typeof record.lastStartedFirstAt === 'string' && {
      lastStartedFirstAt: record.lastStartedFirstAt,
    }),
    ...(typeof record.lastError === 'string' && { lastError: record.lastError }),
    ...(typeof record.deferredByDeadline === 'boolean' && {
      deferredByDeadline: record.deferredByDeadline,
    }),
    // Failure backoff, any rule. Dropping these only makes a failing rule retry sooner.
    ...(typeof record.lastFailedAt === 'string' && { lastFailedAt: record.lastFailedAt }),
    ...(typeof record.consecutiveFailures === 'number' && {
      consecutiveFailures: record.consecutiveFailures,
    }),
    ...(typeof record.nextAttemptAt === 'string' && { nextAttemptAt: record.nextAttemptAt }),
  };
};

// 2 — email watermark (case-insensitive match)
const EMAIL_WATERMARK_RESET_VERSION = 2;
// 3 — SID watermarks: `local` entities created while windows scanned empty
// feeders, and CrowdStrike same-namespace SID buckets the old guard declined
const SID_WATERMARK_RESET_VERSION = 3;
const SID_WATERMARK_RESET_RULE_IDS = [
  RESOLUTION_RULE_IDS.WINDOWS_SID_BRIDGE,
  RESOLUTION_RULE_IDS.CROWDSTRIKE_SID_BRIDGE,
] as const;
// 4 — SID and Entra GUID watermarks (case-insensitive match)
const LOWERCASE_ID_WATERMARK_RESET_VERSION = 4;
const LOWERCASE_ID_WATERMARK_RESET_RULE_IDS = [
  RESOLUTION_RULE_IDS.WINDOWS_SID_BRIDGE,
  RESOLUTION_RULE_IDS.CROWDSTRIKE_SID_BRIDGE,
  RESOLUTION_RULE_IDS.ENTRA_GUID_BRIDGE,
] as const;

const sanitizeRules = (value: unknown, logger: Logger): Record<string, PerRuleState> => {
  if (!isRecord(value)) {
    return {};
  }
  const rules: Record<string, PerRuleState> = {};
  for (const [id, rule] of Object.entries(value)) {
    rules[id] = sanitizeRule(rule, logger);
  }
  return rules;
};

/**
 * Reshapes the persisted automated-resolution task state into the per-rule map.
 * Runs every cycle, so it must never throw and must be idempotent.
 *
 * In practice there are three real inputs:
 *  - the current `{ version, rules }` shape — passed through when version is current,
 *    which also preserves rule ids this version may not know yet;
 *  - `{ rules }` without `version` — email watermark is reset so case-insensitive
 *    matching can heal pre-existing case-split groups (one-time);
 *  - the original flat `{ lastProcessedTimestamp, lastRun }` — moved into
 *    `rules[email_exact_match]`, then the same email reset applies.
 *
 * Versions below 4 also reset the SID and Entra GUID watermarks once, so
 * entities skipped while those rules compared case-sensitively are re-examined.
 *
 * Anything else (empty / null / garbage) yields an empty map; a rule with no entry
 * backfills on its first run.
 *
 * If a newer Kibana stored `version` above this binary's current version, leave
 * that marker alone. Writing CURRENT over it would re-run the newer node's
 * one-time work when it wakes up. A mixed window can still re-fire *this*
 * version's email reset if an older node drops `version`; that is an extra
 * email rescan, not data loss. Do not hide a sentinel inside `rules` — that
 * map's contract is unknown rule ids pass through.
 */
export function migrate(input: unknown, logger: Logger): AutomatedResolutionState {
  const source = isRecord(input) ? input : {};
  const storedVersion = typeof source.version === 'number' ? source.version : 0;

  if (storedVersion > AUTOMATED_RESOLUTION_STATE_VERSION) {
    const rules = isRecord(source.rules) ? (source.rules as Record<string, PerRuleState>) : {};
    return { version: storedVersion, rules };
  }

  const rules = sanitizeRules(source.rules, logger);
  const emailRuleId = RESOLUTION_RULE_IDS.EMAIL_EXACT_MATCH;

  // Move the legacy flat state into the email rule slot — unless it was already
  // migrated, in which case keep the newer progress (idempotent / crash-retry safe).
  const hasLegacyState =
    Object.hasOwn(source, 'lastProcessedTimestamp') || Object.hasOwn(source, 'lastRun');
  if (hasLegacyState && !Object.hasOwn(rules, emailRuleId)) {
    rules[emailRuleId] = {
      lastProcessedTimestamp: toWatermark(source.lastProcessedTimestamp, logger),
      lastRun: toLastRun(source.lastRun),
    };
  }

  if (storedVersion < EMAIL_WATERMARK_RESET_VERSION && Object.hasOwn(rules, emailRuleId)) {
    const emailState = rules[emailRuleId];
    rules[emailRuleId] = {
      lastProcessedTimestamp: null,
      lastRun: sanitizeLastRun(emailState.lastRun),
    };
  }

  // The SID rules kept advancing their watermarks: windows over empty
  // `windows`/`system` scans after the IdP gate change, CrowdStrike over
  // same-namespace SID buckets the old guard declined. Those entities sit
  // behind the watermark and would never be re-examined without a reset.
  if (storedVersion < SID_WATERMARK_RESET_VERSION) {
    for (const ruleId of SID_WATERMARK_RESET_RULE_IDS) {
      if (!Object.hasOwn(rules, ruleId)) {
        continue;
      }
      const ruleState = rules[ruleId];
      rules[ruleId] = {
        lastProcessedTimestamp: null,
        lastRun: sanitizeLastRun(ruleState.lastRun),
      };
    }
  }

  // The SID and Entra GUID rules compared raw values, so ids that differ only
  // by case never matched and now sit behind the watermark.
  if (storedVersion < LOWERCASE_ID_WATERMARK_RESET_VERSION) {
    for (const ruleId of LOWERCASE_ID_WATERMARK_RESET_RULE_IDS) {
      if (!Object.hasOwn(rules, ruleId)) {
        continue;
      }
      const ruleState = rules[ruleId];
      rules[ruleId] = {
        lastProcessedTimestamp: null,
        lastRun: sanitizeLastRun(ruleState.lastRun),
      };
    }
  }

  return { version: AUTOMATED_RESOLUTION_STATE_VERSION, rules };
}
