/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** A run in which no example produced a diagnosis says nothing about the model: fail it. */
export const assertRunMeasured = (verdicts: Array<{ missingProposal?: string }>): void => {
  if (verdicts.every(({ missingProposal }) => missingProposal)) {
    throw new Error(
      `No diagnosis in ${verdicts.length} run(s), so nothing was measured. First failure: ${
        verdicts[0]?.missingProposal ?? 'no run completed'
      }`
    );
  }
};
