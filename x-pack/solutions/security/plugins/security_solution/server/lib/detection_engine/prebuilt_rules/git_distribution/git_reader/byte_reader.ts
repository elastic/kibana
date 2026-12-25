/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Pull-based byte reader over an async chunk source. Keeps at most a few chunks buffered.
 */
export class ByteReader {
  private readonly iterator: AsyncIterator<Uint8Array>;
  private buffer: Buffer = Buffer.alloc(0);
  private ended = false;
  private onConsume?: (bytes: Buffer) => void;

  constructor(source: AsyncIterable<Uint8Array>) {
    this.iterator = source[Symbol.asyncIterator]();
  }

  /** Registers a callback receiving every byte that is consumed, in order. */
  setConsumeListener(listener: ((bytes: Buffer) => void) | undefined): void {
    this.onConsume = listener;
  }

  public get buffered(): Buffer {
    return this.buffer;
  }

  /** Pulls from the source until at least `size` bytes are buffered or the source ends. */
  async fill(size: number): Promise<void> {
    while (this.buffer.length < size && !this.ended) {
      const next = await this.iterator.next();

      if (next.done) {
        this.ended = true;
        return;
      }

      this.buffer =
        this.buffer.length === 0
          ? Buffer.from(next.value.buffer, next.value.byteOffset, next.value.byteLength)
          : Buffer.concat([this.buffer, next.value]);
    }
  }

  async read(size: number): Promise<Buffer | undefined> {
    await this.fill(size);

    if (this.buffer.length < size) {
      return undefined;
    }

    return this.consume(size);
  }

  async readByte(): Promise<number | undefined> {
    const bytes = await this.read(1);

    return bytes?.[0];
  }

  /** Reads up to and including the next `\n`. Returns `undefined` at a clean end of input. */
  async readLine(maxLength: number): Promise<string | undefined> {
    for (;;) {
      const index = this.buffer.indexOf(0x0a);
      const lineLength = index >= 0 ? index : this.buffer.length;

      if (lineLength > maxLength) {
        throw new RangeError('line too long');
      }

      if (index >= 0) {
        return this.consume(index + 1).toString('utf8', 0, index);
      }

      if (this.ended) {
        return undefined;
      }

      await this.fill(this.buffer.length + 1);
    }
  }

  consume(size: number): Buffer {
    const bytes = this.buffer.subarray(0, size);

    this.buffer = this.buffer.subarray(size);
    this.onConsume?.(bytes);

    return bytes;
  }

  async atEnd(): Promise<boolean> {
    await this.fill(1);

    return this.buffer.length === 0;
  }
}
