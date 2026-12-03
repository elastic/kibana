/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

export type MissingDataSourceKind = 'dataView' | 'index';

/**
 * A panel's data source does not exist. It only carries data, so it can be thrown from any layer
 * without importing UI; the panel message mapper decides how to present it.
 */
export class MissingDataSourceError extends Error {
  public readonly kind: MissingDataSourceKind;
  /** Data view ids, or index names, without duplicates. */
  public readonly names: readonly string[];

  constructor(
    { kind, names }: { readonly kind: MissingDataSourceKind; readonly names: readonly string[] },
    options?: { readonly cause?: unknown }
  ) {
    const uniqueNames = [...new Set(names)];
    super(
      `Missing ${kind === 'dataView' ? 'data view' : 'index'}: ${uniqueNames.join(', ')}`,
      options
    );
    this.name = 'MissingDataSourceError';
    this.kind = kind;
    this.names = uniqueNames;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}
