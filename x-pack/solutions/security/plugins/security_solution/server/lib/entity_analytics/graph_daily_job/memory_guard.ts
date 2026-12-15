/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// A job that outgrows Kibana's container is not told: the kernel kills the whole process, with
// every rule and request in it, and Task Manager starts the job again once Kibana is back. Node
// only polices its own heap, and most of what the graph job holds is outside it. The guard asks
// Node what the container has left, which counts every process in it, and stops the job with an
// error of its own while there is still room to end cleanly.

const MB = 1024 * 1024;

/** The job stopped itself: Kibana's container had less memory left than the job must leave free. */
export class GraphJobMemoryError extends Error {
  readonly availableBytes: number;
  readonly limitBytes: number;
  readonly where: string;

  constructor(where: string, availableBytes: number, limitBytes: number) {
    super(
      `Kibana's container has ${Math.round(availableBytes / MB)} MB left of ${Math.round(
        limitBytes / MB
      )} MB at ${where}: the graph daily job stopped before the container was killed`
    );
    this.name = 'GraphJobMemoryError';
    this.where = where;
    this.availableBytes = availableBytes;
    this.limitBytes = limitBytes;
  }
}

export interface MemoryGuard {
  /** The container's memory limit. */
  readonly limitBytes: number;
  /** What the container has left now, every process in it counted. */
  readonly availableBytes: () => number;
  /** Whether the job could hold this much more and still leave the reserve free. */
  readonly fits: (bytes: number) => boolean;
  /** Throws `GraphJobMemoryError` once less than the reserve is left. `where` names the step. */
  readonly check: (where: string) => void;
}

/** What Node reports of the container. Passed in by tests. */
export interface ContainerMemory {
  /** The container's limit, or 0 when the process isn't in a limited container. */
  readonly limit: () => number;
  readonly available: () => number;
}

const NODE_MEMORY: ContainerMemory = {
  limit: () => process.constrainedMemory(),
  available: () => process.availableMemory(),
};

/**
 * A guard that keeps `reserveBytes` of the container free, or nothing where the process has no
 * container limit: on a developer's machine there is nothing to be killed by.
 */
export const memoryGuard = (
  reserveBytes: number,
  memory: ContainerMemory = NODE_MEMORY
): MemoryGuard | undefined => {
  const limitBytes = memory.limit();
  // Node gives 0 with no limit, and a number past any real memory where the limit is "max".
  if (!Number.isFinite(limitBytes) || limitBytes <= 0 || limitBytes > Number.MAX_SAFE_INTEGER) {
    return undefined;
  }
  return {
    limitBytes,
    availableBytes: memory.available,
    fits: (bytes) => memory.available() - bytes >= reserveBytes,
    check: (where) => {
      const available = memory.available();
      if (available < reserveBytes) throw new GraphJobMemoryError(where, available, limitBytes);
    },
  };
};
