/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// These modules register jest.mock() calls when loaded, so load them with this file
import './flash_messages_logic.mock';
import './hooks.mock';

export {
  mockFlashMessagesValues,
  mockFlashMessagesActions,
  mockFlashMessageHelpers,
} from './flash_messages_logic.mock';
export { mockAllValues, mockAllActions, setMockValues, setMockActions } from './hooks.mock';

export { LogicMounter } from './logic_mounter.test_helper';
