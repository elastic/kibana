/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createHash } from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import { lazySchema, z } from '@kbn/zod/v4';
import { errorMessage } from '../../emulator/schema/error_message';
import { readOptional } from '../common/vendor_api_files';
import { HttpStatusError } from './http_status_error';

type FetchText = (url: string) => Promise<string>;

/**
 * Where the documents of authenticated sources are saved by a run that has the credentials, and
 * read by one that doesn't, such as the update-connector fixer's agent.
 */
export interface SavedSpecs {
  readonly directory: string;
  readonly mode: 'save' | 'read';
}

const savedSchema = lazySchema(() =>
  z.union([
    z.object({ url: z.string(), text: z.string() }).strict(),
    // A failure is saved too, so the reading run reports why, such as `credential expired`.
    z.object({ url: z.string(), error: z.string(), status: z.number().optional() }).strict(),
  ])
);

const fileOf = (directory: string, url: string) =>
  path.join(directory, `${createHash('sha256').update(url).digest('hex').slice(0, 32)}.json`);

/** Fetches with `fetchText` and saves what it returned, or how it failed, to `directory`. */
export const savingFetch =
  (directory: string, fetchText: FetchText): FetchText =>
  async (url) => {
    const save = async (saved: z.infer<typeof savedSchema>) => {
      await fs.mkdir(directory, { recursive: true });
      await fs.writeFile(fileOf(directory, url), JSON.stringify(saved));
    };
    let text: string;
    try {
      text = await fetchText(url);
    } catch (error) {
      // The status tells a missing file, which a loader may accept, from an outage.
      const status = error instanceof HttpStatusError ? { status: error.status } : {};
      await save({ url, error: errorMessage(error), ...status });
      throw error;
    }
    await save({ url, text });
    return text;
  };

/** Answers with what `savingFetch` saved to `directory`, and never takes the network. */
export const savedFetch =
  (directory: string): FetchText =>
  async (url) => {
    const contents = await readOptional(fileOf(directory, url));
    if (contents === undefined) {
      throw new Error(
        `${url} needs a credential and is not among the saved specs, so this run can't read it`
      );
    }
    const saved = savedSchema.parse(JSON.parse(contents));
    if ('text' in saved) {
      return saved.text;
    }
    const { error, status } = saved;
    throw status === undefined
      ? new Error(error)
      : new HttpStatusError(status, error.replace(`${status} `, ''));
  };
