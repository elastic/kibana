/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpSetup } from '@kbn/core/public';
import { INTERNAL_BASE_STACK_CONNECTORS_API_PATH } from '../../../common';
import type { EmailConfig } from '../types';

export interface EmailServiceConfig
  extends Partial<Pick<EmailConfig, 'host' | 'port' | 'secure'>> {
  isAwsSesOverride?: boolean;
}

export async function getServiceConfig({
  http,
  service,
}: {
  http: HttpSetup;
  service: string;
}): Promise<EmailServiceConfig> {
  return await http.get(`${INTERNAL_BASE_STACK_CONNECTORS_API_PATH}/_email_config/${service}`);
}
