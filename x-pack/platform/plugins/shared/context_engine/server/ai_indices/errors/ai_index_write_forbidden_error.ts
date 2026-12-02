/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export class AiIndexWriteForbiddenError extends Error {
  constructor(
    aiIndexId: string,
    reason = 'Writing to it needs the Elasticsearch \'write\' privilege on its backing index.'
  ) {
    super(`AI index '${aiIndexId}' is not writable. ${reason}`);
    this.name = 'AiIndexWriteForbiddenError';
  }
}
