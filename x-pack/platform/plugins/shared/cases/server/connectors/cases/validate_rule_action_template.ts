/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { LATEST_TEMPLATE_VERSION } from '../../../common/constants';
import type { CasesClient } from '../../client';

interface ValidateRuleActionTemplateArgs {
  casesClient: CasesClient;
  templateId: string | null | undefined;
  templateVersion: string | null | undefined;
}

/**
 * Rejects a rule action pinned to a template version that does not exist.
 *
 * Only pinned versions of an existing template are checked. `latest`, legacy actions without a
 * version, and templates that no longer exist are accepted, so rules that reference a deleted
 * template stay editable; at run time those fall back to the default case fields.
 */
export const validateRuleActionTemplate = async ({
  casesClient,
  templateId,
  templateVersion,
}: ValidateRuleActionTemplateArgs): Promise<void> => {
  if (!templateId || templateVersion == null || templateVersion === LATEST_TEMPLATE_VERSION) {
    return;
  }

  // Check the pin itself first: a historical version keeps its original owner, so it can be
  // readable even when the latest version has moved to an owner the user cannot access.
  const pinnedTemplate = await casesClient.templates.getTemplate(templateId, templateVersion, {
    includeDeleted: false,
  });

  if (pinnedTemplate) {
    return;
  }

  const latestTemplate = await casesClient.templates.getTemplate(templateId, undefined, {
    includeDeleted: false,
  });

  if (!latestTemplate) {
    return;
  }

  throw Boom.badRequest(
    `Template "${templateId}" has no version ${templateVersion}. Use a version between 1 and ${latestTemplate.attributes.templateVersion}, or "${LATEST_TEMPLATE_VERSION}".`
  );
};
