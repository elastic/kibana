/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RootSchema } from '@kbn/core/public';
import type {
  ReportWorkflowFormLinkCopiedParams,
  ReportWorkflowFormPreviewViewedParams,
  ReportWorkflowFormPublishedParams,
  ReportWorkflowFormSharingViewedParams,
  ReportWorkflowFormUnpublishedParams,
} from './types';
import { WorkflowFormEventTypes } from './types';

export const workflowFormEventNames = {
  [WorkflowFormEventTypes.WorkflowFormPublished]: 'Workflow form published',
  [WorkflowFormEventTypes.WorkflowFormSharingViewed]: 'Workflow form sharing viewed',
  [WorkflowFormEventTypes.WorkflowFormLinkCopied]: 'Workflow form link copied',
  [WorkflowFormEventTypes.WorkflowFormUnpublished]: 'Workflow form unpublished',
  [WorkflowFormEventTypes.WorkflowFormLinkRotated]: 'Workflow form link rotated',
  [WorkflowFormEventTypes.WorkflowFormPreviewViewed]: 'Workflow form preview viewed',
};

const baseSchema: RootSchema<ReportWorkflowFormLinkCopiedParams> = {
  eventName: {
    type: 'keyword',
    _meta: { description: 'The event name/description', optional: false },
  },
  workflowId: {
    type: 'keyword',
    _meta: { description: 'The ID of the workflow the form belongs to', optional: false },
  },
  location: {
    type: 'keyword',
    _meta: {
      description:
        'Where the author did the action: share_modal, trigger_panel or wait_for_input_step',
      optional: false,
    },
  },
};

const blockerReasonsSchema: RootSchema<Pick<ReportWorkflowFormPublishedParams, 'blockerReasons'>> =
  {
    blockerReasons: {
      type: 'array',
      items: {
        type: 'keyword',
        _meta: { description: 'A reason the form does not serve', optional: false },
      },
      _meta: {
        description:
          'Why the form does not serve, as the server returns them (e.g. ["workflow_disabled"]). Empty when the form is online.',
        optional: false,
      },
    },
  };

const workflowFormPublishedSchema: RootSchema<ReportWorkflowFormPublishedParams> = {
  ...baseSchema,
  ...blockerReasonsSchema,
  outcome: {
    type: 'keyword',
    _meta: {
      description:
        'online: the form serves after the publish. blocked: it is published but does not serve.',
      optional: false,
    },
  },
};

const workflowFormSharingViewedSchema: RootSchema<ReportWorkflowFormSharingViewedParams> = {
  ...baseSchema,
  ...blockerReasonsSchema,
  status: {
    type: 'keyword',
    _meta: {
      description:
        'The form status when the author opened the sharing controls: online, offline or not_published',
      optional: false,
    },
  },
};

const workflowFormUnpublishedSchema: RootSchema<ReportWorkflowFormUnpublishedParams> = {
  ...baseSchema,
  reason: {
    type: 'keyword',
    _meta: {
      description:
        'How the author took the form offline. disabled: the form stops accepting submissions. access_removed: the form is unpublished.',
      optional: false,
    },
  },
};

const workflowFormPreviewViewedSchema: RootSchema<ReportWorkflowFormPreviewViewedParams> = {
  ...baseSchema,
  workflowId: {
    type: 'keyword',
    _meta: {
      description: 'The ID of the workflow. Undefined for a workflow that is not saved yet.',
      optional: true,
    },
  },
};

export const workflowFormEventSchemas = {
  [WorkflowFormEventTypes.WorkflowFormPublished]: workflowFormPublishedSchema,
  [WorkflowFormEventTypes.WorkflowFormSharingViewed]: workflowFormSharingViewedSchema,
  [WorkflowFormEventTypes.WorkflowFormLinkCopied]: baseSchema,
  [WorkflowFormEventTypes.WorkflowFormUnpublished]: workflowFormUnpublishedSchema,
  [WorkflowFormEventTypes.WorkflowFormLinkRotated]: baseSchema,
  [WorkflowFormEventTypes.WorkflowFormPreviewViewed]: workflowFormPreviewViewedSchema,
};
