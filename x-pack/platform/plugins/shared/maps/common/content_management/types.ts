/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CamelCasedProperties } from 'type-fest';

/**
 * Stored state. Multi-word keys are snake_case, or camelCase in state saved before
 * descriptors were snake_cased. Read the snake_case key first, then fall back to the camelCase key.
 * Stored state is not validated, so every key is typed as optional.
 * Keys required by the schema are asserted with `!` but not verified.
 */
export type MaybeLegacyCamelCased<T> = Partial<T> & Partial<CamelCasedProperties<T>>;
