/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import { z, lazySchema } from '@kbn/zod/v4';
import { createOtherResult } from '@kbn/agent-builder-server';
import { SET_HYPOTHESES_TOOL_ID } from '../../../common/hypotheses/constants';
import { hypothesesListSchema, type Hypothesis } from '../../../common/hypotheses/hypotheses';
import type { InvestigationsPrivilegesChecker } from '../../investigations/services/check_investigations_privileges';
import { createInvestigationTool } from '../../investigation_attachments';
import type { ResolveUser } from '../../services/resolve_user';
import type { HypothesesService } from '../services/hypotheses_service';

export const setHypothesesToolSchema = lazySchema(() =>
  z.object({
    hypotheses: hypothesesListSchema.describe(
      'Every hypothesis considered so far, each with its own confidence and status, not only those that changed.'
    ),
  })
);

export type SetHypothesesToolParams = z.infer<typeof setHypothesesToolSchema>;

const DESCRIPTION =
  'Record the hypotheses of the investigation, so the user sees them and they are kept with the conversation. ' +
  'This is a snapshot, not a diff: every call must include every hypothesis considered so far, each with its own confidence and status, and replaces the stored list. ' +
  'Call it whenever a hypothesis is added, its confidence changes, or its status changes (investigating, dismissed, confirmed). ' +
  'It does not end the investigation; keep working after calling it.';

export const MULTIPLE_CONFIRMED_WARNING =
  'More than one hypothesis is "confirmed". Report a single root cause for the triggering symptom: merge candidates that jointly produce it, or that are downstream effects of it, into one "confirmed" hypothesis, and mark candidates that do not produce it "dismissed" with a reason saying why. Send a corrected report before your final output.';

export const REMOVED_HYPOTHESES_ATTACHMENT_NOTE =
  'The user removed the hypotheses attachment from this conversation. The hypotheses were recorded but are not shown in the conversation.';

/** Corrections the agent should make before its final output; empty when the list is fine. */
export const getHypothesesWarnings = (hypotheses: Hypothesis[]): string[] =>
  hypotheses.filter(({ status }) => status === 'confirmed').length > 1
    ? [MULTIPLE_CONFIRMED_WARNING]
    : [];

/** `agentic_investigations.set_hypotheses`: the agent's write path for `investigation_hypotheses`. */
export const createSetHypothesesTool = ({
  getHypothesesService,
  resolveUser,
  privileges,
  logger,
}: {
  getHypothesesService: () => HypothesesService;
  resolveUser: ResolveUser;
  privileges: InvestigationsPrivilegesChecker;
  logger: Logger;
}) =>
  createInvestigationTool({
    id: SET_HYPOTHESES_TOOL_ID,
    description: DESCRIPTION,
    schema: setHypothesesToolSchema,
    annotations: {
      title: 'Set Investigation Hypotheses',
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    assertPrivilege: (request) => privileges.assertCanManage(request),
    logger,
    handler: async ({ hypotheses }, { context, conversationId }) => {
      const user = await resolveUser(context.request);
      const { document, attachment } = await getHypothesesService().setFromTool({
        context,
        conversationId,
        hypotheses,
        user,
      });

      const notes = [
        ...getHypothesesWarnings(document.hypotheses),
        ...(attachment === 'removed_by_user' ? [REMOVED_HYPOTHESES_ATTACHMENT_NOTE] : []),
      ];

      return {
        results: [
          createOtherResult({
            acknowledged: true,
            attachment_id: document.id,
            ...(notes.length > 0 && { warning: notes.join(' ') }),
          }),
        ],
      };
    },
  });
