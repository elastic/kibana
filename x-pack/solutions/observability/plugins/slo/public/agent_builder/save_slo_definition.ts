/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart } from '@kbn/core/public';
import type { SloDefinitionAttachment } from '../../common/agent_builder/slo_definition_attachment';
import type { SLORepositoryClient } from '../types';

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

// The origin is kept when the agent revises a saved attachment, so it does not tell on its own
// whether the displayed version was saved.
const isRevisedSinceSave = ({ versionData }: SloDefinitionAttachment): boolean =>
  versionData?.originSyncedAt !== undefined &&
  Date.parse(versionData.createdAt) > Date.parse(versionData.originSyncedAt);

export const createSloDefinitionSaver = (services: SloDefinitionSaverServices) => {
  // A rendered attachment may not reflect the origin set by its own save.
  const savedSloIds = new Map<string, string>();
  const listeners = new Set<() => void>();

  const getTargetSloId = (attachment: SloDefinitionAttachment): string | undefined =>
    attachment.data.sloId ?? attachment.origin ?? savedSloIds.get(toSavedKey(attachment));

  const isSaved = (attachment: SloDefinitionAttachment): boolean =>
    savedSloIds.has(toSavedKey(attachment)) ||
    (attachment.origin !== undefined && !isRevisedSinceSave(attachment));

  /** Calls the listener after each save, and returns the function that removes it. */
  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const markSaved = (attachment: SloDefinitionAttachment, sloId: string): void => {
    savedSloIds.set(toSavedKey(attachment), sloId);
    listeners.forEach((listener) => listener());
  };

  const save = async ({ attachment, updateOrigin }: SaveParams): Promise<void> => {
    try {
      const { persistSloDefinition } = await import('./persist_slo_definition');
      await persistSloDefinition({
        ...services,
        attachment,
        savedKey: toSavedKey(attachment),
        sloId: getTargetSloId(attachment),
        updateOrigin,
        onSaved: (sloId) => markSaved(attachment, sloId),
      });
    } catch (error) {
      // The code that saves could not be loaded: it reports its own errors.
      services.toasts.addDanger(error.message);
    }
  };

  return { getTargetSloId, isSaved, save, subscribe };
};

export type SloDefinitionSaver = ReturnType<typeof createSloDefinitionSaver>;
