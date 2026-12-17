/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { visit } from 'yaml';
import type { Document, ToStringOptions } from 'yaml';
import { detectIndent } from '@kbn/workflows-yaml';

/** How a workflow file was written, so a mutation can write it back the same way. */
export interface YamlFormat {
  readonly options: ToStringOptions;
  readonly crlf: boolean;
}

/** A line ending in `key:` followed by a list item, to compare the item's column with the key's. */
const LIST_AFTER_KEY = /^( *)[^\s#-][^\n]*:[ \t]*\r?\n( *)-[ \t]/m;

/** `true` when the file indents list items under their key; `undefined` when it has none to tell. */
const detectIndentSeq = (source: string): boolean | undefined => {
  const match = LIST_AFTER_KEY.exec(source);
  return match ? match[2].length > match[1].length : undefined;
};

/**
 * Whether the file pads flow collections (`[ a ]`) or not (`[a]`), read from the first non-empty
 * one in the parsed `doc`. Reading the tree keeps template braces in strings out of the answer.
 */
const detectFlowPadding = (doc: Document, source: string): boolean | undefined => {
  let padded: boolean | undefined;
  visit(doc, {
    Collection(_, node) {
      if (!node.flow || node.items.length === 0 || !node.range) return undefined;
      padded = source[node.range[0] + 1] === ' ';
      return visit.BREAK;
    },
  });
  return padded;
};

/**
 * Reads the formatting of `source` (the text `doc` was parsed from). Call it before changing the
 * document: nodes added later come from other text, so their ranges say nothing about `source`.
 */
export const detectYamlFormat = (source: string, doc: Document): YamlFormat => {
  const indentSeq = detectIndentSeq(source);
  const flowCollectionPadding = detectFlowPadding(doc, source);
  return {
    options: {
      indent: detectIndent(source),
      lineWidth: 0,
      ...(indentSeq !== undefined ? { indentSeq } : {}),
      ...(flowCollectionPadding !== undefined ? { flowCollectionPadding } : {}),
    },
    crlf: source.includes('\r\n'),
  };
};

/** Writes `doc` in `format`. Throws when the document cannot be written, e.g. an unresolved alias. */
export const stringifyWithFormat = (doc: Document, { options, crlf }: YamlFormat): string => {
  const text = doc.toString(options);
  return crlf ? text.replace(/\r?\n/g, '\r\n') : text;
};
