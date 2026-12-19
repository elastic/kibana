/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Long compute shares Kibana's event loop: loops check the budget as they go, and once about 50 ms
 * have passed since the last turn, they let the event loop run before carrying on. The same shape
 * as `@kbn/graph-algorithms`'s `eventLoopBudget` (elastic/kibana#308545).
 *
 * Each algorithm here is written once, as a generator that yields where the budget is spent:
 * `runToEnd` runs it straight through on the caller's thread (no budget: a dedicated Kibana, a
 * timed run, the Job), `runWithin` gives the event loop a turn at every yield. Both give the same
 * answer, bit for bit; only where the time goes differs.
 */

const BUDGET_MS = 50;
/** Checks between reads of the clock, so a check in a tight loop costs next to nothing. */
export const CHECKS_PER_CLOCK_READ = 1_024;

export interface EventLoopBudget {
  /** True once the budget is spent. Reads the clock only every so many checks. */
  readonly spent: () => boolean;
  /** Lets the event loop run and starts a new budget, then stops if the work was aborted. */
  readonly yield: () => Promise<void>;
}

/** A budget for one piece of work, used as `if (budget.spent()) yield;` in a generator. */
export const eventLoopBudget = (signal: AbortSignal, budgetMs = BUDGET_MS): EventLoopBudget => {
  let since = performance.now();
  let checks = 0;
  return {
    spent: () => {
      if (++checks < CHECKS_PER_CLOCK_READ) return false;
      checks = 0;
      return performance.now() - since >= budgetMs;
    },
    yield: async () => {
      await new Promise<void>((resolve) => setImmediate(resolve));
      since = performance.now();
      checks = 0;
      signal.throwIfAborted();
    },
  };
};

/** Never spent: the work runs to its end without giving the event loop a turn. */
export const NO_BUDGET: EventLoopBudget = {
  spent: () => false,
  yield: async () => {},
};

/**
 * Work that pauses where its budget is spent: a generator that yields `undefined` there, and
 * returns its answer. An algorithm with events of its own (the fixes' rounds) yields those too.
 */
export type Steps<T, Event = never> = Generator<Event | undefined, T, void>;

/** Run work straight through. With `NO_BUDGET` it never pauses; any event goes to `onEvent`. */
export function runToEnd<T, Event = never>(
  steps: Steps<T, Event>,
  onEvent?: (event: Event) => void
): T {
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
    if (step.value !== undefined) onEvent?.(step.value);
  }
}

/** Run work, giving the event loop a turn wherever it pauses; an abort rejects at the next turn. */
export async function runWithin<T, Event = never>(
  steps: Steps<T, Event>,
  budget: EventLoopBudget,
  onEvent?: (event: Event) => void
): Promise<T> {
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
    if (step.value === undefined) await budget.yield();
    else onEvent?.(step.value);
  }
}
