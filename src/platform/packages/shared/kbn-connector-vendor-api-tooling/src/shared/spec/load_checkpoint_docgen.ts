/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { OpenApiDocument } from '../../emulator/schema/types';
import { convertCheckPointDocgen } from '../convert/checkpoint_docgen/convert_checkpoint_docgen';

const APIS_FILE = 'apis.json';
const EXAMPLES_FILE = 'examples.json';

/** The `examples.json` next to a Check Point reference's `apis.json`, in the same version's folder. */
export const examplesUrlOf = (url: string): string => {
  const { pathname } = new URL(url);
  if (!pathname.endsWith(`/${APIS_FILE}`)) {
    throw new Error(
      `${url}: a checkpoint-docgen source is the reference's ${APIS_FILE}, such as https://sc1.checkpoint.com/documents/latest/APIs/data/v2.2.1/dynamic/${APIS_FILE}`
    );
  }
  return new URL(EXAMPLES_FILE, url).href;
};

/**
 * Fetches a Check Point Management API reference, its `apis.json` and the `examples.json` next
 * to it, and converts them to OpenAPI.
 */
export const loadCheckPointDocgen = async ({
  url,
  fetchText,
}: {
  readonly url: string;
  readonly fetchText: (url: string) => Promise<string>;
}): Promise<OpenApiDocument> => {
  const [apis, examples] = await Promise.all([fetchText(url), fetchText(examplesUrlOf(url))]);
  return convertCheckPointDocgen({ apis: JSON.parse(apis), examples: JSON.parse(examples) });
};
