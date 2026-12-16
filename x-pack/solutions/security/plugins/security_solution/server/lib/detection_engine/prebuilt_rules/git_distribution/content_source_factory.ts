/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ContentSource, FeedLinks } from './content_source';
import type { LibraryDefinition } from './library_definition';
import { createLinkedContentSource } from './linked_source/linked_content_source';

/**
 * Reads the library from its configured entry point, signed bundles as static files or a git
 * repo, and from the other form once the feed has pointed to it.
 */
export function createContentSource(
  definition: LibraryDefinition,
  storedLinks?: FeedLinks
): ContentSource {
  return createLinkedContentSource(definition, { storedLinks });
}
