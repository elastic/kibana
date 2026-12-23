/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { GraphTelemetry } from './graph_telemetry';

/** A reporter whose every method is a spy. A method added to `GraphTelemetry` fails to compile here. */
export const createMockGraphTelemetry = (): jest.Mocked<GraphTelemetry> => ({
  reportEditorOpened: jest.fn(),
  reportStepInserted: jest.fn(),
  reportStepConfigured: jest.fn(),
  reportPanelTabChanged: jest.fn(),
  reportStepEdited: jest.fn(),
  reportStepDeleted: jest.fn(),
  reportStepDeleteUndone: jest.fn(),
  reportDataReferenceInserted: jest.fn(),
  reportEditInvalid: jest.fn(),
  reportFieldEditorExpanded: jest.fn(),
  reportFieldSourceChanged: jest.fn(),
  reportConnectorCreateStarted: jest.fn(),
  reportConnectorCreated: jest.fn(),
});
