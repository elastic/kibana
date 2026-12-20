/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Edges as the load delivers them, before the neighbor arrays exist: 9 bytes an edge, in fixed
 * chunks of typed arrays, so growing never copies and two lists join by moving chunks.
 */
import type { NodeId } from './id_table';

export interface EdgeChunk {
  readonly src: Uint32Array;
  readonly dst: Uint32Array;
  readonly kind: Uint8Array;
  length: number;
}

export class EdgeList {
  readonly chunks: EdgeChunk[] = [];
  readonly #chunkCapacity: number;

  /** Chunks of about a million edges (9 MB). */
  constructor(chunkCapacity = 1 << 20) {
    this.#chunkCapacity = chunkCapacity;
  }

  push(src: NodeId, dst: NodeId, kind: number): void {
    let chunk = this.chunks[this.chunks.length - 1];
    if (chunk === undefined || chunk.length === this.#chunkCapacity) {
      const c = this.#chunkCapacity;
      chunk = {
        src: new Uint32Array(c),
        dst: new Uint32Array(c),
        kind: new Uint8Array(c),
        length: 0,
      };
      this.chunks.push(chunk);
    }
    chunk.src[chunk.length] = src;
    chunk.dst[chunk.length] = dst;
    chunk.kind[chunk.length] = kind;
    chunk.length++;
  }

  /** Move every edge of `other` into this list. */
  append(other: EdgeList): void {
    this.chunks.push(...other.chunks);
    other.chunks.length = 0;
  }

  public get length(): number {
    return this.chunks.reduce((sum, c) => sum + c.length, 0);
  }

  forEach(visit: (src: NodeId, dst: NodeId, kind: number) => void): void {
    for (const c of this.chunks)
      for (let i = 0; i < c.length; i++) visit(c.src[i], c.dst[i], c.kind[i]);
  }

  /** Bytes held by the list. */
  bytes(): number {
    return this.chunks.reduce(
      (sum, c) => sum + c.src.byteLength + c.dst.byteLength + c.kind.byteLength,
      0
    );
  }
}
