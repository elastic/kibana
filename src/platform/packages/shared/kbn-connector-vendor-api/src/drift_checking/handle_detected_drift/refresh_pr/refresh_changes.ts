/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * The changes `oasdiff` found on one endpoint, as markdown for a cell of the refresh PR. What
 * changed in the response and in the request is shown with a line per field that was added (`+`),
 * removed (`-`) or changed (`!`) and its type:
 *
 *     + fontVariantPosition: NORMAL | SUPER | SUB
 *     ! value: boolean | string | SlotContentId
 *
 * Auth scopes, error responses and removed schemas follow as lists. The fields are named by their
 * path without what only matters to the diff itself: the schema composition a field sits in, the
 * media types it was reported for, a scope list that was only regrouped.
 */

import type { SpecChange } from '../../drift_types';
import { byText } from '../../../shared/common/values';
import type { Entry } from './change_entry';
import { AREAS, DEFAULT_NAMES_SHOWN, SIGN_WORDS, SIGNS } from './change_entry';
import {
  entriesOf,
  isGrantChange,
  isProtocolRule,
  scopeEntries,
  withSubtypeChanges,
} from './entries_of_change';
import type { ChangeArea, ChangePart, FixedPart } from './change_parts';
import { areaLines, listPart } from './change_parts';

/** The changes to one endpoint, by area, with what was removed, added and changed in each. */
export const changeAreas = (changes: readonly SpecChange[]): ChangeArea[] => {
  const entries: Entry[] = [];
  const otherRules = new Map<string, number>();
  // An `oasdiff` text can carry a long schema path, so its rule stands for it; a GraphQL, MCP or
  // JSON-RPC text is a short sentence, kept in a list the description's size can cut.
  const otherTexts = new Map<string, number>();
  for (const change of changes) {
    const found = entriesOf(change);
    if (found === undefined) {
      const [others, label] = isProtocolRule(change.id)
        ? [otherTexts, change.text]
        : [otherRules, change.id];
      others.set(label, (others.get(label) ?? 0) + 1);
    } else {
      entries.push(...found);
    }
  }
  const securityChanges = changes.filter(isGrantChange);
  const scopes = scopeEntries(securityChanges);
  entries.splice(0, entries.length, ...withSubtypeChanges(entries), ...scopes);
  const regrouped = securityChanges.length > 0 && scopes.length === 0;
  const fixed = (count: number, ...lines: string[]): FixedPart => ({ kind: 'fixed', count, lines });

  return AREAS.flatMap((area): ChangeArea[] => {
    const heading = `**${area}**`;
    if (area === 'Other') {
      const counted = ([label, count]: [string, number]) =>
        `! ${label}${count > 1 ? ` ×${count}` : ''}`;
      const sortedTexts = [...otherTexts.entries()].sort(([a], [b]) => byText(a, b));
      const texts = sortedTexts.map(counted);
      const textCounts = sortedTexts.map(([, count]) => count);
      const parts: ChangePart[] = [
        ...(otherRules.size === 0
          ? []
          : [
              fixed(
                [...otherRules.values()].reduce((total, count) => total + count, 0),
                ...[...otherRules.entries()].map(counted)
              ),
            ]),
        ...(texts.length === 0
          ? []
          : [
              {
                kind: 'list' as const,
                sign: '!' as const,
                items: texts.map((line) => [line]),
                weights: textCounts,
                moreLabel: SIGN_WORDS['!'],
                shown: Math.min(texts.length, DEFAULT_NAMES_SHOWN),
              },
            ]),
      ];
      return parts.length === 0 ? [] : [{ heading, parts }];
    }
    if (area === 'Auth scopes' && regrouped) {
      return [{ heading, parts: [fixed(0, '! same scopes, regrouped')] }];
    }
    const ofArea = entries.filter((entry) => entry.area === area);
    if (ofArea.length === 0) {
      return [];
    }
    return [
      {
        heading,
        parts: SIGNS.flatMap((sign) => {
          const withSign = ofArea.filter((entry) => entry.sign === sign);
          return withSign.length === 0 ? [] : [listPart(area, sign, withSign)];
        }),
      },
    ];
  });
};

/** The markdown describing the changes to one endpoint, with the default number of names. */
export const describeChanges = (changes: readonly SpecChange[]): string[] => {
  const lines = changeAreas(changes).flatMap(areaLines);
  // A blank line ends the last block; the cell around it adds its own.
  return lines[lines.length - 1] === '' ? lines.slice(0, -1) : lines;
};
