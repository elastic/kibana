/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EvidenceRound } from '@kbn/evals-plugin/server';

export interface InvestigationEvidenceReaders {
  collectWikiPageReads: (round: EvidenceRound) => ReadonlyArray<{ id: string }>;
  isEvidenceToolCall: (
    toolId: string | undefined,
    args: Record<string, unknown> | undefined
  ) => boolean;
}
