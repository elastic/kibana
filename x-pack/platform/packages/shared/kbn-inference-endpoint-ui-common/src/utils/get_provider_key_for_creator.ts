/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ServiceProviderKeys } from '../constants';

const CREATOR_TO_PROVIDER_KEY: Record<string, ServiceProviderKeys> = {
  Anthropic: ServiceProviderKeys.anthropic,
  Elastic: ServiceProviderKeys.elastic,
  Google: ServiceProviderKeys.googleaistudio,
  Jina: ServiceProviderKeys.jinaai,
  Microsoft: ServiceProviderKeys.azureopenai,
  OpenAI: ServiceProviderKeys.openai,
};

export const getProviderKeyForCreator = (creator: string): ServiceProviderKeys | undefined =>
  CREATOR_TO_PROVIDER_KEY[creator];
