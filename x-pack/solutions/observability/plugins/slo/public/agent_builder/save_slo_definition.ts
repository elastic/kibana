/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { UpdateOriginResponse } from '@kbn/agent-builder-common/attachments';
import type { CoreStart, IHttpFetchError, ResponseErrorBody } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';
import { omit } from 'lodash';
import type { SLORepositoryClient } from '../types';
import type { SloDefinitionAttachment } from './types';

type ServerError = IHttpFetchError<ResponseErrorBody>;
type UpdateOrigin = (origin: string) => Promise<UpdateOriginResponse | undefined>;

interface SloDefinitionSaverServices {
  sloClient: SLORepositoryClient;
  toasts: CoreStart['notifications']['toasts'];
  overlays: CoreStart['overlays'];
}

interface SaveParams {
  attachment: SloDefinitionAttachment;
  updateOrigin: UpdateOrigin;
}

export interface SloDefinitionSaver {
  getTargetSloId: (attachment: SloDefinitionAttachment) => string | undefined;
  save: (params: SaveParams) => Promise<void>;
}

/** Creates the handlers that save an SLO definition attachment through the SLO API. */
export const createSloDefinitionSaver = ({
  sloClient,
  toasts,
  overlays,
}: SloDefinitionSaverServices): SloDefinitionSaver => {
  // A rendered attachment may not reflect the origin set by its own save.
  const createdSloIds = new Map<string, string>();
  const savingAttachmentIds = new Set<string>();

  const getTargetSloId = (attachment: SloDefinitionAttachment): string | undefined =>
    attachment.data.sloId ?? attachment.origin ?? createdSloIds.get(attachment.id);

  // The SLO is saved when this runs: a failed link is reported on its own, not as a failed save.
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
    createdSloIds.set(attachment.id, id);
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

  return { getTargetSloId, save };
};
