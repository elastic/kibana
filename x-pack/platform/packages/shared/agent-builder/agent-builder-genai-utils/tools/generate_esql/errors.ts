/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * The step `generateEsql` was in: `selection` picks the source, `generation` runs the graph.
 */
export type GenerateEsqlStage = 'selection' | 'generation';

/**
 * Thrown by `generateEsql` when a step fails; the original error is kept as `cause`.
 */
export class GenerateEsqlError extends Error {
  readonly stage: GenerateEsqlStage;
  constructor(message: string, { stage, cause }: { stage: GenerateEsqlStage; cause: unknown }) {
    super(message, { cause });
    this.name = 'GenerateEsqlError';
    this.stage = stage;
  }
}
