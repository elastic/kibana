/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart, IHttpFetchError, ResponseErrorBody } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';
import { omit } from 'lodash';
import type { SloDefinitionAttachment } from '../../common/agent_builder/slo_definition_attachment';
import type { SLORepositoryClient } from '../types';

type ServerError = IHttpFetchError<ResponseErrorBody>;

interface SloDefinitionSaverServices {
  sloClient: SLORepositoryClient;
  toasts: CoreStart['notifications']['toasts'];
  overlays: CoreStart['overlays'];
}

interface SaveParams {
  attachment: SloDefinitionAttachment;
  updateOrigin: (origin: string) => Promise<unknown>;
}

// Attachment ids can be chosen by the agent and are only unique within a conversation, while the
// saver outlives conversations. The version date tells apart attachments that share an id.
const toSavedKey = ({ id, versionData }: SloDefinitionAttachment): string =>
  `${id}:${versionData?.createdAt ?? ''}`;

export const createSloDefinitionSaver = ({
  sloClient,
  toasts,
  overlays,
}: SloDefinitionSaverServices) => {
  // A rendered attachment may not reflect the origin set by its own save.
  const savedSloIds = new Map<string, string>();
  const savingAttachmentIds = new Set<string>();

  const getTargetSloId = (attachment: SloDefinitionAttachment): string | undefined =>
    attachment.data.sloId ?? attachment.origin ?? savedSloIds.get(toSavedKey(attachment));

  const isSaved = (attachment: SloDefinitionAttachment): boolean =>
    attachment.origin !== undefined || savedSloIds.has(toSavedKey(attachment));

  const linkToSlo = async (
    { attachment, updateOrigin }: SaveParams,
    sloId: string
  ): Promise<void> => {
    await updateOrigin(sloId).catch((error: ServerError) => {
      toasts.addWarning({
        title: i18n.translate('xpack.slo.agentBuilder.sloDefinition.linkErrorToast', {
          defaultMessage: 'Unable to link this conversation to SLO "{name}"',
          values: { name: attachment.data.definition.name },
        }),
        text: error.body?.message ?? error.message,
      });
    });
  };

  const createSlo = async (params: SaveParams): Promise<void> => {
    const { attachment } = params;
    const { definition } = attachment.data;
    const { id } = await sloClient.fetch('POST /api/observability/slos 2023-10-31', {
      params: { body: definition },
    });
    savedSloIds.set(toSavedKey(attachment), id);
    await linkToSlo(params, id);
    toasts.addSuccess(
      i18n.translate('xpack.slo.agentBuilder.sloDefinition.createdToast', {
        defaultMessage: 'Created SLO "{name}"',
        values: { name: definition.name },
      })
    );
  };

  const confirmOverwrite = (name: string): Promise<boolean> =>
    overlays.openConfirm(
      i18n.translate('xpack.slo.agentBuilder.sloDefinition.overwriteConfirmMessage', {
        defaultMessage:
          'SLO "{name}" changed after this proposal was written. Updating it overwrites those changes.',
        values: { name },
      }),
      {
        title: i18n.translate('xpack.slo.agentBuilder.sloDefinition.overwriteConfirmTitle', {
          defaultMessage: 'Overwrite recent changes?',
        }),
        confirmButtonText: i18n.translate(
          'xpack.slo.agentBuilder.sloDefinition.overwriteConfirmButton',
          { defaultMessage: 'Update SLO' }
        ),
        buttonColor: 'warning',
      }
    );

  const updateSlo = async (params: SaveParams, sloId: string): Promise<void> => {
    const { attachment } = params;
    const { definition } = attachment.data;
    const proposedAt = attachment.versionData?.createdAt;
    const { updatedAt } = await sloClient.fetch('GET /api/observability/slos/{id} 2023-10-31', {
      params: { path: { id: sloId }, query: {} },
    });
    const hasChangedSinceProposal =
      proposedAt !== undefined && Date.parse(updatedAt) > Date.parse(proposedAt);
    if (hasChangedSinceProposal && !(await confirmOverwrite(definition.name))) {
      return;
    }

    await sloClient.fetch('PUT /api/observability/slos/{id} 2023-10-31', {
      params: { path: { id: sloId }, body: omit(definition, ['id', 'revision']) },
    });
    savedSloIds.set(toSavedKey(attachment), sloId);
    await linkToSlo(params, sloId);
    toasts.addSuccess(
      i18n.translate('xpack.slo.agentBuilder.sloDefinition.updatedToast', {
        defaultMessage: 'Updated SLO "{name}"',
        values: { name: definition.name },
      })
    );
  };

  const save = async (params: SaveParams): Promise<void> => {
    const { id: attachmentId } = params.attachment;
    if (savingAttachmentIds.has(attachmentId)) {
      return;
    }
    savingAttachmentIds.add(attachmentId);

    const sloId = getTargetSloId(params.attachment);
    await (sloId === undefined ? createSlo(params) : updateSlo(params, sloId))
      .catch((error: ServerError) => {
        toasts.addDanger({
          title: i18n.translate('xpack.slo.agentBuilder.sloDefinition.saveErrorToast', {
            defaultMessage: 'Unable to save SLO "{name}"',
            values: { name: params.attachment.data.definition.name },
          }),
          text: error.body?.message ?? error.message,
        });
      })
      .finally(() => {
        savingAttachmentIds.delete(attachmentId);
      });
  };

  return { getTargetSloId, isSaved, save };
};
