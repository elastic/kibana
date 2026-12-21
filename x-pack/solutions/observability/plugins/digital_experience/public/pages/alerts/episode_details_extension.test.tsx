/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpSetup } from '@kbn/core/public';
import type { RuleResponse } from '@kbn/alerting-v2-schemas';
import { DIGITAL_EXPERIENCE_ALERT_TAG } from '../../../common/types/alerts';
import {
  DIGITAL_EXPERIENCE_EPISODE_DETAILS_EXTENSION_ID,
  createEpisodeDetailsExtension,
} from './episode_details_extension';

const ruleWithTags = (tags?: string[]) => ({ metadata: { name: 'rule', tags } }) as RuleResponse;

describe('createEpisodeDetailsExtension', () => {
  const extension = createEpisodeDetailsExtension({} as HttpSetup);
  const isApplicable = (rule: RuleResponse) =>
    extension.isApplicable?.({ episode: {} as never, rule });

  it('has a stable id', () => {
    expect(extension.id).toBe(DIGITAL_EXPERIENCE_EPISODE_DETAILS_EXTENSION_ID);
  });

  it('applies to the alerts of Digital Experience rules only', () => {
    expect(isApplicable(ruleWithTags([DIGITAL_EXPERIENCE_ALERT_TAG, 'prod']))).toBe(true);
    expect(isApplicable(ruleWithTags(['prod']))).toBe(false);
    expect(isApplicable(ruleWithTags(undefined))).toBe(false);
  });
});
