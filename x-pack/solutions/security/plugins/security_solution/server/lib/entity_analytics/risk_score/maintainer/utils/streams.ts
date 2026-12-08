/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export interface ChunkRule<T, S> {
  start: (first: T) => S;
  fits: (state: S, next: T) => boolean;
  add: (state: S, next: T) => S;
}

export async function* chunks<T, S>(
  source: AsyncIterable<T>,
  { start, fits, add }: ChunkRule<T, S>
): AsyncGenerator<T[]> {
  let chunk: { items: T[]; state: S } | undefined;
  for await (const item of source) {
    if (chunk !== undefined && fits(chunk.state, item)) {
      chunk.items.push(item);
      chunk.state = add(chunk.state, item);
    } else {
      if (chunk !== undefined) {
        yield chunk.items;
      }
      chunk = { items: [item], state: start(item) };
    }
  }
  if (chunk !== undefined) {
    yield chunk.items;
  }
}

export async function* map<T, U>(
  source: AsyncIterable<T>,
  transform: (item: T) => U | Promise<U>
): AsyncGenerator<U> {
  for await (const item of source) {
    yield await transform(item);
  }
}
