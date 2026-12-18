/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AlertEpisode } from '../queries/episodes_query';
import { getListedRuleTags } from './get_listed_rule_tags';

const nativeRow = (ruleId: string): AlertEpisode => ({ 'rule.id': ruleId }) as AlertEpisode;

const sourceRow = (ruleId: string, sourceRuleTags: string[]): AlertEpisode =>
  ({ 'rule.id': ruleId, source_id: 'classic', source_rule_tags: sourceRuleTags }) as AlertEpisode;

describe('getListedRuleTags', () => {
  it('uses the current rule tags for native alerts', () => {
    expect(
      getListedRuleTags([nativeRow('rule-1'), nativeRow('rule-2')], {
        'rule-1': { metadata: { tags: ['prod', 'payments'] } },
        'rule-2': { metadata: { tags: ['prod'] } },
      })
    ).toEqual(['prod', 'payments']);
  });

  it('uses the rule tags stored on source alerts, not the current rule tags', () => {
    expect(
      getListedRuleTags([sourceRow('classic-rule', ['prod'])], {
        'classic-rule': { metadata: { tags: ['staging'] } },
      })
    ).toEqual(['prod']);
  });

  it('leaves out rules cached for alerts that are no longer listed', () => {
    expect(
      getListedRuleTags([nativeRow('rule-1')], {
        'rule-1': { metadata: { tags: ['prod'] } },
        'rule-earlier': { metadata: { tags: ['old'] } },
      })
    ).toEqual(['prod']);
  });

  it('skips native alerts whose rule is not cached yet', () => {
    expect(getListedRuleTags([nativeRow('rule-missing')], {})).toEqual([]);
  });
});
