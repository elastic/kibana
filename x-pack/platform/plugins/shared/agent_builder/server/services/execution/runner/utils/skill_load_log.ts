/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SkillLoad, SkillLoadLog } from '@kbn/agent-builder-server/runner';

export const createSkillLoadLog = (): SkillLoadLog => {
  let loads: SkillLoad[] = [];
  return {
    record: (load) => {
      loads.push(load);
    },
    forToolCall: (toolCallId) => ({
      record: (skillId) => {
        loads.push({ skill_id: skillId, tool_call_id: toolCallId });
      },
    }),
    drain: (filter = () => true) => {
      const drained = loads.filter(filter);
      loads = loads.filter((load) => !filter(load));
      return drained;
    },
  };
};
