/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InvestigationJudgeOutput } from './investigation_types';

/**
 * Runs `run` once per investigation. Two evaluators fed by one judge call share its verdict, so
 * the judge isn't paid for twice; a run without an investigation id can't be keyed and isn't shared.
 */
export const createRunMemo = <T>() => {
  const cache = new Map<string, Promise<T>>();
  return (output: InvestigationJudgeOutput, run: () => Promise<T>): Promise<T> => {
    const key = output.investigation_id;
    if (!key) return run();
    const cached = cache.get(key);
    if (cached) return cached;
    const pending = run();
    cache.set(key, pending);
    pending.catch(() => cache.delete(key));
    return pending;
  };
};
