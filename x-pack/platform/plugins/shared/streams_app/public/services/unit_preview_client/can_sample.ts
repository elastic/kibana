/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Whether the user may sample records. The preview routes need the Streams V2 manage privilege,
 * which is what `readOnly` is derived from. This is the one place to change if sampling gets a
 * privilege of its own.
 */
export const canSampleUnit = ({ readOnly }: { readOnly: boolean }): boolean => !readOnly;
