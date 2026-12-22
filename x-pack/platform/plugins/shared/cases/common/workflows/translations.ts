/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { MAX_OBSERVABLES_PER_CASE, MAX_STORED_OBSERVABLES_PER_CASE } from '../constants';

export const CREATE_CASE_STEP_LABEL = i18n.translate('xpack.cases.workflowSteps.createCase.label', {
  defaultMessage: 'Cases - Create case',
});

export const CREATE_CASE_STEP_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowSteps.createCase.description',
  {
    defaultMessage: 'Creates a new case with the specified attributes',
  }
);

export const CREATE_CASE_STEP_DOCUMENTATION_DETAILS = i18n.translate(
  'xpack.cases.workflowSteps.createCase.documentation.details',
  {
    defaultMessage:
      'This step creates a new case in the cases system. You can specify title, description, tags, assignees, severity, category, connector configuration, and sync settings. Custom fields are deprecated; set field values via `extended_fields` instead. The step returns the complete created case object.',
  }
);

export const CREATE_CASE_FROM_TEMPLATE_STEP_LABEL = i18n.translate(
  'xpack.cases.workflowSteps.createCaseFromTemplate.label',
  {
    defaultMessage: 'Cases - Create case from template',
  }
);

export const CREATE_CASE_FROM_TEMPLATE_STEP_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowSteps.createCaseFromTemplate.description',
  {
    defaultMessage:
      'Creates a new security case using a configured case template and optional overwrites',
  }
);

export const CREATE_CASE_FROM_TEMPLATE_STEP_DOCUMENTATION_DETAILS = i18n.translate(
  'xpack.cases.workflowSteps.createCaseFromTemplate.documentation.details',
  {
    defaultMessage:
      'This step resolves a case template — from the case templates feature when enabled, otherwise from the per-space case configuration — and creates a new case. You can optionally specify overwrite fields to customize the created case. When the case templates feature is enabled, the calling user additionally needs the "getTemplate" privilege, unlike creating a case from a template through the Cases API directly. The resolved template must have a default title and description, or you must provide "overwrites.title" / "overwrites.description".',
  }
);

export const UPDATE_CASE_STEP_LABEL = i18n.translate('xpack.cases.workflowSteps.updateCase.label', {
  defaultMessage: 'Cases - Update case',
});

export const UPDATE_CASE_STEP_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowSteps.updateCase.description',
  {
    defaultMessage: 'Updates a case with the specified fields',
  }
);

export const UPDATE_CASE_STEP_DOCUMENTATION_DETAILS = i18n.translate(
  'xpack.cases.workflowSteps.updateCase.documentation.details',
  {
    defaultMessage:
      'This step updates a case using the specified fields. If a version is specified, it is used directly. Otherwise, the step fetches the case to resolve the latest version before updating.',
  }
);

export const UPDATE_CASES_STEP_LABEL = i18n.translate(
  'xpack.cases.workflowSteps.updateCases.label',
  {
    defaultMessage: 'Cases - Update cases',
  }
);

export const UPDATE_CASES_STEP_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowSteps.updateCases.description',
  {
    defaultMessage: 'Updates multiple cases in one step',
  }
);

export const UPDATE_CASES_STEP_DOCUMENTATION_DETAILS = i18n.translate(
  'xpack.cases.workflowSteps.updateCases.documentation.details',
  {
    defaultMessage:
      'This step updates multiple cases at once. Each case can specify a version directly or let the step fetch the latest version before applying updates.',
  }
);

export const SET_CUSTOM_FIELD_STEP_LABEL = i18n.translate(
  'xpack.cases.workflowSteps.setCustomField.label',
  {
    defaultMessage: 'Cases - Set custom field',
  }
);

export const SET_CUSTOM_FIELD_STEP_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowSteps.setCustomField.description',
  {
    defaultMessage: 'Sets a single custom field value on an existing case',
  }
);

export const SET_CUSTOM_FIELD_STEP_DOCUMENTATION_DETAILS = i18n.translate(
  'xpack.cases.workflowSteps.setCustomField.documentation.details',
  {
    defaultMessage:
      'This step updates one custom field on a case by field name. Use `field_name` to select the field key and `value` to set the new value. Custom fields are deprecated; use the `cases.setExtendedFields` step instead, providing a `fields` map of storage key to value, and discover valid keys with the get case fields API.',
  }
);

export const SET_EXTENDED_FIELDS_STEP_LABEL = i18n.translate(
  'xpack.cases.workflowSteps.setExtendedFields.label',
  {
    defaultMessage: 'Cases - Set extended fields',
  }
);

export const SET_EXTENDED_FIELDS_STEP_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowSteps.setExtendedFields.description',
  {
    defaultMessage: 'Sets one or more extended field values on an existing case',
  }
);

export const SET_EXTENDED_FIELDS_STEP_DOCUMENTATION_DETAILS = i18n.translate(
  'xpack.cases.workflowSteps.setExtendedFields.documentation.details',
  {
    defaultMessage:
      'This step writes one or more extended fields on a case in a single request. Provide `fields` as a map of storage key to value (for example `priority_as_keyword: "high"`). Storage keys follow the {storageKeyConvention} convention; discover the keys a case accepts with `GET /api/cases/{caseIdPath}/fields`. Values are strings in canonical storage format — for multi-value controls such as `checkbox_group` or `user_picker`, pass a JSON-encoded array string. Provided fields are merged into the case\'s existing extended fields; unlisted fields are left unchanged. Server-side validation rejects unknown keys and values that do not match the field definition.',
    values: {
      storageKeyConvention: '<name>_as_<type>',
      caseIdPath: '{case_id}',
    },
  }
);

export const ADD_COMMENT_STEP_LABEL = i18n.translate('xpack.cases.workflowSteps.addComment.label', {
  defaultMessage: 'Cases - Add comment',
});

export const ADD_COMMENT_STEP_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowSteps.addComment.description',
  {
    defaultMessage: 'Adds a comment to a case',
  }
);

export const ADD_COMMENT_STEP_DOCUMENTATION_DETAILS = i18n.translate(
  'xpack.cases.workflowSteps.addComment.documentation.details',
  {
    defaultMessage: 'This step appends a new comment to the selected case.',
  }
);

export const GET_CASE_STEP_LABEL = i18n.translate('xpack.cases.workflowSteps.getCase.label', {
  defaultMessage: 'Cases - Get case by ID',
});

export const GET_CASE_STEP_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowSteps.getCase.description',
  {
    defaultMessage: 'Retrieves a case using its unique identifier',
  }
);

export const GET_CASE_STEP_DOCUMENTATION_DETAILS = i18n.translate(
  'xpack.cases.workflowSteps.getCase.documentation.details',
  {
    defaultMessage:
      'This step retrieves a case object from the cases system using its ID. The case lists at most {maxListed, number} of its observables; use the `cases.getAllObservables` step to read all of them. The `include_comments` parameter is deprecated; use the `cases.getAllAttachments` step to retrieve case attachments.',
    values: { maxListed: MAX_OBSERVABLES_PER_CASE },
  }
);

export const FIND_CASES_STEP_LABEL = i18n.translate('xpack.cases.workflowSteps.findCases.label', {
  defaultMessage: 'Cases - Find cases',
});

export const FIND_CASES_STEP_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowSteps.findCases.description',
  {
    defaultMessage: 'Searches and filters cases',
  }
);

export const FIND_CASES_STEP_DOCUMENTATION_DETAILS = i18n.translate(
  'xpack.cases.workflowSteps.findCases.documentation.details',
  {
    defaultMessage:
      'This step searches cases and returns matching results, including pagination metadata and case status counters.',
  }
);

export const SET_SEVERITY_STEP_LABEL = i18n.translate(
  'xpack.cases.workflowSteps.setSeverity.label',
  {
    defaultMessage: 'Cases - Set case severity',
  }
);

export const SET_SEVERITY_STEP_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowSteps.setSeverity.description',
  {
    defaultMessage: 'Sets severity for an existing case',
  }
);

export const SET_SEVERITY_STEP_DOCUMENTATION_DETAILS = i18n.translate(
  'xpack.cases.workflowSteps.setSeverity.documentation.details',
  {
    defaultMessage:
      'This step sets only the severity field of an existing case. If version is not specified, the latest case version is resolved automatically.',
  }
);

export const SET_STATUS_STEP_LABEL = i18n.translate('xpack.cases.workflowSteps.setStatus.label', {
  defaultMessage: 'Cases - Set case status',
});

export const SET_STATUS_STEP_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowSteps.setStatus.description',
  {
    defaultMessage: 'Sets status for an existing case',
  }
);

export const SET_STATUS_STEP_DOCUMENTATION_DETAILS = i18n.translate(
  'xpack.cases.workflowSteps.setStatus.documentation.details',
  {
    defaultMessage:
      'This step sets only the status field of an existing case. If version is not specified, the latest case version is resolved automatically.',
  }
);

export const CLOSE_CASE_STEP_LABEL = i18n.translate('xpack.cases.workflowSteps.closeCase.label', {
  defaultMessage: 'Cases - Close case',
});

export const CLOSE_CASE_STEP_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowSteps.closeCase.description',
  {
    defaultMessage: 'Closes an existing case',
  }
);

export const CLOSE_CASE_STEP_DOCUMENTATION_DETAILS = i18n.translate(
  'xpack.cases.workflowSteps.closeCase.documentation.details',
  {
    defaultMessage:
      'This step closes an existing case by setting its status to `closed`. If version is not specified, the latest case version is resolved automatically.',
  }
);

export const DELETE_CASES_STEP_LABEL = i18n.translate(
  'xpack.cases.workflowSteps.deleteCases.label',
  {
    defaultMessage: 'Cases - Delete cases',
  }
);

export const DELETE_CASES_STEP_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowSteps.deleteCases.description',
  {
    defaultMessage: 'Deletes one or more cases',
  }
);

export const DELETE_CASES_STEP_DOCUMENTATION_DETAILS = i18n.translate(
  'xpack.cases.workflowSteps.deleteCases.documentation.details',
  {
    defaultMessage:
      'This step deletes the specified cases, including their comments and user action history.',
  }
);

export const ASSIGN_CASE_STEP_LABEL = i18n.translate('xpack.cases.workflowSteps.assignCase.label', {
  defaultMessage: 'Cases - Assign case',
});

export const ASSIGN_CASE_STEP_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowSteps.assignCase.description',
  {
    defaultMessage: 'Assigns users to an existing case',
  }
);

export const ASSIGN_CASE_STEP_DOCUMENTATION_DETAILS = i18n.translate(
  'xpack.cases.workflowSteps.assignCase.documentation.details',
  {
    defaultMessage: 'This step assigns the specified users to an existing case.',
  }
);

export const UNASSIGN_CASE_STEP_LABEL = i18n.translate(
  'xpack.cases.workflowSteps.unassignCase.label',
  {
    defaultMessage: 'Cases - Unassign case',
  }
);

export const UNASSIGN_CASE_STEP_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowSteps.unassignCase.description',
  {
    defaultMessage: 'Removes assignees from an existing case',
  }
);

export const UNASSIGN_CASE_STEP_DOCUMENTATION_DETAILS = i18n.translate(
  'xpack.cases.workflowSteps.unassignCase.documentation.details',
  {
    defaultMessage:
      'This step removes the specified assignees from an existing case. Specify an empty array to clear all assignees.',
  }
);

export const ADD_ALERTS_STEP_LABEL = i18n.translate('xpack.cases.workflowSteps.addAlerts.label', {
  defaultMessage: 'Cases - Add alerts to case',
});

export const ADD_ALERTS_STEP_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowSteps.addAlerts.description',
  {
    defaultMessage: 'Adds one or more alerts as case attachments',
  }
);

export const ADD_ALERTS_STEP_DOCUMENTATION_DETAILS = i18n.translate(
  'xpack.cases.workflowSteps.addAlerts.documentation.details',
  {
    defaultMessage:
      'This step adds alert attachments to an existing case. Each alert requires an `alertId` and source `index`; rule metadata is optional.',
  }
);

export const ADD_EVENTS_STEP_LABEL = i18n.translate('xpack.cases.workflowSteps.addEvents.label', {
  defaultMessage: 'Cases - Add events to case',
});

export const ADD_EVENTS_STEP_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowSteps.addEvents.description',
  {
    defaultMessage: 'Adds one or more events as case attachments',
  }
);

export const ADD_EVENTS_STEP_DOCUMENTATION_DETAILS = i18n.translate(
  'xpack.cases.workflowSteps.addEvents.documentation.details',
  {
    defaultMessage:
      'This step adds event attachments to an existing case. Each event requires an `eventId` and source `index`.',
  }
);

export const ADD_ATTACHMENTS_STEP_LABEL = i18n.translate(
  'xpack.cases.workflowSteps.addAttachments.label',
  {
    defaultMessage: 'Cases - Add attachments to case',
  }
);

export const ADD_ATTACHMENTS_STEP_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowSteps.addAttachments.description',
  {
    defaultMessage: 'Adds one or more attachments of any registered type to a case in one request',
  }
);

export const ADD_ATTACHMENTS_STEP_DOCUMENTATION_DETAILS = i18n.translate(
  'xpack.cases.workflowSteps.addAttachments.documentation.details',
  {
    defaultMessage:
      'This step adds one or more attachments to an existing case in a single bulk request. Each `attachments` entry is a per-type payload whose shape is chosen by its `type` discriminator (`comment`, `stack.alert`, `security.event`, etc.); the YAML editor narrows the available fields once a type is picked.',
  }
);

export const FIND_SIMILAR_CASES_STEP_LABEL = i18n.translate(
  'xpack.cases.workflowSteps.findSimilarCases.label',
  {
    defaultMessage: 'Cases - Find similar cases',
  }
);

export const FIND_SIMILAR_CASES_STEP_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowSteps.findSimilarCases.description',
  {
    defaultMessage: 'Finds cases similar to the specified case ID',
  }
);

export const FIND_SIMILAR_CASES_STEP_DOCUMENTATION_DETAILS = i18n.translate(
  'xpack.cases.workflowSteps.findSimilarCases.documentation.details',
  {
    defaultMessage:
      'This step returns cases similar to the given case, based on shared observables, with pagination metadata. For each case, similarities.observables lists up to {maxListed, number} of the observables it shares with the given case, and similarities.total_observables counts all of them. To read every one, use a cases.getAllObservables step with the similar case as case_id and the given case as in_common_with_case_id.',
    values: { maxListed: MAX_OBSERVABLES_PER_CASE },
  }
);

export const SET_DESCRIPTION_STEP_LABEL = i18n.translate(
  'xpack.cases.workflowSteps.setDescription.label',
  {
    defaultMessage: 'Cases - Set case description',
  }
);

export const SET_DESCRIPTION_STEP_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowSteps.setDescription.description',
  {
    defaultMessage: 'Sets description for an existing case',
  }
);

export const SET_DESCRIPTION_STEP_DOCUMENTATION_DETAILS = i18n.translate(
  'xpack.cases.workflowSteps.setDescription.documentation.details',
  {
    defaultMessage:
      'This step sets only the description field of an existing case. If version is not specified, the latest case version is resolved automatically.',
  }
);

export const SET_TITLE_STEP_LABEL = i18n.translate('xpack.cases.workflowSteps.setTitle.label', {
  defaultMessage: 'Cases - Set case title',
});

export const SET_TITLE_STEP_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowSteps.setTitle.description',
  {
    defaultMessage: 'Sets title for an existing case',
  }
);

export const SET_TITLE_STEP_DOCUMENTATION_DETAILS = i18n.translate(
  'xpack.cases.workflowSteps.setTitle.documentation.details',
  {
    defaultMessage:
      'This step sets only the title field of an existing case. If version is not specified, the latest case version is resolved automatically.',
  }
);

export const ADD_OBSERVABLES_STEP_LABEL = i18n.translate(
  'xpack.cases.workflowSteps.addObservables.label',
  {
    defaultMessage: 'Cases - Add observables to case',
  }
);

export const ADD_OBSERVABLES_STEP_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowSteps.addObservables.description',
  {
    defaultMessage: 'Adds one or more observables to a case',
  }
);

export const ADD_OBSERVABLES_STEP_DOCUMENTATION_DETAILS = i18n.translate(
  'xpack.cases.workflowSteps.addObservables.documentation.details',
  {
    defaultMessage:
      'This step adds observables to an existing case using `typeKey`, `value`, and optional description fields. If this step is used by a workflow triggered by `cases.observablesAdded`, set `on.workflowEvents: ignore` on the trigger to prevent self-triggered loops.',
  }
);

export const ADD_TAG_STEP_LABEL = i18n.translate('xpack.cases.workflowSteps.addTag.label', {
  defaultMessage: 'Cases - Add tag to case',
});

export const ADD_TAG_STEP_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowSteps.addTag.description',
  {
    defaultMessage: 'Add tags to an existing case',
  }
);

export const ADD_TAG_STEP_DOCUMENTATION_DETAILS = i18n.translate(
  'xpack.cases.workflowSteps.addTag.documentation.details',
  {
    defaultMessage: 'This step adds tags to an existing case.',
  }
);

export const REMOVE_TAG_STEP_LABEL = i18n.translate('xpack.cases.workflowSteps.removeTags.label', {
  defaultMessage: 'Cases - Remove tags from case',
});

export const REMOVE_TAG_STEP_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowSteps.removeTags.description',
  {
    defaultMessage: 'Remove tags from an existing case',
  }
);

export const REMOVE_TAG_STEP_DOCUMENTATION_DETAILS = i18n.translate(
  'xpack.cases.workflowSteps.removeTags.documentation.details',
  {
    defaultMessage: 'This step removes tags from an existing case.',
  }
);

export const ADD_CATEGORY_STEP_LABEL = i18n.translate(
  'xpack.cases.workflowSteps.addCategory.label',
  {
    defaultMessage: 'Cases - Set category on a case',
  }
);

export const ADD_CATEGORY_STEP_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowSteps.addCategory.description',
  {
    defaultMessage: 'Sets the category for an existing case',
  }
);

export const ADD_CATEGORY_STEP_DOCUMENTATION_DETAILS = i18n.translate(
  'xpack.cases.workflowSteps.addCategory.documentation.details',
  {
    defaultMessage:
      'This step sets the category on an existing case. Provide an `owner` property to get auto-completed categories.',
  }
);

export const TEMPLATE_CAN_BE_USED_MESSAGE = (template: string) =>
  i18n.translate('xpack.cases.workflowSteps.shared.templateCanBeUsedMessage', {
    defaultMessage: 'Template "{template}" can be used to prefill case attributes.',
    values: { template },
  });

export const TEMPLATE_NOT_FOUND_MESSAGE = (template: string) =>
  i18n.translate('xpack.cases.workflowSteps.shared.templateNotFoundMessage', {
    defaultMessage: 'Template "{template}" was not found in case configuration.',
    values: { template },
  });

export const CASE_CAN_BE_USED_MESSAGE = (caseTitle: string) =>
  i18n.translate('xpack.cases.workflowSteps.shared.caseCanBeUsedMessage', {
    defaultMessage: 'Case "{caseTitle}" can be used as input.',
    values: { caseTitle },
  });

export const CASE_NOT_FOUND_MESSAGE = (caseId: string) =>
  i18n.translate('xpack.cases.workflowSteps.shared.caseNotFoundMessage', {
    defaultMessage: 'Case "{caseId}" was not found.',
    values: { caseId },
  });

export const CASE_TRIGGER_EVENT_SCHEMA_CASE_ID_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowTriggers.eventSchema.caseId',
  {
    defaultMessage: 'The ID of the case.',
  }
);

export const CASE_TRIGGER_EVENT_SCHEMA_OWNER_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowTriggers.case.eventSchema.owner',
  {
    defaultMessage: 'The owner of the case.',
  }
);

export const CASE_UPDATED_TRIGGER_EVENT_SCHEMA_UPDATED_FIELDS_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowTriggers.caseUpdated.eventSchema.updatedFields',
  {
    defaultMessage: 'A list of case fields updated by this operation.',
  }
);

export const CASE_STATUS_UPDATED_TRIGGER_EVENT_SCHEMA_STATUS_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowTriggers.caseStatusUpdated.eventSchema.status',
  {
    defaultMessage: 'The current status of the case.',
  }
);

export const CASE_STATUS_UPDATED_TRIGGER_EVENT_SCHEMA_PREVIOUS_STATUS_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowTriggers.caseStatusUpdated.eventSchema.previousStatus',
  {
    defaultMessage: 'The previous status of the case.',
  }
);

export const ATTACHMENTS_ADDED_TRIGGER_EVENT_SCHEMA_IDS_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowTriggers.attachmentsAdded.eventSchema.ids',
  {
    defaultMessage:
      'The IDs of the added attachments themselves (all of the same type), not of the alerts or events they reference.',
  }
);

export const ATTACHMENTS_ADDED_TRIGGER_EVENT_SCHEMA_ATTACHMENT_IDS_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowTriggers.attachmentsAdded.eventSchema.attachmentIds',
  {
    defaultMessage: 'Deprecated. Use ids instead, which has the same values.',
  }
);

export const ATTACHMENTS_ADDED_TRIGGER_EVENT_SCHEMA_ATTACHMENT_TYPE_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowTriggers.attachmentsAdded.eventSchema.attachmentType',
  {
    defaultMessage: 'The type of the attachments that were added (e.g. "comment", "alert").',
  }
);

export const ATTACHMENTS_DELETED_TRIGGER_EVENT_SCHEMA_IDS_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowTriggers.attachmentsDeleted.eventSchema.ids',
  {
    defaultMessage:
      'The IDs of the deleted attachments themselves (all of the same type), not of the alerts or events they reference. Use alertIds or eventIds for those.',
  }
);

export const ATTACHMENTS_DELETED_TRIGGER_EVENT_SCHEMA_ATTACHMENT_IDS_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowTriggers.attachmentsDeleted.eventSchema.attachmentIds',
  {
    defaultMessage: 'Deprecated. Use ids instead, which has the same values.',
  }
);

export const ATTACHMENTS_DELETED_TRIGGER_EVENT_SCHEMA_ATTACHMENT_TYPE_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowTriggers.attachmentsDeleted.eventSchema.attachmentType',
  {
    defaultMessage:
      'The type of the attachments that were deleted (e.g. "comment", "security.alert", "observability.alert", "stack.alert", "security.event"). Legacy attachments can report "alert" or "event"; to match any alert or event type, use event.alertIds: * or event.eventIds: *.',
  }
);

export const ATTACHMENTS_DELETED_TRIGGER_EVENT_SCHEMA_ALERT_IDS_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowTriggers.attachmentsDeleted.eventSchema.alertIds',
  {
    defaultMessage:
      'The IDs of the alerts referenced by the deleted attachments. Only present for alert attachments.',
  }
);

export const ATTACHMENTS_DELETED_TRIGGER_EVENT_SCHEMA_ALERT_INDICES_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowTriggers.attachmentsDeleted.eventSchema.alertIndices',
  {
    defaultMessage:
      'The indices of the alerts referenced by the deleted attachments, index-aligned with alertIds. Only present for alert attachments.',
  }
);

export const ATTACHMENTS_DELETED_TRIGGER_EVENT_SCHEMA_EVENT_IDS_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowTriggers.attachmentsDeleted.eventSchema.eventIds',
  {
    defaultMessage:
      'The IDs of the events referenced by the deleted attachments. Only present for event attachments.',
  }
);

export const ATTACHMENTS_DELETED_TRIGGER_EVENT_SCHEMA_EVENT_INDICES_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowTriggers.attachmentsDeleted.eventSchema.eventIndices',
  {
    defaultMessage:
      'The indices of the events referenced by the deleted attachments, index-aligned with eventIds. Only present for event attachments.',
  }
);

export const COMMENTS_ADDED_TRIGGER_EVENT_SCHEMA_COMMENT_IDS_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowTriggers.commentsAdded.eventSchema.commentIds',
  {
    defaultMessage: 'The IDs of the comments that were added.',
  }
);

export const EXTENDED_FIELDS_UPDATED_TRIGGER_EVENT_SCHEMA_CHANGED_FIELDS_DESCRIPTION =
  i18n.translate('xpack.cases.workflowTriggers.extendedFieldsUpdated.eventSchema.changedFields', {
    defaultMessage:
      'The extended-field keys whose values changed. Use this field in trigger conditions (e.g. event.changedFields: "priority_as_keyword"). Use a cases.getCase step to read current values.',
  });

export const OBSERVABLES_ADDED_TRIGGER_EVENT_SCHEMA_OBSERVABLE_IDS_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowTriggers.observablesAdded.eventSchema.observableIds',
  {
    defaultMessage:
      'IDs of the newly-persisted observables, in insertion order. An event carries at most 1,000 IDs; a request that adds more emits one event for each group of 1,000. Pass to a cases.getObservables step to read values.',
  }
);

export const OBSERVABLES_ADDED_TRIGGER_EVENT_SCHEMA_OBSERVABLE_TYPE_KEYS_DESCRIPTION =
  i18n.translate('xpack.cases.workflowTriggers.observablesAdded.eventSchema.observableTypeKeys', {
    defaultMessage:
      'Type keys for the newly-persisted observables, one entry per observable, index-aligned with event.observableIds (e.g. "observable-type-ipv4"). A key may repeat when several observables of the same type are added in one request. Use in trigger conditions: event.observableTypeKeys: "observable-type-ipv4".',
  });

export const CUSTOM_FIELD_CAN_BE_USED_MESSAGE = (fieldName: string) =>
  i18n.translate('xpack.cases.workflowSteps.shared.customFieldCanBeUsedMessage', {
    defaultMessage: 'Custom field "{fieldName}" can be updated by this step.',
    values: { fieldName },
  });

export const CUSTOM_FIELD_NOT_FOUND_MESSAGE = (fieldName: string) =>
  i18n.translate('xpack.cases.workflowSteps.shared.customFieldNotFoundMessage', {
    defaultMessage: 'Custom field "{fieldName}" was not found in case configuration.',
    values: { fieldName },
  });

export const GET_CASES_BY_ALERT_ID_STEP_LABEL = i18n.translate(
  'xpack.cases.workflowSteps.getCasesByAlertId.label',
  {
    defaultMessage: 'Cases - Get cases by alert ID',
  }
);

export const GET_CASES_BY_ALERT_ID_STEP_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowSteps.getCasesByAlertId.description',
  {
    defaultMessage: 'Retrieves all cases that contain a specific alert',
  }
);

export const GET_CASES_BY_ALERT_ID_STEP_DOCUMENTATION_DETAILS = i18n.translate(
  'xpack.cases.workflowSteps.getCasesByAlertId.documentation.details',
  {
    defaultMessage:
      'This step returns all cases that have the given alert attached. Use it to check for duplicates before creating a new case, or to fan-out work across multiple existing cases. An optional owner filter narrows results to a specific solution.',
  }
);

export const GET_ALL_ATTACHMENTS_STEP_LABEL = i18n.translate(
  'xpack.cases.workflowSteps.getAllAttachments.label',
  {
    defaultMessage: 'Cases - Get all case attachments',
  }
);

export const GET_ALL_ATTACHMENTS_STEP_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowSteps.getAllAttachments.description',
  {
    defaultMessage: 'Retrieves all attachments for a case in a single call',
  }
);

export const GET_ALL_ATTACHMENTS_STEP_DOCUMENTATION_DETAILS = i18n.translate(
  'xpack.cases.workflowSteps.getAllAttachments.documentation.details',
  {
    defaultMessage:
      'This step fetches every attachment associated with a case without pagination. Use this when you need the complete set of attachments for decisioning — for example, checking evidence before closing or escalating.',
  }
);

export const UPDATE_OBSERVABLE_STEP_LABEL = i18n.translate(
  'xpack.cases.workflowSteps.updateObservable.label',
  {
    defaultMessage: 'Cases - Update observable',
  }
);

export const UPDATE_OBSERVABLE_STEP_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowSteps.updateObservable.description',
  {
    defaultMessage: 'Updates the value and description of an existing observable on a case',
  }
);

export const UPDATE_OBSERVABLE_STEP_DOCUMENTATION_DETAILS = i18n.translate(
  'xpack.cases.workflowSteps.updateObservable.documentation.details',
  {
    defaultMessage:
      'This step updates an observable that already exists on a case. Provide the case ID, the observable ID, the new value, and an optional description. The updated case is returned.',
  }
);

export const DELETE_OBSERVABLE_STEP_LABEL = i18n.translate(
  'xpack.cases.workflowSteps.deleteObservable.label',
  {
    defaultMessage: 'Cases - Delete observable',
  }
);

export const DELETE_OBSERVABLE_STEP_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowSteps.deleteObservable.description',
  {
    defaultMessage: 'Removes an observable from a case',
  }
);

export const DELETE_OBSERVABLE_STEP_DOCUMENTATION_DETAILS = i18n.translate(
  'xpack.cases.workflowSteps.deleteObservable.documentation.details',
  {
    defaultMessage:
      'This step deletes the specified observable from the case. The step echoes back the case_id and observable_id that were removed.',
  }
);

export const DELETE_ATTACHMENTS_STEP_LABEL = i18n.translate(
  'xpack.cases.workflowSteps.deleteAttachments.label',
  {
    defaultMessage: 'Cases - Delete attachments',
  }
);

export const DELETE_ATTACHMENTS_STEP_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowSteps.deleteAttachments.description',
  {
    defaultMessage: 'Deletes one or more attachments from a case',
  }
);

export const DELETE_ATTACHMENTS_STEP_DOCUMENTATION_DETAILS = i18n.translate(
  'xpack.cases.workflowSteps.deleteAttachments.documentation.details',
  {
    defaultMessage:
      "This step deletes the specified attachments from the case in a single request and records each deletion in the case activity. If any attachment isn't on the case, the step fails and deletes nothing. The step returns the case_id and the ids it deleted.",
  }
);

export const BULK_DELETE_OBSERVABLES_STEP_LABEL = i18n.translate(
  'xpack.cases.workflowSteps.bulkDeleteObservables.label',
  {
    defaultMessage: 'Cases - Bulk delete observables',
  }
);

export const BULK_DELETE_OBSERVABLES_STEP_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowSteps.bulkDeleteObservables.description',
  {
    defaultMessage: 'Removes multiple observables from a case in one step',
  }
);

export const BULK_DELETE_OBSERVABLES_STEP_DOCUMENTATION_DETAILS = i18n.translate(
  'xpack.cases.workflowSteps.bulkDeleteObservables.documentation.details',
  {
    defaultMessage:
      'This step deletes the specified observables from the case. If any of the observable IDs is not found on the case, the step fails and no observables are deleted. If only some of them can be deleted, the step fails, the deleted ones are recorded in the case activity, and the error lists any IDs to delete again. The step echoes back the case_id and the observable_ids that were requested.',
  }
);

export const GET_OBSERVABLES_STEP_LABEL = i18n.translate(
  'xpack.cases.workflowSteps.getObservables.label',
  {
    defaultMessage: 'Cases - Get observables',
  }
);

export const GET_OBSERVABLES_STEP_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowSteps.getObservables.description',
  {
    defaultMessage: 'Retrieves observables of a case by their IDs',
  }
);

export const GET_OBSERVABLES_STEP_DOCUMENTATION_DETAILS = i18n.translate(
  'xpack.cases.workflowSteps.getObservables.documentation.details',
  {
    defaultMessage:
      'This step returns up to 1,000 observables of a case by their IDs, with their type keys, values, descriptions, and dates. A cases.getCase step lists at most 50 observables of a case, so use this step to read any other observable, such as the ones a cases.observablesAdded event reports. Pass event.observableIds as is: an event carries at most 1,000 IDs. The observables are returned in the order of the IDs. IDs that the case does not hold are left out. The step fails if the case does not exist or the workflow cannot read it.',
  }
);

export const GET_ALL_OBSERVABLES_STEP_LABEL = i18n.translate(
  'xpack.cases.workflowSteps.getAllObservables.label',
  {
    defaultMessage: 'Cases - Get all observables',
  }
);

export const GET_ALL_OBSERVABLES_STEP_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowSteps.getAllObservables.description',
  {
    defaultMessage: 'Retrieves all observables of a case in a single call',
  }
);

export const GET_ALL_OBSERVABLES_STEP_DOCUMENTATION_DETAILS = i18n.translate(
  'xpack.cases.workflowSteps.getAllObservables.documentation.details',
  {
    defaultMessage:
      'This step returns every observable of a case without pagination, up to {maxStored, number}, with their type keys, values, descriptions, and dates. A cases.getCase step lists at most {maxListed, number} observables of a case. The observables are returned oldest first, then by type key, value, and ID. Set type_keys to return only the observables of those types. Set in_common_with_case_id to the ID of another case to return only the observables whose type key and value that case also holds, of the observable types configured for the case, as cases.findSimilarCases matches them. With a similar case as case_id and the case it is similar to as in_common_with_case_id, the step returns every shared observable that similarities.total_observables counts. The step fails if type_keys or in_common_with_case_id is set to a template that renders to nothing, instead of returning every observable. A step fails when its output is larger than its max-step-size, 10 MB by default. If a case holds many long observables, set type_keys or raise max-step-size on the step or the workflow. The step fails if the case, or the case set in in_common_with_case_id, does not exist or the workflow cannot read it.',
    values: {
      maxStored: MAX_STORED_OBSERVABLES_PER_CASE,
      maxListed: MAX_OBSERVABLES_PER_CASE,
    },
  }
);

export const CATEGORY_CAN_BE_USED_MESSAGE = (category: string) =>
  i18n.translate('xpack.cases.workflowSteps.shared.categoryCanBeUsedMessage', {
    defaultMessage: 'Category "{category}" can be set on the case.',
    values: { category },
  });

export const CATEGORY_NOT_FOUND_MESSAGE = (category: string) =>
  i18n.translate('xpack.cases.workflowSteps.shared.categoryNotFoundMessage', {
    defaultMessage: 'Category "{category}" was not found.',
    values: { category },
  });

export const GET_CASES_STEP_LABEL = i18n.translate('xpack.cases.workflowSteps.getCases.label', {
  defaultMessage: 'Cases - Get cases',
});

export const GET_CASES_STEP_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowSteps.getCases.description',
  {
    defaultMessage: 'Batch-retrieves multiple cases by their IDs in a single call',
  }
);

export const GET_CASES_STEP_DOCUMENTATION_DETAILS = i18n.translate(
  'xpack.cases.workflowSteps.getCases.documentation.details',
  {
    defaultMessage:
      'This step retrieves up to 1000 cases in a single request. Any IDs that could not be fetched are reported in the errors array. Use this to avoid N sequential get operations in fan-out workflows.',
  }
);

export const PUSH_CASE_STEP_LABEL = i18n.translate('xpack.cases.workflowSteps.pushCases.label', {
  defaultMessage: 'Cases - Push cases',
});

export const PUSH_CASE_STEP_DESCRIPTION = i18n.translate(
  'xpack.cases.workflowSteps.pushCases.description',
  {
    defaultMessage: 'Pushes a case or multiple cases to their configured external connector',
  }
);

export const PUSH_CASE_STEP_DOCUMENTATION_DETAILS = i18n.translate(
  'xpack.cases.workflowSteps.pushCases.documentation.details',
  {
    defaultMessage:
      'This step pushes a case or multiple cases to their external connector. If no connector is configured on a case, the step will fail. The step returns the updated case objects after the push.',
  }
);
