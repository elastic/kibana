/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Token } from 'antlr4';
import { ErrorListener } from 'antlr4';
import KqlBaseParser from './antlr/kql_base_parser';
import { KqlAntlrSyntaxError } from './antlr_syntax_error';

const lineColumnToOffset = (input: string, line: number, column: number): number =>
  input
    .split('\n')
    .slice(0, line - 1)
    .reduce((offset, current) => offset + current.length + 1, 0) + column;

/** Turns the first lexer or parser error into a KqlAntlrSyntaxError. */
export class ThrowingErrorListener<T> extends ErrorListener<T> {
  constructor(private readonly input: string) {
    super();
  }

  syntaxError(
    _recognizer: unknown,
    offendingSymbol: T,
    line: number,
    column: number,
    message: string
  ): void {
    const offset = lineColumnToOffset(this.input, line, column);
    const token = offendingSymbol as unknown as Token | undefined;
    const found =
      token && typeof token === 'object' && token.type !== KqlBaseParser.EOF ? token.text : '';
    throw new KqlAntlrSyntaxError(message, found, { start: { offset, line, column: column + 1 } });
  }
}
