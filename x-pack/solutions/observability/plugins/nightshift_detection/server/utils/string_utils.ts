/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Cuts the text to `maxLength` UTF-16 code units. */
export const cutText = (text: string, maxLength: number): { text: string; cut: boolean } =>
  text.length <= maxLength ? { text, cut: false } : { text: text.slice(0, maxLength), cut: true };
