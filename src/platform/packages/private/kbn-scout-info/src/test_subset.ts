/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, ZodError, lazySchema } from '@kbn/zod/v4';

/**
 * Named slices of the suite that a run can ask for on top of its test target.
 *
 * Subset names must not contain '/': the subset tag packs the prefix and the name into a
 * single '/'-separated pair.
 */
export const SCOUT_TEST_SUBSET_VALUES = ['stagingGate'] as const;
export const ScoutTestSubsetSchema = lazySchema(() => z.enum(SCOUT_TEST_SUBSET_VALUES));
export type ScoutTestSubset = z.infer<typeof ScoutTestSubsetSchema>;

const SUBSET_TAG_PREFIX = 'subset/';
const SUBSET_PLAYWRIGHT_TAG_PREFIX = `@${SUBSET_TAG_PREFIX}`;

/**
 * Subsets are **additive**, which is what sets them apart from test limits: a subset tag
 * never takes a test out of a run that didn't ask for the subset, and a run that does ask
 * for one still only gets tests tagged for its own test target. Picking a subset therefore
 * narrows a target selection rather than replacing it, so a test still needs a target tag
 * to be discovered at all.
 */
export const testSubsets: {
  all: readonly ScoutTestSubset[];
  allPlaywrightTags: string[];
  playwrightTag(subset: ScoutTestSubset): string;
  isPlaywrightTag(playwrightTag: string): boolean;
  fromString(raw: string): ScoutTestSubset;
  current(): ScoutTestSubset | undefined;
} = {
  all: SCOUT_TEST_SUBSET_VALUES,

  get allPlaywrightTags() {
    return this.all.map((subset) => this.playwrightTag(subset));
  },

  playwrightTag(subset) {
    return `${SUBSET_PLAYWRIGHT_TAG_PREFIX}${subset}`;
  },

  /**
   * Whether a Playwright tag is shaped like a subset tag, valid or not. Used to tell a
   * mistyped subset tag apart from an entirely unknown one.
   */
  isPlaywrightTag(playwrightTag) {
    return playwrightTag.startsWith(SUBSET_PLAYWRIGHT_TAG_PREFIX);
  },

  fromString(raw) {
    try {
      return ScoutTestSubsetSchema.parse(raw);
    } catch (e) {
      if (e instanceof ZodError) {
        e.message =
          `Failed to parse the string '${raw}' as a Scout test subset` +
          `; valid subsets: ${SCOUT_TEST_SUBSET_VALUES.join(', ')}`;
      }

      throw e;
    }
  },

  /**
   * Subset declared for the current process via SCOUT_SUBSET, mirroring
   * `targetAttributes.current()`. Undefined when the variable is unset or empty: a run
   * asks for a subset explicitly, it is never inferred.
   *
   * Reading the subset from the environment, rather than only from a flag, is what lets
   * an external runner such as `qaf` narrow discovery and the test run together without
   * building two command strings that have to agree.
   */
  current() {
    const raw = process.env.SCOUT_SUBSET;
    return raw === undefined || raw.trim().length === 0 ? undefined : this.fromString(raw.trim());
  },
};
