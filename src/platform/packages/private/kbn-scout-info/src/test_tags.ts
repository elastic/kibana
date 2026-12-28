/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { ScoutTestLimit, testLimits } from './test_limit';
import { testSubsets } from './test_subset';
import { testTargets } from './test_target';

export const SCOUT_PERFORMANCE_PLAYWRIGHT_TAG = '@perf';

export type ScoutTestTagIssueKind =
  | 'unsupported-tag'
  | 'invalid-limit-tag'
  | 'invalid-subset-tag'
  | 'missing-selection-tag'
  | 'conflicting-limit-tags';

export interface ScoutTestTagIssue {
  kind: ScoutTestTagIssueKind;
  message: string;
}

export const testTags = {
  /**
   * Tags that select the test targets a test runs on. Every test needs at least one.
   */
  get selection(): string[] {
    return [
      ...testTargets.all.map((target) => target.playwrightTag),
      SCOUT_PERFORMANCE_PLAYWRIGHT_TAG,
    ];
  },

  get limit(): string[] {
    return testLimits.all.map((limit) => limit.playwrightTag);
  },

  /**
   * Tags that let a run pick a named slice of the suite on top of its test target.
   * Deliberately not part of `selection`: a subset narrows a target selection, so a suite
   * carrying one still needs a target tag to be discovered.
   */
  get subset(): string[] {
    return testSubsets.allPlaywrightTags;
  },

  get supported(): string[] {
    return [...this.selection, ...this.limit, ...this.subset];
  },

  /**
   * Whether a tag narrows a selection instead of being one. Callers that read a tag list as
   * test targets must skip these, or they will try to parse them as a target and throw.
   */
  isNonSelectionTag(playwrightTag: string): boolean {
    return testLimits.isPlaywrightTag(playwrightTag) || testSubsets.isPlaywrightTag(playwrightTag);
  },

  /**
   * Every rule a Scout test's Playwright tags must satisfy, reported together.
   */
  findIssues(playwrightTags: readonly string[]): ScoutTestTagIssue[] {
    const issues: ScoutTestTagIssue[] = [];
    const selectionTags = this.selection;
    const limitTags = this.limit;
    const subsetTags = this.subset;
    const supportedTags = [...selectionTags, ...limitTags, ...subsetTags];

    const unsupportedTags = playwrightTags.filter((tag) => !supportedTags.includes(tag));
    const invalidLimitTags = unsupportedTags.filter((tag) => testLimits.isPlaywrightTag(tag));
    const invalidSubsetTags = unsupportedTags.filter((tag) => testSubsets.isPlaywrightTag(tag));
    const otherUnsupportedTags = unsupportedTags.filter((tag) => !this.isNonSelectionTag(tag));

    if (invalidLimitTags.length > 0) {
      issues.push({
        kind: 'invalid-limit-tag',
        message:
          `Invalid limit tag(s): ${invalidLimitTags.join(', ')}. ` +
          `Valid limit tags are: ${limitTags.join(', ')}.`,
      });
    }

    if (invalidSubsetTags.length > 0) {
      issues.push({
        kind: 'invalid-subset-tag',
        message:
          `Invalid subset tag(s): ${invalidSubsetTags.join(', ')}. ` +
          `Valid subset tags are: ${subsetTags.join(', ')}.`,
      });
    }

    if (otherUnsupportedTags.length > 0) {
      issues.push({
        kind: 'unsupported-tag',
        message:
          `Unsupported tag(s): ${otherUnsupportedTags.join(', ')}. ` +
          `Supported tags are: ${supportedTags.join(', ')}.`,
      });
    }

    if (!playwrightTags.some((tag) => selectionTags.includes(tag))) {
      issues.push({
        kind: 'missing-selection-tag',
        message:
          `At least one of the following tags is required: ${selectionTags.join(', ')}. ` +
          'Limit tags only narrow an existing selection.',
      });
    }

    const selectionMethodsByAttribute = new Map<string, Set<string>>();
    for (const limit of testLimits.fromPlaywrightTags(
      playwrightTags.filter((tag) => limitTags.includes(tag))
    )) {
      const methods = selectionMethodsByAttribute.get(limit.targetAttribute) ?? new Set<string>();
      methods.add(limit.selectionMethod);
      selectionMethodsByAttribute.set(limit.targetAttribute, methods);
    }

    for (const [targetAttribute, methods] of selectionMethodsByAttribute) {
      if (methods.size > 1) {
        issues.push({
          kind: 'conflicting-limit-tags',
          message:
            `Conflicting limit tags for the '${targetAttribute}' target attribute: ` +
            `${[...methods]
              .map((method) => new ScoutTestLimit(method, targetAttribute).playwrightTag)
              .join(', ')}. A test carrying both would never run.`,
        });
      }
    }

    return issues;
  },
};
