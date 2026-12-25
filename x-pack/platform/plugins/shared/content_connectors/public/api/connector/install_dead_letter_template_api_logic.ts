/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpSetup } from '@kbn/core/public';
import type { Actions } from '../api_logic/create_api_logic';
import { createApiLogic } from '../api_logic/create_api_logic';

export interface InstallDeadLetterTemplateArgs {
  connectorId: string;
  http?: HttpSetup;
}

export interface InstallDeadLetterTemplateResponse {
  dataStream?: string;
  installed: boolean;
  templateName?: string;
}

export const installDeadLetterTemplate = async ({
  connectorId,
  http,
}: InstallDeadLetterTemplateArgs) => {
  const route = `/internal/content_connectors/connectors/${encodeURIComponent(
    connectorId
  )}/dead_letter_template`;

  return await http?.post<InstallDeadLetterTemplateResponse>(route);
};

export const InstallDeadLetterTemplateApiLogic = createApiLogic(
  ['install_dead_letter_template_api_logic'],
  installDeadLetterTemplate,
  { clearFlashMessagesOnMakeRequest: false, showErrorFlash: false }
);

export type InstallDeadLetterTemplateActions = Actions<
  InstallDeadLetterTemplateArgs,
  InstallDeadLetterTemplateResponse | undefined
>;
