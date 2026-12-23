/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Fs from 'fs';
import Path from 'path';

const OWNER_ONLY_DIR = 0o700;
const OWNER_ONLY_FILE = 0o600;

/**
 * Files the CLI keeps between runs: cached API keys, the mirrored encryption key, rendered
 * manifests. Several hold secrets, so everything is readable by the owner only.
 */
export class StateStore {
  constructor(public readonly dir: string) {}

  public pathOf(...segments: string[]): string {
    return Path.join(this.dir, ...segments);
  }

  public read(name: string): string | undefined {
    const file = this.pathOf(name);
    return Fs.existsSync(file) ? Fs.readFileSync(file, 'utf8') : undefined;
  }

  public write(name: string, content: string | Buffer): string {
    const file = this.pathOf(name);
    Fs.mkdirSync(Path.dirname(file), { recursive: true, mode: OWNER_ONLY_DIR });
    Fs.writeFileSync(file, content, { mode: OWNER_ONLY_FILE });
    // `mode` only applies when the file is created, so tighten files that already existed.
    Fs.chmodSync(file, OWNER_ONLY_FILE);
    return file;
  }

  public remove(name: string): void {
    Fs.rmSync(this.pathOf(name), { recursive: true, force: true });
  }

  /** Creates (or empties) a directory under the state directory and returns its path. */
  public resetDir(name: string): string {
    this.remove(name);
    const dir = this.pathOf(name);
    Fs.mkdirSync(dir, { recursive: true, mode: OWNER_ONLY_DIR });
    return dir;
  }
}
