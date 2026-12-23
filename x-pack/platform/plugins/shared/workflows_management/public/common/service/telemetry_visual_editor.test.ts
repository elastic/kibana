/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { WorkflowsBaseTelemetry } from './telemetry';
import {
  workflowEventNames,
  workflowsTelemetryEvents,
  WorkflowVisualEditorEventTypes,
} from '../lib/telemetry/events/workflows';
import type { WorkflowsTelemetryEventsMap } from '../lib/telemetry/events/workflows/types';
import type { TelemetryServiceClient } from '../lib/telemetry/types';

type GraphEventParams = {
  readonly [T in WorkflowVisualEditorEventTypes]: Omit<WorkflowsTelemetryEventsMap[T], 'eventName'>;
};

/** One representative payload per event: a new event without one fails to compile. */
const PARAMS_BY_EVENT = {
  [WorkflowVisualEditorEventTypes.GraphEditorOpened]: { workflowId: 'wf-1', isNewWorkflow: false },
  [WorkflowVisualEditorEventTypes.GraphStepInserted]: {
    workflowId: 'wf-1',
    insertionMode: 'after',
    entryPoint: 'wire',
    stepKind: 'if',
  },
  [WorkflowVisualEditorEventTypes.GraphStepConfigured]: {
    workflowId: 'wf-1',
    target: 'trigger',
    stepKind: 'scheduled',
    origin: 'edit',
    initialTab: 'form',
  },
  [WorkflowVisualEditorEventTypes.GraphStepPanelTabChanged]: {
    workflowId: 'wf-1',
    target: 'step',
    tab: 'yaml',
    fromTab: 'form',
    hadValidationErrors: true,
  },
  [WorkflowVisualEditorEventTypes.GraphStepEdited]: {
    workflowId: 'wf-1',
    target: 'step',
    stepKind: 'connector',
    editedIn: 'both',
    firstEditedIn: 'form',
    lastEditedIn: 'yaml',
    tabSwitches: 1,
    fieldsEdited: 3,
    optionalFieldsAdded: 2,
  },
  [WorkflowVisualEditorEventTypes.GraphStepDeleted]: {
    workflowId: 'wf-1',
    target: 'step',
    via: 'keyboard',
  },
  [WorkflowVisualEditorEventTypes.GraphStepDeleteUndone]: { workflowId: 'wf-1', via: 'toast' },
  [WorkflowVisualEditorEventTypes.GraphDataReferenceInserted]: {
    workflowId: 'wf-1',
    source: 'drag',
    surface: 'expanded',
    referenceKind: 'inputs',
  },
  [WorkflowVisualEditorEventTypes.GraphSettingsFlyoutOpened]: { workflowId: 'wf-1' },
  [WorkflowVisualEditorEventTypes.GraphEditInvalid]: {
    workflowId: 'wf-1',
    editKind: 'undo_delete',
  },
  [WorkflowVisualEditorEventTypes.GraphFieldEditorExpanded]: {
    workflowId: 'wf-1',
    fieldKind: 'code',
  },
  [WorkflowVisualEditorEventTypes.GraphFieldSourceChanged]: {
    workflowId: 'wf-1',
    to: 'data',
    fieldKind: 'text',
  },
  [WorkflowVisualEditorEventTypes.GraphConnectorCreateStarted]: { workflowId: 'wf-1' },
  [WorkflowVisualEditorEventTypes.GraphConnectorCreated]: { workflowId: 'wf-1' },
} satisfies GraphEventParams;

describe('WorkflowsBaseTelemetry.reportGraphEvent', () => {
  let client: jest.Mocked<TelemetryServiceClient>;
  let telemetry: WorkflowsBaseTelemetry;

  beforeEach(() => {
    client = { reportEvent: jest.fn() };
    telemetry = new WorkflowsBaseTelemetry(client);
  });

  it.each(Object.values(WorkflowVisualEditorEventTypes))(
    'reports %s with its event name and its fields',
    (type) => {
      telemetry.reportGraphEvent(type, PARAMS_BY_EVENT[type]);

      expect(client.reportEvent).toHaveBeenCalledTimes(1);
      expect(client.reportEvent).toHaveBeenCalledWith(type, {
        eventName: workflowEventNames[type],
        ...PARAMS_BY_EVENT[type],
      });
    }
  );

  it('leaves out a field that is undefined, and keeps one that is 0 or false', () => {
    telemetry.reportGraphEvent(WorkflowVisualEditorEventTypes.GraphStepEdited, {
      target: 'trigger',
      stepKind: 'manual',
      editedIn: 'yaml',
      firstEditedIn: 'yaml',
      lastEditedIn: 'yaml',
      tabSwitches: 0,
      fieldsEdited: undefined,
      optionalFieldsAdded: 0,
    });

    const [, payload] = client.reportEvent.mock.calls[0];
    expect(payload).not.toHaveProperty('workflowId');
    expect(payload).not.toHaveProperty('fieldsEdited');
    expect(payload).toMatchObject({ tabSwitches: 0, optionalFieldsAdded: 0 });
  });

  it('sends only the fields in the schema, so what a caller holds besides them never reaches the event', () => {
    const withExtras = {
      ...PARAMS_BY_EVENT[WorkflowVisualEditorEventTypes.GraphStepInserted],
      stepName: 'send_to_secret_channel',
      yaml: 'name: secret',
    };
    telemetry.reportGraphEvent(WorkflowVisualEditorEventTypes.GraphStepInserted, withExtras);

    const [, payload] = client.reportEvent.mock.calls[0];
    expect(Object.keys(payload).sort()).toEqual(
      ['entryPoint', 'eventName', 'insertionMode', 'stepKind', 'workflowId'].sort()
    );
  });

  it('registers a schema and a name for every visual editor event', () => {
    const registered = new Set(workflowsTelemetryEvents.map(({ eventType }) => eventType));
    for (const type of Object.values(WorkflowVisualEditorEventTypes)) {
      expect(registered.has(type)).toBe(true);
      expect(workflowEventNames[type]).toEqual(expect.any(String));
    }
  });
});
