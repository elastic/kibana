/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const SECRET_NAME_MAX_LENGTH = 128;
export const SECRET_DESCRIPTION_MAX_LENGTH = 1024;
/**
 * Consumers mask values by searching output for them. A shorter value would also match ordinary
 * text, garbling the output and hinting at the value through what gets masked.
 */
export const SECRET_VALUE_MIN_LENGTH = 8;
export const SECRET_VALUE_MAX_LENGTH = 16384;
/** Bounds the work of a list, which returns every secret of a space. */
export const SECRETS_MAX_PER_SPACE = 10_000;
/** Bounds the reads of a resolve, which reads each name on its own. */
export const SECRETS_MAX_PER_RESOLVE = 100;
export const SECRET_PROVIDER_NAME_MAX_LENGTH = 255;
/** Bounds the work of a list, which returns every secret provider of a space. */
export const SECRET_PROVIDERS_MAX_PER_SPACE = 100;
