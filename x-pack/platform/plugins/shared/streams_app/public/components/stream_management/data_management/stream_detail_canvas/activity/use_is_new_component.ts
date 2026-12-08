/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const NEW_COMPONENT_KIND = {
  source: 'source',
  destination: 'destination',
  slot: 'slot',
} as const;

export type NewComponentKind = (typeof NEW_COMPONENT_KIND)[keyof typeof NEW_COMPONENT_KIND];

/**
 * Whether a save in this session just added the component, so that it may still be coming up. It
 * is the single place the nodes ask. `key` is the id of a source or destination, or the node id
 * of a processing slot.
 *
 * Temporary: no component is new until the canvas machine records what each save added. That
 * waits for the unsaved changes work, which rewrites the save actions the record hooks into.
 */
export const useIsNewComponent = (_kind: NewComponentKind, _key: string): boolean => false;
