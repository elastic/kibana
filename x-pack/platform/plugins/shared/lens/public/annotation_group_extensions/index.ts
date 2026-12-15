/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EventAnnotationGroupConfig } from '@kbn/event-annotation-common';
import type { AnnotationGroupParams, LensAnnotationGroupExtension } from '@kbn/lens-common';

/**
 * Extensions registered at setup. Module scoped: the state loaders and the layer panel read it
 * without the services being passed down to them.
 */
const extensions = new Map<string, LensAnnotationGroupExtension>();

/** Registers the controls and the resolution of a library group's layers. */
export const registerAnnotationGroupExtension = (extension: LensAnnotationGroupExtension): void => {
  if (extensions.has(extension.id)) {
    throw new Error(`Lens annotation group extension "${extension.id}" is already registered`);
  }
  extensions.set(extension.id, extension);
};

/** The extension that owns a library group, if any. */
export const getAnnotationGroupExtension = (
  groupId: string
): LensAnnotationGroupExtension | undefined =>
  [...extensions.values()].find(({ isApplicable }) => isApplicable(groupId));

/**
 * Key of a group as resolved with a layer's choices, next to the plain groups in the loaded
 * `annotationGroups`: layers with the same choices share one resolution.
 */
export const getResolvedAnnotationGroupKey = (
  groupId: string,
  params: AnnotationGroupParams
): string =>
  `${groupId}?${JSON.stringify(
    Object.fromEntries(Object.entries(params).sort(([a], [b]) => a.localeCompare(b)))
  )}`;

/**
 * The group as a layer with these choices draws it: its annotations come from the owning
 * extension. Without an extension, or when it fails, the group is drawn as saved.
 */
export const resolveAnnotationGroup = async (
  groupId: string,
  group: EventAnnotationGroupConfig,
  params: AnnotationGroupParams
): Promise<EventAnnotationGroupConfig> => {
  const extension = getAnnotationGroupExtension(groupId);
  if (!extension) {
    return group;
  }
  try {
    return {
      ...group,
      annotations: await extension.resolveAnnotations({ groupId, group, params }),
    };
  } catch {
    return group;
  }
};
