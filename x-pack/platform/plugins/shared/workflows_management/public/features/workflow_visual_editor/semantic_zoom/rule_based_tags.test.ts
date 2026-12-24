/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Step } from '@kbn/workflows';
import { getRuleBasedTag } from './rule_based_tags';
import type { TagId } from './tag_taxonomy';

const tag = (type: string, name: string): TagId => getRuleBasedTag({ name, type } as Step);

describe('getRuleBasedTag', () => {
  it.each([
    ['if', 'check_severity', 'control_flow_routing'],
    ['foreach', 'each_alert', 'iteration'],
    ['wait', 'pause', 'waiting_scheduling'],
    ['waitForApproval', 'ask', 'human_approval'],
    ['data.set', 'init', 'state_variables'],
    ['workflow.execute', 'run_child', 'workflow_orchestration'],
    ['workflow.fail', 'give_up', 'error_handling'],
  ])('tags %s from its type alone', (type, name, expected) => {
    expect(tag(type, name)).toBe(expected);
  });

  it('tags AI and notification connectors from the type', () => {
    expect(tag('ai.prompt', 'x')).toBe('ai_analysis');
    expect(tag('slack', 'x')).toBe('notification');
  });

  it('lets the name decide for a generic type', () => {
    expect(tag('http', 'check_virustotal_hash')).toBe('threat_intel_lookup');
    expect(tag('elasticsearch.search', 'get_alerts_for_host')).toBe('alert_retrieval');
    expect(tag('console', 'log_result')).toBe('logging_audit');
  });

  it('falls back to the type default, then to other', () => {
    expect(tag('http', 'zzz')).toBe('http_integration');
    expect(tag('elasticsearch.index', 'zzz')).toBe('data_persistence');
    expect(tag('custom.thing', 'zzz')).toBe('other');
  });
});
