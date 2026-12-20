/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// A job that outgrows Kibana's container is not told: the kernel kills the whole process, with
// every rule and request in it, and Task Manager starts the job again once Kibana is back. Node
// only polices its own heap, and most of what the graph job holds is outside it. The guard reads
// what the container has left, which counts every process in it, and stops the job with an error
// of its own while there is still room to end cleanly.
//
// What the container has left is not its limit less its usage. The usage counts the file cache:
// pages of files read or written, which the kernel drops before it kills anything. On a 2 GB
// Kibana the usage ran 180 to 630 MB past Kibana's own memory, and a guard that went by it
// stopped runs whose Kibana held 0.5 GB less than in the runs the kernel did kill. What that
// 180 to 630 MB is was not measured; the file cache is the part known to be given back, so it is
// taken off, read from the container's own memory files. Where they can't be read, Node's
// figure is used as it is.

import { readFileSync } from 'fs';

const MB = 1024 * 1024;

/** Where the kernel keeps a container's memory figures, by cgroup version. */
const CGROUP_FILES = [
  {
    source: 'cgroup v2',
    usage: '/sys/fs/cgroup/memory.current',
    stat: '/sys/fs/cgroup/memory.stat',
    fileCache: ['inactive_file', 'active_file'],
    shown: ['anon', 'file', 'kernel', 'sock', 'shmem', 'slab', 'inactive_file', 'active_file'],
  },
  {
    source: 'cgroup v1',
    usage: '/sys/fs/cgroup/memory/memory.usage_in_bytes',
    stat: '/sys/fs/cgroup/memory/memory.stat',
    fileCache: ['total_inactive_file', 'total_active_file'],
    shown: [
      'total_rss',
      'total_cache',
      'total_shmem',
      'total_mapped_file',
      'total_inactive_file',
      'total_active_file',
    ],
  },
] as const;

/** Reads a file whole, or nothing if it can't be read. Passed in by tests. */
export type ReadFile = (path: string) => string | undefined;

const readSystemFile: ReadFile = (path) => {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    return undefined;
  }
};

/** What Kibana's container holds now. */
export interface ContainerUsage {
  /** Where the figures come from: the container's own files, or Node when they can't be used. */
  readonly source: 'cgroup v2' | 'cgroup v1' | 'node';
  /** The container's limit, or 0 when the process isn't in a limited container. */
  readonly limitBytes: number;
  /** Everything the container is charged for, every process in it and the file cache counted. */
  readonly usageBytes: number;
  /** Of that, the file cache: the kernel drops it before it kills a process. 0 from Node. */
  readonly fileCacheBytes: number;
  /** What the container has left once the file cache is dropped. */
  readonly availableBytes: number;
  /** The container's own breakdown, in bytes, where its files were read. */
  readonly stat?: Readonly<Record<string, number>>;
}

/** The container's limit, or 0 where there is none: Node gives a number past any real memory for "max". */
const limitOf = (): number => {
  const limit = process.constrainedMemory();
  return Number.isFinite(limit) && limit > 0 && limit <= Number.MAX_SAFE_INTEGER ? limit : 0;
};

/**
 * What the container holds now. The container's files are trusted only when their usage agrees
 * with Node's own reading, within a twentieth of the limit: Node finds the process's own cgroup,
 * and these paths are the container's only where the container was given its own view of them.
 */
export const readContainerMemory = (readFile: ReadFile = readSystemFile): ContainerUsage => {
  const limitBytes = limitOf();
  const nodeAvailable = process.availableMemory();
  const fromNode: ContainerUsage = {
    source: 'node',
    limitBytes,
    usageBytes: limitBytes > 0 ? Math.max(0, limitBytes - nodeAvailable) : 0,
    fileCacheBytes: 0,
    availableBytes: nodeAvailable,
  };
  if (limitBytes === 0) return fromNode;
  for (const files of CGROUP_FILES) {
    const usageBytes = Number(readFile(files.usage)?.trim());
    const statText = readFile(files.stat);
    if (Number.isFinite(usageBytes) && statText !== undefined) {
      const all = new Map<string, number>();
      for (const line of statText.split('\n')) {
        const [name, value] = line.split(' ');
        if (name && Number.isFinite(Number(value))) all.set(name, Number(value));
      }
      const fileCacheBytes = files.fileCache.reduce((sum, name) => sum + (all.get(name) ?? 0), 0);
      const agrees = Math.abs(usageBytes - fromNode.usageBytes) <= limitBytes / 20;
      if (agrees && fileCacheBytes <= usageBytes) {
        return {
          source: files.source,
          limitBytes,
          usageBytes,
          fileCacheBytes,
          availableBytes: limitBytes - (usageBytes - fileCacheBytes),
          stat: Object.fromEntries(
            files.shown.flatMap((name) => (all.has(name) ? [[name, all.get(name) ?? 0]] : []))
          ),
        };
      }
    }
  }
  return fromNode;
};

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
  /** What the container has left now, every process in it counted and the file cache dropped. */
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

const CONTAINER_MEMORY: ContainerMemory = {
  limit: limitOf,
  available: () => readContainerMemory().availableBytes,
};

/**
 * A guard that keeps `reserveBytes` of the container free, or nothing where the process has no
 * container limit: on a developer's machine there is nothing to be killed by.
 */
export const memoryGuard = (
  reserveBytes: number,
  memory: ContainerMemory = CONTAINER_MEMORY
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
