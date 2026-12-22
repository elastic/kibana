/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { monaco } from '@kbn/code-editor';
import { buildHeatDecorations, matchHeatToText } from './query_heat';
import type { EditorCommandHeat, EditorCommandHeatEntry } from './query_heat';

const query = 'FROM logs\n| STATS c = COUNT(*)\n  BY a\n| SORT c DESC';

const heat: EditorCommandHeat = {
  query,
  commands: [
    { start: 0, end: 9, share: 0.6, level: 'hot', label: '60%', operators: ['LuceneSource'] },
    { start: 12, end: 37, share: 0.3, level: 'warm', label: '30%', operators: ['HashAggregation'] },
    { start: 40, end: 51, share: 0, level: 'cool', label: '0%', operators: [] },
  ],
};

/** The text of the hover of a decoration, which Monaco allows to be more than one text. */
const hoverOf = ({ options }: monaco.editor.IModelDeltaDecoration): string | undefined => {
  const { hoverMessage } = options;
  return hoverMessage && !Array.isArray(hoverMessage) ? hoverMessage.value : undefined;
};

/** A stand-in for the editor model, turning offsets into lines and columns. */
const positionIn = (text: string) => (offset: number) => {
  const lines = text.slice(0, offset).split('\n');
  return { lineNumber: lines.length, column: lines[lines.length - 1].length + 1 };
};
const positionAt = positionIn(query);
const getLineMaxColumn = (lineNumber: number) => query.split('\n')[lineNumber - 1].length + 1;

describe('matchHeatToText', () => {
  it('applies to the text it was measured on', () => {
    expect(matchHeatToText(heat, query)).toBe(heat.commands);
  });

  it('moves the commands when only the whitespace around the query changed', () => {
    const matched = matchHeatToText(heat, `\n\n${query}  `);

    expect(matched?.[0]).toMatchObject({ start: 2, end: 11 });
    expect(matched?.[1]).toMatchObject({ start: 14, end: 39 });
  });

  it('gives nothing back once the query was edited, or when there is no query', () => {
    expect(matchHeatToText(heat, `${query} | LIMIT 1`)).toBeUndefined();
    expect(matchHeatToText({ ...heat, query: '  ' }, '  ')).toBeUndefined();
  });
});

describe('buildHeatDecorations', () => {
  const decorations = buildHeatDecorations({
    entries: heat.commands,
    text: query,
    positionAt,
    getLineMaxColumn,
  });

  it('gives each command that took time a gutter stripe and a share at its end, with the hover on the share', () => {
    // Three lines get a stripe, and the two commands that took time get a share each, which carries
    // the hover. The idle command gets nothing. The stripes come first.
    expect(decorations).toHaveLength(5);
    const [stripe, , , badge] = decorations;
    expect(stripe.range).toEqual({
      startLineNumber: 1,
      startColumn: 1,
      endLineNumber: 1,
      endColumn: 1,
    });
    expect(stripe.options).toEqual({
      isWholeLine: true,
      linesDecorationsClassName: 'esqlHeatStripe esqlHeatStripe--hot',
      linesDecorationsTooltip: '60% of the operator time',
    });
    expect(badge.options.after).toEqual({
      content: ' 60%',
      inlineClassName: 'esqlHeatBadge esqlHeatBadge--hot',
    });
    expect(hoverOf(badge)).toContain('`FROM logs`');
    expect(hoverOf(badge)).toContain('**60%** of the operator time');
    expect(hoverOf(badge)).toContain('`LuceneSource`');
    // The badge sits on an empty range, which Monaco only draws when it is told to.
    expect(badge.range.startColumn).toBe(badge.range.endColumn);
    expect(badge.options.showIfCollapsed).toBe(true);
  });

  it('covers every line of a command that spans several lines, and ends the badge on the last', () => {
    const [secondLine, thirdLine] = decorations.slice(1, 3);
    const badge = decorations[4];

    // A stripe on each line of the command, so it also reads as one block on a wrapped command.
    expect(secondLine.range).toMatchObject({ startLineNumber: 2, endLineNumber: 2 });
    expect(thirdLine.range).toMatchObject({ startLineNumber: 3, endLineNumber: 3 });
    expect(secondLine.options.linesDecorationsClassName).toContain('--warm');
    expect(thirdLine.options.linesDecorationsClassName).toContain('--warm');
    expect(badge.range).toMatchObject({ startLineNumber: 3, startColumn: 7, endColumn: 7 });
    expect(badge.options.after?.content).toBe(' 30%');
  });

  it('puts the hover on the share only, never over the text of a command', () => {
    // A hover over the text would also open over its functions and keywords. The hover of the
    // language for them arrives later, so the tooltip would first show ours alone and then be drawn
    // again with both, which is seen as a flicker.
    const withHover = decorations.filter(({ options }) => options.hoverMessage);

    expect(withHover).toHaveLength(2);
    withHover.forEach(({ range, options }) => {
      expect(options.after).toBeDefined();
      expect(range.startLineNumber).toBe(range.endLineNumber);
      expect(range.startColumn).toBe(range.endColumn);
      expect(options.isWholeLine).toBeUndefined();
    });
  });

  it('writes the share as the host sent it, in the stripe, the hover and the badge', () => {
    const [stripe, badge] = buildHeatDecorations({
      entries: [{ start: 0, end: 9, share: 0.5, level: 'hot', label: 'half', operators: [] }],
      text: query,
      positionAt,
      getLineMaxColumn,
    });

    expect(stripe.options.linesDecorationsTooltip).toBe('half of the operator time');
    expect(hoverOf(badge)).toContain('**half** of the operator time');
    expect(badge.options.after?.content).toBe(' half');
  });

  it('does not trust the hover as markdown with links, nor let an operator name break out of it', () => {
    const [hover] = buildHeatDecorations({
      entries: [
        { start: 0, end: 9, share: 0.5, level: 'hot', label: '50%', operators: ['Odd`Name'] },
      ],
      text: query,
      positionAt,
      getLineMaxColumn,
    }).filter(({ options }) => options.hoverMessage);

    expect(hover.options.hoverMessage).not.toHaveProperty('isTrusted');
    expect(hoverOf(hover)).toContain("`Odd'Name`");
  });
});

describe('commands that share a line', () => {
  const line = 'FROM (FROM a | STATS c = COUNT(*)), (FROM b | STATS d = COUNT(*))';
  const positionOnOneLine = positionIn(line);
  const entries: EditorCommandHeatEntry[] = [
    // The hottest command is not the first, so the stripe has to be picked, not just taken.
    { start: 6, end: 12, share: 0.2, level: 'cool', label: '20%', operators: ['LuceneSource'] },
    { start: 15, end: 33, share: 0.7, level: 'hot', label: '70%', operators: ['HashAggregation'] },
    { start: 38, end: 46, share: 0.05, level: 'cool', label: '5.0%', operators: [] },
  ];
  const decorations = buildHeatDecorations({
    entries,
    text: line,
    positionAt: positionOnOneLine,
    getLineMaxColumn: () => line.length + 1,
  });

  it('gets one stripe, from the hottest command, and a share after each command', () => {
    const stripes = decorations.filter(({ options }) => options.linesDecorationsClassName);

    expect(stripes).toHaveLength(1);
    expect(stripes[0].options.linesDecorationsClassName).toContain('--hot');
    expect(stripes[0].options.linesDecorationsTooltip).toBe('70% of the operator time');
    expect(decorations.filter(({ options }) => options.after)).toHaveLength(3);
  });

  it('gives each share a hover that says which command it is about', () => {
    const hovers = decorations.filter(({ options }) => options.hoverMessage);

    expect(hovers).toHaveLength(3);
    expect(hoverOf(hovers[0])).toContain('`FROM a`');
    expect(hoverOf(hovers[1])).toContain('`STATS c = COUNT(*)`');
  });
});
