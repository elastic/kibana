/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { i18n } from '@kbn/i18n';

/** Where one command of a query spent its time. */
export interface EditorCommandHeatEntry {
  /** Offset of the first character of the command in `EditorCommandHeat.query`. */
  start: number;
  /** Offset just after the last character of the command. */
  end: number;
  /** Share of the operator time, from 0 to 1. */
  share: number;
  /** Operators that took the time, slowest first. */
  operators: string[];
}

/** Where a query spent its time, command by command. It only describes the exact text it was measured on. */
export interface EditorCommandHeat {
  query: string;
  commands: EditorCommandHeatEntry[];
}

export type HeatLevel = 'hot' | 'warm' | 'cool';

const HOT_SHARE = 0.5;
const WARM_SHARE = 0.25;

export const heatLevel = (share: number): HeatLevel =>
  share >= HOT_SHARE ? 'hot' : share >= WARM_SHARE ? 'warm' : 'cool';

export const formatHeatShare = (share: number): string => {
  const percent = share * 100;
  const rounded = percent >= 10 || percent === 0 ? String(Math.round(percent)) : percent.toFixed(1);
  return `${rounded}%`;
};

/**
 * Tells which commands of the heat apply to the text now in the editor. The heat is only true for
 * the text it was measured on, so an edited query gets nothing back. A change in the whitespace
 * around the query only moves the commands.
 */
export const matchHeatToText = (
  heat: EditorCommandHeat,
  text: string
): EditorCommandHeatEntry[] | undefined => {
  const measured = heat.query.trim();
  if (measured.length === 0) {
    return undefined;
  }
  if (heat.query === text) {
    return heat.commands;
  }

  const current = text.trim();
  if (measured !== current) {
    return undefined;
  }

  const shift = text.indexOf(current) - heat.query.indexOf(measured);
  return heat.commands.map((entry) => ({
    ...entry,
    start: entry.start + shift,
    end: entry.end + shift,
  }));
};

interface Position {
  lineNumber: number;
  column: number;
}

interface Range {
  startLineNumber: number;
  startColumn: number;
  endLineNumber: number;
  endColumn: number;
}

export interface HeatDecoration {
  range: Range;
  options: {
    isWholeLine?: boolean;
    linesDecorationsClassName?: string;
    linesDecorationsTooltip?: string;
    hoverMessage?: { value: string };
    after?: { content: string; inlineClassName: string };
    showIfCollapsed?: boolean;
  };
}

export const HEAT_STRIPE_CLASS = 'esqlHeatStripe';
export const HEAT_BADGE_CLASS = 'esqlHeatBadge';

const MAX_COMMAND_LABEL_LENGTH = 70;

/** A command on one line, short enough for a hover, and safe inside a markdown code span. */
const describeCommand = (commandText: string): string => {
  const oneLine = commandText.replace(/\s+/g, ' ').replace(/`/g, "'").trim();
  return oneLine.length > MAX_COMMAND_LABEL_LENGTH
    ? `${oneLine.slice(0, MAX_COMMAND_LABEL_LENGTH)}…`
    : oneLine;
};

/**
 * Builds the decorations of every command that took time: a stripe in the gutter, a share at the
 * end of the command, and a hover with the operators. Commands of a subquery can share a line, so
 * each line gets one stripe, from its hottest command.
 */
export const buildHeatDecorations = ({
  entries,
  text,
  positionAt,
  getLineMaxColumn,
}: {
  entries: EditorCommandHeatEntry[];
  /** The text the offsets of the entries point into. */
  text: string;
  positionAt: (offset: number) => Position;
  getLineMaxColumn: (lineNumber: number) => number;
}): HeatDecoration[] => {
  const hottestByLine = new Map<number, EditorCommandHeatEntry>();
  const commandsByLine = new Map<number, number>();
  entries.forEach((entry) => {
    if (entry.share <= 0) {
      return;
    }
    const first = positionAt(entry.start).lineNumber;
    const last = positionAt(entry.end).lineNumber;
    for (let line = first; line <= last; line++) {
      commandsByLine.set(line, (commandsByLine.get(line) ?? 0) + 1);
      if (entry.share > (hottestByLine.get(line)?.share ?? 0)) {
        hottestByLine.set(line, entry);
      }
    }
  });

  const stripes: HeatDecoration[] = [...hottestByLine.entries()]
    .sort((left, right) => left[0] - right[0])
    .map(([lineNumber, entry]) => ({
      range: {
        startLineNumber: lineNumber,
        startColumn: 1,
        endLineNumber: lineNumber,
        endColumn: 1,
      },
      options: {
        isWholeLine: true,
        linesDecorationsClassName: `${HEAT_STRIPE_CLASS} ${HEAT_STRIPE_CLASS}--${heatLevel(
          entry.share
        )}`,
        // This part of the gutter cannot show the rich hover, so a plain tooltip says what it is.
        linesDecorationsTooltip: i18n.translate('esqlEditor.queryHeat.stripeTooltip', {
          defaultMessage: '{share} of the operator time',
          values: { share: formatHeatShare(entry.share) },
        }),
      },
    }));

  const perCommand = entries.flatMap((entry): HeatDecoration[] => {
    if (entry.share <= 0) {
      return [];
    }

    const start = positionAt(entry.start);
    const end = positionAt(entry.end);
    const label = formatHeatShare(entry.share);
    const endColumn = Math.min(end.column, getLineMaxColumn(end.lineNumber));
    // Another command on one of its lines would open its own hover as well, with nothing to tell
    // the two apart, so such a command only gets a hover over its own text.
    const isAloneOnItsLines = ![...Array(end.lineNumber - start.lineNumber + 1).keys()].some(
      (offset) => (commandsByLine.get(start.lineNumber + offset) ?? 0) > 1
    );

    const hover = [
      i18n.translate('esqlEditor.queryHeat.hoverCommand', {
        defaultMessage: '`{command}`',
        values: { command: describeCommand(text.slice(entry.start, entry.end)) },
      }),
      i18n.translate('esqlEditor.queryHeat.hoverTitle', {
        defaultMessage: '**{share}** of the operator time',
        values: { share: label },
      }),
      ...(entry.operators.length > 0
        ? [
            i18n.translate('esqlEditor.queryHeat.hoverOperators', {
              defaultMessage: 'Operators: {operators}',
              values: {
                operators: entry.operators
                  .map((name) => `\`${name.replace(/`/g, "'")}\``)
                  .join(', '),
              },
            }),
          ]
        : []),
    ].join('\n\n');

    return [
      {
        range: {
          startLineNumber: start.lineNumber,
          startColumn: start.column,
          endLineNumber: end.lineNumber,
          endColumn,
        },
        // Whole lines, so the hover also opens over the share and the empty space after the command.
        options: { isWholeLine: isAloneOnItsLines, hoverMessage: { value: hover } },
      },
      {
        range: {
          startLineNumber: end.lineNumber,
          startColumn: endColumn,
          endLineNumber: end.lineNumber,
          endColumn,
        },
        options: {
          after: {
            content: ` ${label}`,
            inlineClassName: `${HEAT_BADGE_CLASS} ${HEAT_BADGE_CLASS}--${heatLevel(entry.share)}`,
          },
          // The range is empty, and Monaco does not draw a decoration on an empty range without this.
          showIfCollapsed: true,
        },
      },
    ];
  });

  return [...stripes, ...perCommand];
};
