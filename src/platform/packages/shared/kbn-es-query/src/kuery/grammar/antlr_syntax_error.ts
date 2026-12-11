/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

interface KqlParseErrorLocation {
  start: { offset: number; line: number; column: number };
}

/** Error shaped like peggy's SyntaxError so KQLSyntaxError can wrap it. */
export class KqlAntlrSyntaxError extends Error {
  public readonly expected = null;
  public readonly found: string;
  public readonly location: KqlParseErrorLocation;

  constructor(message: string, found: string, location: KqlParseErrorLocation) {
    super(message);
    this.name = 'SyntaxError';
    this.found = found;
    this.location = location;
  }
}
