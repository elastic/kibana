/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { buildAgentlessLogsEsqlQuery } from './agentless_logs_query';

describe('buildAgentlessLogsEsqlQuery', () => {
  it('filters the agent logs on the agent id', () => {
    expect(buildAgentlessLogsEsqlQuery('b03f48ce-7150-11f1-b0f6-56955dd08213')).toBe(
      'FROM logs-elastic_agent* | WHERE elastic_agent.id == "b03f48ce-7150-11f1-b0f6-56955dd08213" | SORT @timestamp DESC | LIMIT 500'
    );
  });

  it('escapes characters that would end or alter the string literal', () => {
    expect(buildAgentlessLogsEsqlQuery('a"b\\c\nd')).toBe(
      'FROM logs-elastic_agent* | WHERE elastic_agent.id == "a\\"b\\\\c\\nd" | SORT @timestamp DESC | LIMIT 500'
    );
  });
});
