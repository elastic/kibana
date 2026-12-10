/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEqual } from 'lodash';
import { Document, parseDocument, YAMLSeq } from 'yaml';
import type { Node, Scalar } from 'yaml';
import { stringifyWithFormat } from './yaml_format';
import type { YamlFormat } from './yaml_format';

/** Replaces `source.slice(start, end)` with `text`. */
export interface TextEdit {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

export const applyTextEdit = (source: string, { start, end, text }: TextEdit): string =>
  source.slice(0, start) + text + source.slice(end);

/** Applies edits that do not overlap, last first so that each still points at the text it was planned on. */
export const applyTextEdits = (source: string, edits: readonly TextEdit[]): string =>
  [...edits].sort((a, b) => b.start - a.start).reduce(applyTextEdit, source);

/** `true` when `text` holds what `doc` holds: the edited text still means the changed document. */
export const hasContentOf = (text: string, doc: Document): boolean => {
  try {
    const written = parseDocument(text);
    return written.errors.length === 0 && isEqual(written.toJS(), doc.toJS());
  } catch {
    return false;
  }
};

const lineStartAt = (source: string, position: number): number =>
  source.lastIndexOf('\n', position - 1) + 1;

/** Position after the line that holds `position`, newline included (the end of the text if it has none). */
const lineEndAfter = (source: string, position: number): number => {
  const newline = source.indexOf('\n', position);
  return newline === -1 ? source.length : newline + 1;
};

interface ItemLines {
  /** Column of the item's `-`. */
  readonly column: number;
  /** Position of the item's `-`. */
  readonly dash: number;
  /** Where the item's own lines begin: its blank line and the comment lines above its `-`. */
  readonly blockStart: number;
  /** Position after the item's last line. */
  readonly end: number;
}

/**
 * Where a block-list item sits in `source`, or `undefined` when it is not one written as
 * `- item` on its own line (a flow list `[a, b]`, a node without a position).
 */
const locateItem = (source: string, item: unknown): ItemLines | undefined => {
  const range = (item as Node | null)?.range;
  if (!range) return undefined;
  // The third position is the end of the node's own comments too (those after its last value).
  const [start, , rangeEnd] = range;

  let dash = start - 1;
  while (dash >= 0 && (source[dash] === ' ' || source[dash] === '\t')) dash--;
  if (source[dash] !== '-') return undefined;

  const lineStart = lineStartAt(source, dash);
  if (source.slice(lineStart, dash).trim() !== '') return undefined;
  const column = dash - lineStart;

  // The comment lines above the item and the blank line above them are the item's own when the
  // `yaml` library attached them to it (`commentBefore` / `spaceBefore`). The ones above the first
  // item belong to the list, and stay where they are.
  let blockStart = lineStart;
  const commentLines = ((item as Node).commentBefore ?? '').split('\n').length;
  for (
    let line = 0;
    (item as Node).commentBefore && line < commentLines && blockStart > 0;
    line++
  ) {
    const previousStart = lineStartAt(source, blockStart - 1);
    if (!source.slice(previousStart, blockStart).trim().startsWith('#')) break;
    blockStart = previousStart;
  }
  if ((item as Node).spaceBefore && blockStart > 0) {
    const previousStart = lineStartAt(source, blockStart - 1);
    if (source.slice(previousStart, blockStart).trim() === '') blockStart = previousStart;
  }

  // The node's range can run on into the indentation of the line after it.
  const contentEnd = start + source.slice(start, rangeEnd).trimEnd().length;
  return { column, dash, blockStart, end: lineEndAfter(source, Math.max(contentEnd - 1, start)) };
};

const indentLines = (text: string, column: number): string => {
  const padding = ' '.repeat(column);
  return text
    .split('\n')
    .map((line) => (line.trim() === '' ? line : padding + line))
    .join('\n');
};

/** `node` written as one list item, in `format`; `undefined` when it cannot be written alone. */
const writeItem = (node: Node, format: YamlFormat): string | undefined => {
  const list = new YAMLSeq();
  list.items.push(node);
  const document = new Document();
  document.contents = list;
  try {
    return stringifyWithFormat(document, { ...format, crlf: false });
  } catch {
    return undefined;
  }
};

/**
 * The edit that turns `source` into the text of `list` after `deleteCount` items from `index` are
 * replaced by `inserted`, touching only the lines of the items involved. `list` is the sequence
 * parsed from `source`, before the change. `undefined` when the change is not that local: the list
 * is empty, written in flow style, or an item cannot be written alone. The caller then writes the
 * whole document.
 */
export const planListEdit = (
  source: string,
  list: YAMLSeq,
  index: number,
  deleteCount: 0 | 1,
  inserted: Node | undefined,
  format: YamlFormat
): TextEdit | undefined => {
  const { items } = list;
  if (items.length === 0 || index < 0 || index + deleteCount > items.length) return undefined;

  const anchorIndex = Math.min(index, items.length - 1);
  const anchor = locateItem(source, items[anchorIndex]);
  if (!anchor) return undefined;
  const removed = deleteCount === 1 ? anchor : undefined;
  const appending = index >= items.length;

  const written = inserted ? writeItem(inserted, format) : '';
  if (written === undefined) return undefined;
  const text = indentLines(written, anchor.column);
  const eol = format.crlf ? '\r\n' : '\n';
  const normalised = format.crlf ? text.replace(/\n/g, eol) : text;

  if (removed && inserted) {
    // An item written again the way it already is (a step saved without a change) stays as it was.
    const current = writeItem(items[index] as Node, format);
    if (current !== undefined && current === written) return { start: 0, end: 0, text: '' };
  }
  if (removed) {
    // A last line without a newline takes the newline before it along, so the text still ends as it did.
    const lastLineUnterminated =
      deleteCount === 1 && text === '' && removed.end === source.length && !source.endsWith('\n');
    const start = lastLineUnterminated
      ? removed.blockStart -
        (source.slice(removed.blockStart - 2, removed.blockStart) === '\r\n' ? 2 : 1)
      : removed.blockStart;
    return { start: Math.max(start, 0), end: removed.end, text: normalised };
  }
  if (appending) {
    // The text may end without a newline; the new item then starts on a line of its own.
    const needsBreak = anchor.end === source.length && !source.endsWith('\n');
    return {
      start: anchor.end,
      end: anchor.end,
      text: needsBreak ? eol + normalised.replace(/(\r?\n)$/, '') : normalised,
    };
  }
  return { start: anchor.blockStart, end: anchor.blockStart, text: normalised };
};

/**
 * The edit that writes a changed one-line scalar where it stands, as it was written (plain or
 * quoted) and without the comments around it; `undefined` when it has no position or would no
 * longer fit on one line.
 */
export const planScalarEdit = (scalar: Scalar, format: YamlFormat): TextEdit | undefined => {
  if (!scalar.range) return undefined;
  const [start, end] = scalar.range;
  const copy = scalar.clone() as Scalar;
  copy.comment = undefined;
  copy.commentBefore = undefined;
  copy.spaceBefore = false;
  const document = new Document();
  document.contents = copy;
  try {
    const text = document.toString(format.options).replace(/\n$/, '');
    return text.includes('\n') ? undefined : { start, end, text };
  } catch {
    return undefined;
  }
};
