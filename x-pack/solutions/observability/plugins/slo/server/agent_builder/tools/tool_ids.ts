/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { observabilitySloTools } from '@kbn/agent-builder-common/tools';

export const SLO_DEFINITION_LIST_TOOL_ID = observabilitySloTools.listDefinitions;
export const SLO_DEFINITION_GET_TOOL_ID = observabilitySloTools.getDefinition;
export const SLO_CREATE_TOOL_ID = observabilitySloTools.create;
export const SLO_UPDATE_TOOL_ID = observabilitySloTools.update;
export const SLO_DELETE_TOOL_ID = observabilitySloTools.delete;

export const SLO_TOOL_IDS = [
  SLO_DEFINITION_LIST_TOOL_ID,
  SLO_DEFINITION_GET_TOOL_ID,
  SLO_CREATE_TOOL_ID,
  SLO_UPDATE_TOOL_ID,
  SLO_DELETE_TOOL_ID,
];
