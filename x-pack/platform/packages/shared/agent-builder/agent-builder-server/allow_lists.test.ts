/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  isAllowedBuiltinAttachment,
  isAllowedBuiltinTool,
  isAllowedBuiltinSkill,
  isAllowedCycleHook,
  isAllowedSkillRegistration,
} from './allow_lists';
import { CONNECTORS_SKILLS_BASE_PATH, ELASTIC_SKILLS_BASE_PATH } from './skills/type_definition';

describe('isAllowedBuiltinTool', () => {
  it('allows namespaced Nightshift sandbox tool ids', () => {
    expect(isAllowedBuiltinTool('nightshift_sandbox_bash')).toBe(true);
    expect(isAllowedBuiltinTool('nightshift_sandbox_view_file')).toBe(true);
  });

  it('allows the agentic investigations tools', () => {
    expect(isAllowedBuiltinTool('agentic_investigations.set_impact')).toBe(true);
    expect(isAllowedBuiltinTool('agentic_investigations.set_hypotheses')).toBe(true);
  });

  it('allows the Nightshift ownership tools', () => {
    expect(isAllowedBuiltinTool('platform.nightshift.ownership.report')).toBe(true);
    expect(isAllowedBuiltinTool('platform.nightshift.ownership.lookup')).toBe(true);
    expect(isAllowedBuiltinTool('platform.nightshift.wiki.write')).toBe(true);
  });

  it('allows the Nightshift automations tools (DEMO ONLY)', () => {
    expect(isAllowedBuiltinTool('platform.nightshift.automations.list')).toBe(true);
    expect(isAllowedBuiltinTool('platform.nightshift.automations.propose')).toBe(true);
  });

  it('allows the proposals tools', () => {
    expect(isAllowedBuiltinTool('proposals.create')).toBe(true);
  });

  it('rejects unlisted tool ids', () => {
    expect(isAllowedBuiltinTool('agentic_investigations.not_a_tool')).toBe(false);
  });
});

describe('isAllowedBuiltinSkill', () => {
  it('allows the Nightshift skills', () => {
    expect(isAllowedBuiltinSkill('nightshift-team-automations')).toBe(true);
    expect(isAllowedBuiltinSkill('nightshift-onboard-team')).toBe(true);
    expect(isAllowedBuiltinSkill('nightshift-team-detections')).toBe(true);
    expect(isAllowedBuiltinSkill('nightshift-update-wiki')).toBe(true);
  });
});

describe('isAllowedBuiltinAttachment', () => {
  it('returns true for listed attachment type ids', () => {
    expect(isAllowedBuiltinAttachment('text')).toBe(true);
    expect(isAllowedBuiltinAttachment('esql')).toBe(true);
    expect(isAllowedBuiltinAttachment('platform.dashboard.dashboard_state')).toBe(true);
    expect(isAllowedBuiltinAttachment('security.alert')).toBe(true);
    expect(isAllowedBuiltinAttachment('security.entity_graph')).toBe(true);
    expect(isAllowedBuiltinAttachment('security.hunt_coordinator_result')).toBe(true);
    expect(isAllowedBuiltinAttachment('observability.service-map')).toBe(true);
    expect(isAllowedBuiltinAttachment('discover.session')).toBe(true);
    expect(isAllowedBuiltinAttachment('ml.anomaly_swimlane')).toBe(true);
    expect(isAllowedBuiltinAttachment('ml.anomaly_charts')).toBe(true);
    expect(isAllowedBuiltinAttachment('ml.single_metric_viewer')).toBe(true);
    expect(isAllowedBuiltinAttachment('platform.proposal')).toBe(true);
    expect(isAllowedBuiltinAttachment('investigation_impact')).toBe(true);
    expect(isAllowedBuiltinAttachment('investigation_subject')).toBe(true);
    expect(isAllowedBuiltinAttachment('investigation_hypotheses')).toBe(true);
  });

  it('returns false for unlisted attachment type ids', () => {
    expect(isAllowedBuiltinAttachment('not-an-attachment')).toBe(false);
    expect(isAllowedBuiltinAttachment('')).toBe(false);
    expect(isAllowedBuiltinAttachment('security.unknown')).toBe(false);
  });
});

describe('isAllowedSkillRegistration', () => {
  it('allows a skill on the built-in allow list', () => {
    expect(
      isAllowedSkillRegistration({ id: 'skill-management', basePath: 'skills/platform' })
    ).toBe(true);
  });

  it('allows an unlisted skill from the elastic-skills base path', () => {
    expect(
      isAllowedSkillRegistration({ id: 'elasticsearch-esql', basePath: ELASTIC_SKILLS_BASE_PATH })
    ).toBe(true);
  });

  it('allows an unlisted skill from the connectors base path', () => {
    expect(
      isAllowedSkillRegistration({
        id: 'platform.connectors.github',
        basePath: CONNECTORS_SKILLS_BASE_PATH,
      })
    ).toBe(true);
  });

  it('rejects an unlisted skill outside the elastic-skills base path', () => {
    expect(
      isAllowedSkillRegistration({ id: 'elasticsearch-esql', basePath: 'skills/search' })
    ).toBe(false);
  });
});

describe('isAllowedCycleHook', () => {
  it('allows the platform cycle hooks', () => {
    expect(isAllowedCycleHook('relevant-skills')).toBe(true);
  });

  it('rejects unlisted hook ids', () => {
    expect(isAllowedCycleHook('not-a-hook')).toBe(false);
    expect(isAllowedCycleHook('')).toBe(false);
  });
});
