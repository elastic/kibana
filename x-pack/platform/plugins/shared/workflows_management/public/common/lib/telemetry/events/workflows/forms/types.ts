/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { WorkflowFormOfflineReason } from '../../../../../../../common/forms';

/** Named by the action, not by the UI that holds it, so a new surface reports the same events. */
export enum WorkflowFormEventTypes {
  /** A publish request returned. */
  WorkflowFormPublished = 'workflows_form_published',
  /** The author opened the sharing controls of a form. */
  WorkflowFormSharingViewed = 'workflows_form_sharing_viewed',
  /** The author copied the form link. */
  WorkflowFormLinkCopied = 'workflows_form_link_copied',
  /** The author took a form offline. */
  WorkflowFormUnpublished = 'workflows_form_unpublished',
  /** The author rotated the form link. */
  WorkflowFormLinkRotated = 'workflows_form_link_rotated',
  /** The author opened the form preview. */
  WorkflowFormPreviewViewed = 'workflows_form_preview_viewed',
}

/** Where the author did the action. */
export type WorkflowFormLocation = 'share_modal' | 'trigger_panel' | 'wait_for_input_step';

export type WorkflowFormSharingStatus = 'online' | 'offline' | 'not_published';

interface BaseWorkflowFormParams {
  eventName: string;
  workflowId: string;
  location: WorkflowFormLocation;
}

export interface ReportWorkflowFormPublishedParams extends BaseWorkflowFormParams {
  /** `blocked`: the form is published but does not serve, for the reasons in `blockerReasons`. */
  outcome: 'online' | 'blocked';
  blockerReasons: WorkflowFormOfflineReason[];
}

export interface ReportWorkflowFormSharingViewedParams extends BaseWorkflowFormParams {
  status: WorkflowFormSharingStatus;
  blockerReasons: WorkflowFormOfflineReason[];
}

export type ReportWorkflowFormLinkCopiedParams = BaseWorkflowFormParams;

/** `disabled`: the form stops accepting submissions. `access_removed`: the form is unpublished. */
export type WorkflowFormUnpublishReason = 'disabled' | 'access_removed';

export interface ReportWorkflowFormUnpublishedParams extends BaseWorkflowFormParams {
  reason: WorkflowFormUnpublishReason;
}

export type ReportWorkflowFormLinkRotatedParams = BaseWorkflowFormParams;

export interface ReportWorkflowFormPreviewViewedParams extends Omit<
  BaseWorkflowFormParams,
  'workflowId'
> {
  /** Undefined for a workflow that is not saved yet. */
  workflowId?: string;
}
