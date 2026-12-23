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

interface PersistParams {
  sloClient: SLORepositoryClient;
  toasts: CoreStart['notifications']['toasts'];
  overlays: CoreStart['overlays'];
  attachment: SloDefinitionAttachment;
  /** Tells apart the versions of an attachment. */
  savedKey: string;
  sloId: string | undefined;
  updateOrigin: (origin: string) => Promise<unknown>;
  onSaved: (sloId: string) => void;
}

// By attachment id, so that two versions of an attachment are never saved at the same time.
const savingKeys = new Map<string, string>();

const getErrorMessage = (error: IHttpFetchError<ResponseErrorBody>): string =>
  error.body?.message ?? error.message;

const linkToSlo = async (
  { attachment, toasts, updateOrigin }: PersistParams,
  sloId: string
): Promise<void> => {
  await updateOrigin(sloId).catch((error) => {
    toasts.addWarning({
      title: i18n.translate('xpack.slo.agentBuilder.sloDefinition.linkErrorToast', {
        defaultMessage: 'Unable to link this conversation to SLO "{name}"',
        values: { name: attachment.data.definition.name },
      }),
      text: getErrorMessage(error),
    });
  });
};

const createSlo = async (params: PersistParams): Promise<void> => {
  const { attachment, onSaved, sloClient, toasts } = params;
  const { definition } = attachment.data;
  const { id } = await sloClient.fetch('POST /api/observability/slos 2023-10-31', {
    params: { body: definition },
  });
  onSaved(id);
  await linkToSlo(params, id);
  toasts.addSuccess(
    i18n.translate('xpack.slo.agentBuilder.sloDefinition.createdToast', {
      defaultMessage: 'Created SLO "{name}"',
      values: { name: definition.name },
    })
  );
};

const confirmOverwrite = (overlays: CoreStart['overlays'], name: string): Promise<boolean> =>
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

const updateSlo = async (params: PersistParams, sloId: string): Promise<void> => {
  const { attachment, onSaved, overlays, sloClient, toasts } = params;
  const { definition } = attachment.data;
  const proposedAt = attachment.versionData?.createdAt;
  const { updatedAt } = await sloClient.fetch('GET /api/observability/slos/{id} 2023-10-31', {
    params: { path: { id: sloId }, query: {} },
  });
  const hasChangedSinceProposal =
    proposedAt !== undefined && Date.parse(updatedAt) > Date.parse(proposedAt);
  if (hasChangedSinceProposal && !(await confirmOverwrite(overlays, definition.name))) {
    return;
  }

  await sloClient.fetch('PUT /api/observability/slos/{id} 2023-10-31', {
    params: { path: { id: sloId }, body: omit(definition, ['id', 'revision']) },
  });
  onSaved(sloId);
  await linkToSlo(params, sloId);
  toasts.addSuccess(
    i18n.translate('xpack.slo.agentBuilder.sloDefinition.updatedToast', {
      defaultMessage: 'Updated SLO "{name}"',
      values: { name: definition.name },
    })
  );
};

/** Creates or updates the SLO of an attachment. Import it lazily: only a save needs it. */
export const persistSloDefinition = async (params: PersistParams): Promise<void> => {
  const { attachment, savedKey, sloId, toasts } = params;
  const inFlightKey = savingKeys.get(attachment.id);
  if (inFlightKey !== undefined) {
    if (inFlightKey !== savedKey) {
      toasts.addWarning(
        i18n.translate('xpack.slo.agentBuilder.sloDefinition.saveInProgressToast', {
          defaultMessage: 'Another save is in progress. Try again when it is done.',
        })
      );
    }
    return;
  }
  savingKeys.set(attachment.id, savedKey);

  try {
    await (sloId === undefined ? createSlo(params) : updateSlo(params, sloId));
  } catch (error) {
    toasts.addDanger({
      title: i18n.translate('xpack.slo.agentBuilder.sloDefinition.saveErrorToast', {
        defaultMessage: 'Unable to save SLO "{name}"',
        values: { name: attachment.data.definition.name },
      }),
      text: getErrorMessage(error),
    });
  } finally {
    savingKeys.delete(attachment.id);
  }
};
