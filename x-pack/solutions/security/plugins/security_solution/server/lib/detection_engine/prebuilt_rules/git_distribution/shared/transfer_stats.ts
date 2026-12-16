/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export interface TransferStats {
  /** HTTP requests sent to the source. */
  requests: number;
  /** Response body bytes received from the source, as read (after transport decompression). */
  bytes: number;
}

export interface TransferTracker {
  /** Same contract as `fetch`, but counts the requests and the body bytes that are read. */
  fetch: typeof fetch;
  stats(): TransferStats;
}

export function createTransferTracker(baseFetch: typeof fetch = fetch): TransferTracker {
  const counters: TransferStats = { requests: 0, bytes: 0 };

  return {
    fetch: async (input, init) => {
      counters.requests += 1;

      const response = await baseFetch(input, init);

      if (!response.body) {
        return response;
      }

      const counting = new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          counters.bytes += chunk.length;
          controller.enqueue(chunk);
        },
      });

      return new Response(response.body.pipeThrough(counting), {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      });
    },
    stats: () => ({ ...counters }),
  };
}
