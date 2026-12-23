/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RootSchema } from '@kbn/core/public';
import type {
  ReportGraphConnectorCreatedParams,
  ReportGraphConnectorCreateStartedParams,
  ReportGraphDataReferenceInsertedParams,
  ReportGraphEditInvalidParams,
  ReportGraphEditorOpenedParams,
  ReportGraphFieldEditorExpandedParams,
  ReportGraphFieldSourceChangedParams,
  ReportGraphSettingsFlyoutOpenedParams,
  ReportGraphStepConfiguredParams,
  ReportGraphStepDeletedParams,
  ReportGraphStepDeleteUndoneParams,
  ReportGraphStepEditedParams,
  ReportGraphStepInsertedParams,
  ReportGraphStepPanelTabChangedParams,
} from './types';
import { WorkflowVisualEditorEventTypes } from './types';
import type { WorkflowsTelemetryEvent } from '../types';

export const workflowVisualEditorEventNames = {
  [WorkflowVisualEditorEventTypes.GraphEditorOpened]: 'Workflow graph editor opened',
  [WorkflowVisualEditorEventTypes.GraphStepInserted]: 'Workflow graph step inserted',
  [WorkflowVisualEditorEventTypes.GraphStepConfigured]: 'Workflow graph step configured',
  [WorkflowVisualEditorEventTypes.GraphStepPanelTabChanged]:
    'Workflow graph step panel tab changed',
  [WorkflowVisualEditorEventTypes.GraphStepEdited]: 'Workflow graph step edited',
  [WorkflowVisualEditorEventTypes.GraphStepDeleted]: 'Workflow graph step deleted',
  [WorkflowVisualEditorEventTypes.GraphStepDeleteUndone]: 'Workflow graph step delete undone',
  [WorkflowVisualEditorEventTypes.GraphDataReferenceInserted]:
    'Workflow graph data reference inserted',
  [WorkflowVisualEditorEventTypes.GraphSettingsFlyoutOpened]:
    'Workflow graph settings flyout opened',
  [WorkflowVisualEditorEventTypes.GraphEditInvalid]: 'Workflow graph edit left workflow invalid',
  [WorkflowVisualEditorEventTypes.GraphFieldEditorExpanded]: 'Workflow graph field editor expanded',
  [WorkflowVisualEditorEventTypes.GraphFieldSourceChanged]: 'Workflow graph field source changed',
  [WorkflowVisualEditorEventTypes.GraphConnectorCreateStarted]:
    'Workflow graph connector create started',
  [WorkflowVisualEditorEventTypes.GraphConnectorCreated]: 'Workflow graph connector created',
};

const baseSchema: RootSchema<{ eventName: string; workflowId?: string }> = {
  eventName: {
    type: 'keyword',
    _meta: { description: 'The event name/description', optional: false },
  },
  workflowId: {
    type: 'keyword',
    _meta: {
      description: 'The workflow ID being edited. Absent while the workflow is not saved yet.',
      optional: true,
    },
  },
};

const stepKindSchema: RootSchema<{ stepKind: string }> = {
  stepKind: {
    type: 'keyword',
    _meta: {
      description:
        'Bucketed step or trigger kind: a built-in type id (if, foreach, http, ...), or elasticsearch, kibana, custom or connector. Never the full id of a connector or custom step.',
      optional: false,
    },
  },
};

const targetSchema: RootSchema<{ target: 'step' | 'trigger' }> = {
  target: {
    type: 'keyword',
    _meta: {
      description: 'Whether the panel or deletion is for a step or a trigger',
      optional: false,
    },
  },
};

const graphEditorOpenedSchema: RootSchema<ReportGraphEditorOpenedParams> = {
  ...baseSchema,
  isNewWorkflow: {
    type: 'boolean',
    _meta: { description: 'Whether the workflow is not saved yet (create route)', optional: false },
  },
};

const graphStepInsertedSchema: RootSchema<ReportGraphStepInsertedParams> = {
  ...baseSchema,
  ...stepKindSchema,
  insertionMode: {
    type: 'keyword',
    _meta: {
      description: 'Where the step went: trigger, prepend-step, after, branch or fallback',
      optional: false,
    },
  },
  entryPoint: {
    type: 'keyword',
    _meta: {
      description:
        'What the user did to start the insert: wire, terminal, keyboard, empty_state, trigger_button, group_body or failure_port',
      optional: false,
    },
  },
};

const graphStepConfiguredSchema: RootSchema<ReportGraphStepConfiguredParams> = {
  ...baseSchema,
  ...targetSchema,
  ...stepKindSchema,
  origin: {
    type: 'keyword',
    _meta: {
      description:
        'insert when the panel opened by itself after an insert, edit when the user opened it',
      optional: false,
    },
  },
  initialTab: {
    type: 'keyword',
    _meta: { description: 'The tab the panel first showed: form or yaml', optional: false },
  },
};

const graphStepPanelTabChangedSchema: RootSchema<ReportGraphStepPanelTabChangedParams> = {
  ...baseSchema,
  ...targetSchema,
  tab: {
    type: 'keyword',
    _meta: { description: 'The tab the user switched to: form or yaml', optional: false },
  },
  fromTab: {
    type: 'keyword',
    _meta: { description: 'The tab the user switched from: form or yaml', optional: false },
  },
  hadValidationErrors: {
    type: 'boolean',
    _meta: {
      description:
        'Whether the step, as written, had validation problems when the user switched tabs. Steps only.',
      optional: true,
    },
  },
};

const graphStepEditedSchema: RootSchema<ReportGraphStepEditedParams> = {
  ...baseSchema,
  ...targetSchema,
  ...stepKindSchema,
  editedIn: {
    type: 'keyword',
    _meta: {
      description:
        'Which panel tab the changes were made in during one panel session: form, yaml or both. Sent once when the panel closes.',
      optional: false,
    },
  },
  firstEditedIn: {
    type: 'keyword',
    _meta: { description: 'The tab of the first change in the panel session', optional: false },
  },
  lastEditedIn: {
    type: 'keyword',
    _meta: { description: 'The tab of the last change in the panel session', optional: false },
  },
  tabSwitches: {
    type: 'long',
    _meta: {
      description: 'How many times the user switched between the Form and YAML tabs in the session',
      optional: false,
    },
  },
  fieldsEdited: {
    type: 'long',
    _meta: {
      description:
        'How many fields differ between the panel opening and closing. A count only, never a field name. Absent when the YAML could not be read.',
      optional: true,
    },
  },
  optionalFieldsAdded: {
    type: 'long',
    _meta: {
      description: "How many optional fields were added with the form's Add optional field",
      optional: false,
    },
  },
};

const graphStepDeletedSchema: RootSchema<ReportGraphStepDeletedParams> = {
  ...baseSchema,
  ...targetSchema,
  via: {
    type: 'keyword',
    _meta: { description: 'How the deletion was started: menu or keyboard', optional: false },
  },
};

const graphStepDeleteUndoneSchema: RootSchema<ReportGraphStepDeleteUndoneParams> = {
  ...baseSchema,
  via: {
    type: 'keyword',
    _meta: { description: 'How the deletion was undone: toast or shortcut', optional: false },
  },
};

const graphDataReferenceInsertedSchema: RootSchema<ReportGraphDataReferenceInsertedParams> = {
  ...baseSchema,
  source: {
    type: 'keyword',
    _meta: {
      description:
        'Where the reference was chosen: picker, typeahead, tree or drag (drag and drop)',
      optional: false,
    },
  },
  surface: {
    type: 'keyword',
    _meta: {
      description: 'The field editor the reference went into: inline (the form) or expanded',
      optional: false,
    },
  },
  referenceKind: {
    type: 'keyword',
    _meta: {
      description:
        'The root of the reference from a fixed list (steps, inputs, consts, event, execution, workflow, foreach, variables), or other. Never the reference path.',
      optional: false,
    },
  },
};

const graphSettingsFlyoutOpenedSchema: RootSchema<ReportGraphSettingsFlyoutOpenedParams> = {
  ...baseSchema,
};

const graphEditInvalidSchema: RootSchema<ReportGraphEditInvalidParams> = {
  ...baseSchema,
  editKind: {
    type: 'keyword',
    _meta: {
      description:
        'The graph edit that left the YAML invalid: insert, delete or undo_delete. Approximate: validation runs a moment after the edit, so a validity change with another cause, such as connectors or schemas loading late, can be attributed to the last edit.',
      optional: false,
    },
  },
};

const graphFieldEditorExpandedSchema: RootSchema<ReportGraphFieldEditorExpandedParams> = {
  ...baseSchema,
  fieldKind: {
    type: 'keyword',
    _meta: {
      description:
        'The control kind of the field from a fixed list (text, number, boolean, select, connector-id, code, key-value, list, variants, switch-cases, parallel-branches). Never the field name.',
      optional: false,
    },
  },
};

const graphFieldSourceChangedSchema: RootSchema<ReportGraphFieldSourceChangedParams> = {
  ...baseSchema,
  to: {
    type: 'keyword',
    _meta: {
      description: 'The way of writing the field switched to: fixed or data',
      optional: false,
    },
  },
  fieldKind: {
    type: 'keyword',
    _meta: {
      description: 'The control kind of the field from a fixed list. Never the field name.',
      optional: false,
    },
  },
};

const graphConnectorCreateStartedSchema: RootSchema<ReportGraphConnectorCreateStartedParams> = {
  ...baseSchema,
};

const graphConnectorCreatedSchema: RootSchema<ReportGraphConnectorCreatedParams> = {
  ...baseSchema,
};

export const workflowVisualEditorEventSchemas = {
  [WorkflowVisualEditorEventTypes.GraphEditorOpened]: graphEditorOpenedSchema,
  [WorkflowVisualEditorEventTypes.GraphStepInserted]: graphStepInsertedSchema,
  [WorkflowVisualEditorEventTypes.GraphStepConfigured]: graphStepConfiguredSchema,
  [WorkflowVisualEditorEventTypes.GraphStepPanelTabChanged]: graphStepPanelTabChangedSchema,
  [WorkflowVisualEditorEventTypes.GraphStepEdited]: graphStepEditedSchema,
  [WorkflowVisualEditorEventTypes.GraphStepDeleted]: graphStepDeletedSchema,
  [WorkflowVisualEditorEventTypes.GraphStepDeleteUndone]: graphStepDeleteUndoneSchema,
  [WorkflowVisualEditorEventTypes.GraphDataReferenceInserted]: graphDataReferenceInsertedSchema,
  [WorkflowVisualEditorEventTypes.GraphSettingsFlyoutOpened]: graphSettingsFlyoutOpenedSchema,
  [WorkflowVisualEditorEventTypes.GraphEditInvalid]: graphEditInvalidSchema,
  [WorkflowVisualEditorEventTypes.GraphFieldEditorExpanded]: graphFieldEditorExpandedSchema,
  [WorkflowVisualEditorEventTypes.GraphFieldSourceChanged]: graphFieldSourceChangedSchema,
  [WorkflowVisualEditorEventTypes.GraphConnectorCreateStarted]: graphConnectorCreateStartedSchema,
  [WorkflowVisualEditorEventTypes.GraphConnectorCreated]: graphConnectorCreatedSchema,
};

/** Registered on demand, once the plugin is set up, to keep the schemas out of its page-load bundle. */
export const workflowVisualEditorTelemetryEvents: WorkflowsTelemetryEvent[] = Object.entries(
  workflowVisualEditorEventSchemas
).map(([key, schema]) => ({ eventType: key as WorkflowVisualEditorEventTypes, schema }));
