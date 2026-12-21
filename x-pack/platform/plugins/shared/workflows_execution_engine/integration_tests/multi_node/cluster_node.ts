/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TaskRegisterDefinition } from '@kbn/task-manager-plugin/server';

/**
 * One simulated Kibana node: its own plugin instance (and therefore its own task runners and
 * in-process state) over the cluster's shared Elasticsearch and Task Manager.
 */
export class ClusterNode {
  public crashed = false;
  private pausedWrites: Promise<void> | undefined;
  private resumeWrites: (() => void) | undefined;
  private readonly abortControllers = new Set<AbortController>();

  constructor(
    public readonly id: string,
    public readonly taskDefinitions: Record<string, TaskRegisterDefinition>,
    private readonly runInNode: <T>(nodeId: string, fn: () => Promise<T>) => Promise<T>
  ) {}

  /** Runs `fn` as this node, so writes and connector calls are attributed to it. */
  public run<T>(fn: () => Promise<T>): Promise<T> {
    return this.runInNode(this.id, fn);
  }

  public get isFrozen(): boolean {
    return this.pausedWrites !== undefined;
  }

  /** Holds this node's execution writes until `thaw`, as a GC pause or a network partition. */
  public freeze(): void {
    if (this.pausedWrites) return;
    this.pausedWrites = new Promise<void>((resolve) => {
      this.resumeWrites = resolve;
    });
  }

  public thaw(): void {
    this.resumeWrites?.();
    this.pausedWrites = undefined;
    this.resumeWrites = undefined;
  }

  /** The process died: it never writes again, and nothing it was running will finish. */
  public crash(): void {
    this.crashed = true;
    this.freeze();
  }

  public waitUntilMayWrite(): Promise<void> {
    return this.pausedWrites ?? Promise.resolve();
  }

  public trackAbortController(controller: AbortController): void {
    this.abortControllers.add(controller);
  }

  public abortAll(): void {
    this.abortControllers.forEach((controller) => controller.abort());
  }
}
