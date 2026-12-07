/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SourceReader } from './types';
import { claudeCodeReader } from './claude_code';
import {
  agentBuilderReader,
  chatGptEnterpriseReader,
  claudeDesktopReader,
  codexReader,
  googleAdkReader,
} from './indexed_sources';

/**
 * The source readers, in the order they run. Registering a reader is how a source joins the job:
 * there is no branch on the source anywhere else. Endpoint is not here, because it is not a source
 * of groups of its own. Its launches are read by the process join, which a reader joins to through
 * the exact link its groups declare.
 */
// The raw type of each reader is its own, so the registry holds them with that type erased.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const SOURCE_READERS: ReadonlyArray<SourceReader<any>> = [
  claudeCodeReader,
  agentBuilderReader,
  claudeDesktopReader,
  googleAdkReader,
  codexReader,
  chatGptEnterpriseReader,
];
