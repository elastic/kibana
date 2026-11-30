/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

interface GroupFrame {
  start: number;
  hasUnboundedQuantifier: boolean;
  alternatives: string[];
}

const GROUP_PREFIX = /^\?(?::|=|!|<=|<!|<[^>]+>)/;
const OPEN_ENDED_BRACES = /^\{\d+,\}/;
const BOUNDED_BRACES = /^\{\d+,(\d+)\}/;

/**
 * The length of the unbounded quantifier (`*`, `+` or `{n,}`) that starts at the index, or 0.
 */
const getUnboundedQuantifierLength = (pattern: string, index: number): number => {
  const char = pattern[index];
  if (char === '*' || char === '+') {
    return 1;
  }
  if (char === '{') {
    return OPEN_ENDED_BRACES.exec(pattern.slice(index))?.[0].length ?? 0;
  }
  return 0;
};

/**
 * The length of a bounded repeat `{n,m}` with an upper limit of 2 or more that starts at the index, or 0.
 */
const getBoundedRepeatLength = (pattern: string, index: number): number => {
  if (pattern[index] !== '{') {
    return 0;
  }
  const match = BOUNDED_BRACES.exec(pattern.slice(index));
  return match !== null && Number(match[1]) >= 2 ? match[0].length : 0;
};

const getClassEnd = (pattern: string, start: number): number => {
  let index = start + 1;
  if (pattern[index] === '^') {
    index += 1;
  }
  // In JavaScript, `[]` is an empty class and `[^]` matches any character. A closing bracket
  // right after the opening one ends the class.
  while (index < pattern.length && pattern[index] !== ']') {
    index += pattern[index] === '\\' ? 2 : 1;
  }
  return index;
};

const hasOverlappingAlternatives = (alternatives: string[]): boolean =>
  alternatives.some((first, firstIndex) =>
    alternatives.some(
      (second, secondIndex) => firstIndex !== secondIndex && second.startsWith(first)
    )
  );

/**
 * Detects the best known shapes of catastrophic backtracking in a regular expression source:
 * a repeated group that has an unbounded quantifier inside, such as `(a+)+` or `(a+){2,100}`, and
 * a repeated alternation where one alternative starts with another, such as `(a|aa)*`.
 * A group repeated with `{n,m}` counts only when m is 2 or more.
 *
 * Kibana has a second heuristic in `workflows_extensions` (`detectRedosPatterns`). That plugin does
 * not export it, and its rules differ, so this check has its own rules.
 *
 * This is a heuristic. It does not run the pattern, and it can miss other shapes, such as
 * a repeated alternation of classes that overlap, such as `(\w|\d)+`, or several quantifiers in a row. It can also reject a safe pattern,
 * such as `\d+(\.\d+)*`. It assumes that the pattern compiles.
 */
export const hasBacktrackingRisk = (pattern: string): boolean => {
  const frames: GroupFrame[] = [{ start: 0, hasUnboundedQuantifier: false, alternatives: [''] }];
  const current = () => frames[frames.length - 1];
  const appendLiteral = (text: string) => {
    const { alternatives } = current();
    alternatives[alternatives.length - 1] += text;
  };

  let index = 0;
  while (index < pattern.length) {
    const char = pattern[index];

    if (char === '\\') {
      appendLiteral(pattern.slice(index, index + 2));
      index += 2;
    } else if (char === '[') {
      const end = getClassEnd(pattern, index);
      appendLiteral(pattern.slice(index, end + 1));
      index = end + 1;
    } else if (char === '(') {
      frames.push({ start: index, hasUnboundedQuantifier: false, alternatives: [''] });
      index += 1;
      index += GROUP_PREFIX.exec(pattern.slice(index))?.[0].length ?? 0;
    } else if (char === '|') {
      current().alternatives.push('');
      index += 1;
    } else if (char === ')' && frames.length > 1) {
      const group = frames.pop() as GroupFrame;
      const unboundedLength = getUnboundedQuantifierLength(pattern, index + 1);
      const quantifierLength = unboundedLength || getBoundedRepeatLength(pattern, index + 1);
      const isRepeated = quantifierLength > 0;

      const isRisky =
        group.hasUnboundedQuantifier || hasOverlappingAlternatives(group.alternatives);

      if (isRepeated && isRisky) {
        return true;
      }

      if (group.hasUnboundedQuantifier || unboundedLength > 0) {
        current().hasUnboundedQuantifier = true;
      }
      // Keep the source of the group and its repeat, so that different groups do not look the same.
      appendLiteral(pattern.slice(group.start, index + 1 + quantifierLength));
      index += 1 + quantifierLength;
    } else {
      const quantifierLength = getUnboundedQuantifierLength(pattern, index);
      if (quantifierLength > 0) {
        current().hasUnboundedQuantifier = true;
        appendLiteral(pattern.slice(index, index + quantifierLength));
        index += quantifierLength;
      } else {
        appendLiteral(char);
        index += 1;
      }
    }
  }

  return false;
};
