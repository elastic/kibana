/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { toSlugIdentifier } from '@kbn/std';
import { HUMAN_READABLE_ID_MAX_LENGTH } from '@kbn/human-readable-id';
import { generateWorkflowId } from '@kbn/workflows-management-plugin/common/lib/import';
import type { SiemMigrationVendor } from '../../../../../common/siem_migrations/model/common.gen';

/** toSlugIdentifier rejects inputs above 1000 characters (kbn-std slug_identifier.ts). */
const MAX_SLUG_INPUT = 1000;

export class StableWorkflowIdError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StableWorkflowIdError';
  }
}

export interface StableWorkflowIdParams {
  vendor: SiemMigrationVendor;
  spaceId: string;
  storyName: string;
  guid?: string;
  /** Set by ingest when another story of the space already has the same slug. */
  withGuid?: boolean;
}

const slug = (value: string): string => toSlugIdentifier(value.slice(0, MAX_SLUG_INPUT));

/**
 * `<vendor>-<space>-<story_slug>[-<guid>]`, the stable id of a migrated workflow.
 *
 * The story slug comes from `generateWorkflowId` (workflows_management common/lib/import).
 * It is called on an already-valid slug: for an input with no slug characters, `generateWorkflowId`
 * returns `workflow-<uuid>` (kbn-human-readable-id generate_human_readable_id.ts), which changes on
 * every call and breaks overwrite-on-retranslate. Building the slug first (same `toSlugIdentifier`,
 * guid fallback, cut to the id length limit) means that fallback is never reached, and
 * `generateWorkflowId` only adds its reserved-prefix rule. When the guid is appended, its slug is
 * reserved before the story slug is cut, so a long name cannot slice the suffix off. The space id
 * is slugified because Kibana space ids allow `_` and `workflowIdSchema`
 * (`^[a-z0-9]([a-z0-9-]*[a-z0-9])?$`) does not.
 */
export const getStableWorkflowId = ({
  vendor,
  spaceId,
  storyName,
  guid,
  withGuid = false,
}: StableWorkflowIdParams): string => {
  const guidSlug = guid ? slug(guid) : '';
  const storySlug = slug(storyName) || guidSlug;
  if (!storySlug) {
    throw new StableWorkflowIdError(
      `Cannot build a stable workflow id for story "${storyName}" without a guid`
    );
  }
  const prefix = `${slug(vendor)}-${slug(spaceId)}`;
  const guidSuffix = withGuid && guidSlug ? `-${guidSlug}` : '';
  if (!guidSuffix) {
    return generateWorkflowId(
      `${prefix}-${storySlug}`.slice(0, HUMAN_READABLE_ID_MAX_LENGTH).replace(/-+$/, '')
    );
  }
  const room = HUMAN_READABLE_ID_MAX_LENGTH - prefix.length - guidSuffix.length - 1;
  const trimmedStory = storySlug.slice(0, Math.max(room, 0)).replace(/-+$/, '');
  if (room < 1 || !trimmedStory) {
    throw new StableWorkflowIdError(
      `Cannot build a stable workflow id for story "${storyName}" because the guid suffix does not fit`
    );
  }
  return generateWorkflowId(`${prefix}-${trimmedStory}${guidSuffix}`.replace(/-+$/, ''));
};
