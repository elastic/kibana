/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// The rule cards that the Detection Watch workers (Rule Tuning and Rule Coverage) attach for an
// existing rule. Each is a prefix: every `security.rule` attachment in
// rule_tuning/tuning_review.yaml and rule_coverage/coverage_review.yaml has one of these ids, or
// one of them followed by `-` and a suffix (the rule id, the execution id of the review that
// re-added a card an analyst had removed, or both).
export const DETECTION_WATCH_RULE_ATTACHMENT_ID_PREFIXES: readonly string[] = [
  'tuned-rule',
  'coverage-rule',
];

/** Whether a Detection Watch worker added the rule attachment to an investigation, where a rule changes only through a proposal. */
export const isDetectionWatchRuleAttachmentId = (attachmentId: string): boolean =>
  DETECTION_WATCH_RULE_ATTACHMENT_ID_PREFIXES.some(
    (prefix) => attachmentId === prefix || attachmentId.startsWith(`${prefix}-`)
  );
