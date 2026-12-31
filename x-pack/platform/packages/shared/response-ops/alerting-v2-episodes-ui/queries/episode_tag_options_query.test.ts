/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ALERT_ACTIONS_DATA_STREAM } from '@kbn/alerting-v2-constants';
import { buildEpisodeTagOptionsQuery } from './episode_tag_options_query';

const SPACE_ID = 'default';

describe('buildEpisodeTagOptionsQuery', () => {
  it('should query distinct tags from tag actions', () => {
    const queryString = buildEpisodeTagOptionsQuery(SPACE_ID).print('basic');

    expect(queryString).toContain(`FROM ${ALERT_ACTIONS_DATA_STREAM}`);
    expect(queryString).toContain('action_type == "tag"');
    expect(queryString).toContain('MV_EXPAND tags');
    expect(queryString).toContain('LIMIT 500');
    expect(queryString).not.toContain('LOCATE');
  });

  it('should list the tags on the most alerts first', () => {
    const queryString = buildEpisodeTagOptionsQuery(SPACE_ID).print('basic');

    expect(queryString).toContain(
      '| STATS alerts = COUNT(*) BY tags | SORT alerts DESC, tags ASC | KEEP tags |'
    );
  });

  it('should only list tags containing the search text in any case when searching', () => {
    const queryString = buildEpisodeTagOptionsQuery(SPACE_ID, 'Prod"').print('basic');

    expect(queryString).toContain(
      '| MV_EXPAND tags | WHERE LOCATE(TO_LOWER(tags), "prod\\"") > 0 |'
    );
    expect(queryString).toContain('LIMIT 50');
  });

  it('should list a tag equal to the search text before the most used ones', () => {
    const queryString = buildEpisodeTagOptionsQuery(SPACE_ID, 'prod').print('basic');

    expect(queryString).toContain(
      '| STATS alerts = COUNT(*) BY tags | EVAL exact = tags == "prod" | SORT exact DESC, alerts DESC, tags ASC | KEEP tags | LIMIT 50'
    );
  });

  it('should only list each alert latest tags so removed tags are dropped', () => {
    const queryString = buildEpisodeTagOptionsQuery(SPACE_ID).print('basic');

    expect(queryString).toContain('STATS tags = LAST(tags, @timestamp) BY alert_id');
    expect(queryString.indexOf('BY alert_id')).toBeLessThan(queryString.indexOf('MV_EXPAND tags'));
  });
});
