/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { exec, tryExec } from '../shell/exec';

/** The part of a Kubernetes object the CLI reads. */
export interface KubeObject {
  metadata: {
    name: string;
    namespace?: string;
    annotations?: Record<string, string>;
    labels?: Record<string, string>;
    /** Set once deletion was requested; the object lingers until its finalizers are done. */
    deletionTimestamp?: string;
  };
  spec?: Record<string, unknown>;
  status?: Record<string, unknown>;
  data?: Record<string, string>;
}

export interface ResourceRef {
  /** Resource kind as kubectl accepts it, such as `deployment` or `streamunit`. */
  kind: string;
  name: string;
  namespace?: string;
}

/** A thin, typed wrapper around `kubectl`, always pinned to one context. */
export class Kubectl {
  constructor(public readonly context: string) {}

  /** Runs kubectl and returns stdout, failing with kubectl's own message. */
  public run(args: string[], input?: string): Promise<string> {
    return exec('kubectl', this.withContext(args), { input });
  }

  /** Whether the API server of the context answers. */
  public async isReachable(): Promise<boolean> {
    const { exitCode } = await tryExec(
      'kubectl',
      this.withContext(['get', 'namespace', 'default', '--request-timeout=5s'])
    );
    return exitCode === 0;
  }

  /** Reads one object, or `undefined` when it does not exist. */
  public async get(ref: ResourceRef): Promise<KubeObject | undefined> {
    const { stdout, exitCode } = await tryExec(
      'kubectl',
      this.withContext(['get', ref.kind, ref.name, ...namespaceArgs(ref.namespace), '-o', 'json'])
    );
    return exitCode === 0 ? (JSON.parse(stdout) as KubeObject) : undefined;
  }

  /** Lists objects of a kind, optionally filtered by a label selector. */
  public async list(
    kind: string,
    { namespace, selector }: { namespace?: string; selector?: string } = {}
  ): Promise<KubeObject[]> {
    const { stdout, exitCode } = await tryExec(
      'kubectl',
      this.withContext([
        'get',
        kind,
        ...namespaceArgs(namespace),
        ...(selector ? ['-l', selector] : []),
        '-o',
        'json',
      ])
    );
    return exitCode === 0 ? (JSON.parse(stdout) as { items: KubeObject[] }).items : [];
  }

  /** Applies manifests, creating or updating whatever they describe. */
  public apply(manifests: string): Promise<string> {
    return this.run(['apply', '-f', '-'], manifests);
  }

  /** Deletes an object and waits for it to be gone; a missing object is not an error. */
  public async delete(ref: ResourceRef): Promise<void> {
    await this.run([
      'delete',
      ref.kind,
      ref.name,
      ...namespaceArgs(ref.namespace),
      '--ignore-not-found',
      '--wait=true',
    ]);
  }

  /** Blocks until a Deployment's rollout finished, failing after the timeout. */
  public async waitForRollout(
    deployment: string,
    namespace: string,
    timeoutSeconds = 180
  ): Promise<void> {
    await this.run([
      'rollout',
      'status',
      `deployment/${deployment}`,
      '-n',
      namespace,
      `--timeout=${timeoutSeconds}s`,
    ]);
  }

  /** Replaces a Deployment's pods and waits for the new ones. */
  public async restart(deployment: string, namespace: string): Promise<void> {
    await this.run(['rollout', 'restart', `deployment/${deployment}`, '-n', namespace]);
    await this.waitForRollout(deployment, namespace);
  }

  /** Sets a Deployment's replica count and waits for the pods to follow, also down to none. */
  public async scale(deployment: string, namespace: string, replicas: number): Promise<void> {
    const object = await this.get({ kind: 'deployment', name: deployment, namespace });
    await this.run([
      'scale',
      `deployment/${deployment}`,
      '-n',
      namespace,
      `--replicas=${replicas}`,
    ]);
    if (replicas > 0) {
      await this.waitForRollout(deployment, namespace);
      return;
    }
    // A rollout counts as finished the moment no replicas are wanted, while the pods are
    // still shutting down, so their deletion is awaited instead.
    const { matchLabels = {} } = (object?.spec?.selector ?? {}) as {
      matchLabels?: Record<string, string>;
    };
    const selector = Object.entries(matchLabels)
      .map(([label, value]) => `${label}=${value}`)
      .join(',');
    if (selector) {
      await this.run([
        'wait',
        '--for=delete',
        'pod',
        '-l',
        selector,
        '-n',
        namespace,
        '--timeout=120s',
      ]);
    }
  }

  /** Recent log lines of a Deployment's pods, for error reports. */
  public async logs(deployment: string, namespace: string, tail = 30): Promise<string> {
    const { stdout } = await tryExec(
      'kubectl',
      this.withContext(['logs', `deployment/${deployment}`, '-n', namespace, `--tail=${tail}`])
    );
    return stdout;
  }

  private withContext(args: string[]): string[] {
    return ['--context', this.context, ...args];
  }
}

const namespaceArgs = (namespace?: string): string[] => (namespace ? ['-n', namespace] : []);
