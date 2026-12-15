/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const SLACK_CHANNEL_RULES_MAX = 20;

/** Longest prefix, so a pattern (prefix plus `*`) is at most 80 characters. */
export const SLACK_CHANNEL_RULE_PREFIX_MAX_LENGTH = 79;

const PREFIX_REGEX = new RegExp(`^[a-z0-9_-]{1,${SLACK_CHANNEL_RULE_PREFIX_MAX_LENGTH}}$`);

/** A stored pattern: a lowercase prefix and a mandatory trailing `*`. A bare `*` is not one. */
export const SLACK_CHANNEL_RULE_PATTERN_REGEX = new RegExp(
  `^[a-z0-9_-]{1,${SLACK_CHANNEL_RULE_PREFIX_MAX_LENGTH}}\\*$`
);

export const isValidChannelRulePrefix = (prefix: string): boolean => PREFIX_REGEX.test(prefix);

export const normalizeChannelRulePrefix = (input: string): string =>
  input.trim().replace(/^#/, '').replace(/\*$/, '').toLowerCase();

export const toChannelRulePattern = (prefix: string): string => `${prefix}*`;

export const toChannelRulePrefix = (pattern: string): string => pattern.replace(/\*$/, '');
