/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createSkillLoadLog } from './skill_load_log';

describe('createSkillLoadLog', () => {
  it('drains the recorded loads in the order they were recorded, and forgets them', () => {
    const log = createSkillLoadLog();
    log.record({ skill_id: 'skill-a', tool_call_id: 'call-1' });
    log.record({ skill_id: 'skill-b', tool_call_id: 'call-2' });

    expect(log.drain()).toEqual([
      { skill_id: 'skill-a', tool_call_id: 'call-1' },
      { skill_id: 'skill-b', tool_call_id: 'call-2' },
    ]);
    expect(log.drain()).toEqual([]);
  });

  it('drains only the loads the filter accepts and keeps the others', () => {
    const log = createSkillLoadLog();
    log.record({ skill_id: 'skill-a', tool_call_id: 'call-1' });
    log.record({ skill_id: 'skill-b', tool_call_id: 'call-2' });

    expect(log.drain((load) => load.tool_call_id === 'call-2')).toEqual([
      { skill_id: 'skill-b', tool_call_id: 'call-2' },
    ]);
    expect(log.drain()).toEqual([{ skill_id: 'skill-a', tool_call_id: 'call-1' }]);
  });

  describe('forToolCall', () => {
    it('records a skill under the tool call the recorder is bound to', () => {
      const log = createSkillLoadLog();

      log.forToolCall('call-1').record('skill-a');
      log.forToolCall('call-2').record('skill-b');

      expect(log.drain()).toEqual([
        { skill_id: 'skill-a', tool_call_id: 'call-1' },
        { skill_id: 'skill-b', tool_call_id: 'call-2' },
      ]);
    });

    it('exposes only `record`: a recorder cannot drain the log', () => {
      const recorder = createSkillLoadLog().forToolCall('call-1');

      expect(Object.keys(recorder)).toEqual(['record']);
    });
  });
});
