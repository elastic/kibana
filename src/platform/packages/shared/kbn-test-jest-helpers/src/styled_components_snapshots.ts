/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { styleSheetSerializer } from 'jest-styled-components';

interface StyleBlock {
  text: string;
  isAtRule: boolean;
  /** Indexes of the styled-components classes in the block, ascending. */
  classIndexes: number[];
}

// jest-styled-components prints the CSS rules of the snapshot, a blank line, then the markup.
const MARKUP_START = '\n\n<';
// Top-level rules and at-rules are separated by a blank line. Rules inside an at-rule are indented,
// and an at-rule left without rules prints as `@media … {\n\n}`.
const BLOCK_SEPARATOR = /\n\n(?=[^\s}])/;
// jest-styled-components renames the classes of styled components c0, c1, … in markup order.
const CLASS_INDEX = /\.c(\d+)(?![\w-])/g;

// Rules come before at-rules, as jest-styled-components prints them, and are then ordered by their
// classes in markup order. Each block contains the class of the styled component that produced it,
// so blocks compare equal only within one component, where the stable sort keeps their source order.
const compareStyleBlocks = (a: StyleBlock, b: StyleBlock): number => {
  if (a.isAtRule !== b.isAtRule) {
    return a.isAtRule ? 1 : -1;
  }
  if (a.classIndexes.length === 0 || b.classIndexes.length === 0) {
    // At-rules left without rules have no classes. They go last, ordered by text.
    return (
      b.classIndexes.length - a.classIndexes.length ||
      (a.text < b.text ? -1 : Number(a.text > b.text))
    );
  }
  for (let i = 0; i < Math.max(a.classIndexes.length, b.classIndexes.length); i++) {
    const difference = (a.classIndexes[i] ?? -1) - (b.classIndexes[i] ?? -1);
    if (difference !== 0) {
      return difference;
    }
  }
  return 0;
};

const sortStyleBlocks = (snapshot: string): string => {
  const markupStart = snapshot.indexOf(MARKUP_START);
  if (snapshot.startsWith('<') || markupStart === -1) {
    return snapshot;
  }

  const blocks = snapshot
    .slice(0, markupStart)
    .split(BLOCK_SEPARATOR)
    .map((text): StyleBlock => ({
      text,
      isAtRule: text.startsWith('@'),
      classIndexes: [
        ...new Set(Array.from(text.matchAll(CLASS_INDEX), ([, index]) => Number(index))),
      ].sort((a, b) => a - b),
    }))
    .sort(compareStyleBlocks);
  return blocks.map(({ text }) => text).join('\n\n') + snapshot.slice(markupStart);
};

/**
 * Loads jest-styled-components in the calling test file, with snapshots that print CSS rules in
 * markup order. Call it at the top level of the test file.
 *
 * styled-components outputs CSS in the order components were defined, so plain jest-styled-components
 * snapshots change with the order modules load in.
 */
export const setupStyledComponentsSnapshots = (): void => {
  // Loading jest-styled-components resets its styles before each test and adds its serializer.
  const { styleSheetSerializer: serializer } = jest.requireActual<{
    styleSheetSerializer: typeof styleSheetSerializer;
  }>('jest-styled-components');

  expect.addSnapshotSerializer({
    test: serializer.test,
    print: (val, ...args) => sortStyleBlocks(serializer.print(val, ...args)),
  });
};
