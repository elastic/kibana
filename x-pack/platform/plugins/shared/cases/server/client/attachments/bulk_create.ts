/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsUtils } from '@kbn/core/server';

import { BulkCreateUnifiedAttachmentsRequestSchema } from '../../../common/types/api/attachment/v2';
import type { Case, UnifiedAttachment } from '../../../common/types/domain';
import type { UnifiedAttachmentPayload } from '../../../common/types/domain/attachment/v2';
import { decodeWithExcessOrThrowZod } from '../../common/runtime_types';
import { flattenAttachmentSavedObject } from '../../common/utils';
import { toUnifiedAttachment } from '../../services/attachments/operations/utils';

import { CaseCommentModel } from '../../common/models';
import { createCaseError } from '../../common/error';
import type { CasesClientArgs } from '..';
import type { AttachmentSavedObjectTransformedV2 } from '../../common/types/attachments_v2';

import type { OwnerEntity } from '../../authorization';
import { Operations } from '../../authorization';
import type { BulkCreateArgs } from './types';
import { validateUnifiedAttachments } from './validators';
import { validateMaxUserActions } from '../../common/validators';
import { emitAttachmentsAddedEvent } from './trigger_utils';
import { extractAndAddObservables } from './extract_observables';
import { expandChatAttachmentsOnWrite } from './expand_chat_attachments';

/** Persists validated attachments via `CaseCommentModel.bulkCreate`, emits triggers, and extracts observables. */
export const persistBulkAttachments = async ({
  caseId,
  attachments,
  operation,
  getTriggerAttachmentType = (type) => type,
  clientArgs,
}: {
  caseId: string;
  attachments: UnifiedAttachmentPayload[];
  operation: typeof Operations.createComment | typeof Operations.bulkCreateAttachments;
  getTriggerAttachmentType?: (type: string) => string;
  clientArgs: CasesClientArgs;
}): Promise<{
  model: CaseCommentModel;
  attachmentsWithIds: Array<{ id: string } & UnifiedAttachmentPayload>;
  createdAttachments: AttachmentSavedObjectTransformedV2[];
}> => {
  const {
    authorization,
    unifiedAttachmentTypeRegistry,
    services: { userActionService },
  } = clientArgs;

  await validateMaxUserActions({
    caseId,
    userActionService,
    userActionsToAdd: attachments.length,
  });

  attachments.forEach((attachment) => {
    validateUnifiedAttachments({
      query: attachment,
      unifiedAttachmentTypeRegistry,
    });
  });

  const attachmentsWithIds: Array<{ id: string } & UnifiedAttachmentPayload> = attachments.map(
    (attachment) => ({
      id: SavedObjectsUtils.generateId(),
      ...attachment,
    })
  );
  const entities: OwnerEntity[] = attachmentsWithIds.map(({ id, owner }) => ({ owner, id }));

  if (entities.length > 0) {
    await authorization.ensureAuthorized({
      operation,
      entities,
    });
  }

  const model = await CaseCommentModel.create(caseId, clientArgs);

  // An empty request has no attachment owners, so check the case owner instead.
  if (entities.length === 0) {
    await authorization.ensureAuthorized({
      operation,
      entities: [{ owner: model.savedObject.attributes.owner, id: caseId }],
    });
  }

  const { model: updatedModel, attachments: createdAttachments } = await model.bulkCreate({
    attachments: attachmentsWithIds,
  });

  const {
    attributes: { owner, settings },
  } = model.savedObject;
  const caseInfo = { id: caseId, owner };

  const createdIds = new Set(createdAttachments.map(({ id }) => id));
  const idsByType = new Map<string, string[]>();
  for (const attachment of attachmentsWithIds.filter(({ id }) => createdIds.has(id))) {
    const ids = idsByType.get(attachment.type) ?? [];
    ids.push(attachment.id);
    idsByType.set(attachment.type, ids);
  }
  for (const [type, ids] of idsByType) {
    emitAttachmentsAddedEvent(clientArgs, caseInfo, ids, getTriggerAttachmentType(type));
  }

  // This call never throws — failures are logged and do not abort the attachment creation.
  const caseWithObservables = await extractAndAddObservables(
    caseId,
    attachments,
    { settings, owner },
    clientArgs
  );

  return {
    model: caseWithObservables ? updatedModel.newObjectWithInfo(caseWithObservables) : updatedModel,
    attachmentsWithIds,
    createdAttachments,
  };
};

const createAttachments = async (
  args: BulkCreateArgs,
  clientArgs: CasesClientArgs
): Promise<{
  model: CaseCommentModel;
  createdAttachments: AttachmentSavedObjectTransformedV2[];
}> => {
  const { attachments, caseId, chatExpansionMode, liveChatAttachments } = args;
  const { logger } = clientArgs;

  try {
    const rawDecodedAttachments = decodeWithExcessOrThrowZod(
      BulkCreateUnifiedAttachmentsRequestSchema
    )(attachments);
    const decodedAttachments = await expandChatAttachmentsOnWrite({
      attachments: rawDecodedAttachments,
      caseId,
      operation: Operations.bulkCreateAttachments,
      clientArgs,
      expansionMode: chatExpansionMode,
      liveChatAttachments,
    });

    const { model, createdAttachments } = await persistBulkAttachments({
      caseId,
      attachments: decodedAttachments,
      operation: Operations.bulkCreateAttachments,
      clientArgs,
    });

    return {
      model,
      createdAttachments,
    };
  } catch (error) {
    throw createCaseError({
      message: `Failed while bulk creating attachment to case id: ${caseId} error: ${error}`,
      error,
      logger,
    });
  }
};

/**
 * Create attachments to a case. Returns the created attachments.
 */
export const bulkCreate = async (
  args: BulkCreateArgs,
  clientArgs: CasesClientArgs
): Promise<UnifiedAttachment[]> => {
  const { createdAttachments } = await createAttachments(args, clientArgs);

  return createdAttachments.map((attachment) =>
    toUnifiedAttachment(flattenAttachmentSavedObject(attachment))
  );
};

/**
 * Create attachments to a case. Returns the case with all its attachments.
 */
export const bulkCreateAndGetCase = async (
  args: BulkCreateArgs,
  clientArgs: CasesClientArgs
): Promise<Case> => {
  const { model } = await createAttachments(args, clientArgs);

  return model.encodeWithComments();
};
