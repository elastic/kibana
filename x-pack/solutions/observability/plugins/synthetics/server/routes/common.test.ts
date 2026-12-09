/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fromKueryExpression } from '@kbn/es-query';
import {
  getProjectIdKqlFilter,
  getSavedObjectKqlFilter,
  getScheduleKqlFilter,
  parseArrayFilters,
  parseMappingKey,
  QuerySchema,
  scheduleBucketLabel,
} from './common';

describe('common utils', () => {
  it('tests parseArrayFilters', () => {
    const filters = parseArrayFilters({
      configIds: ['1 4', '2 6', '5'],
    });
    expect(filters.filtersStr).toMatchInlineSnapshot(
      `"synthetics-monitor-multi-space.attributes.config_id:(\\"1 4\\" OR \\"2 6\\" OR \\"5\\")"`
    );
  });
  it('tests parseArrayFilters with tags and configIds', () => {
    const filters = parseArrayFilters({
      configIds: ['1', '2'],
      tags: ['tag1', 'tag2'],
    });
    expect(filters.filtersStr).toMatchInlineSnapshot(
      `"synthetics-monitor-multi-space.attributes.tags:(\\"tag1\\" OR \\"tag2\\") AND synthetics-monitor-multi-space.attributes.config_id:(\\"1\\" OR \\"2\\")"`
    );
  });
  it('tests parseArrayFilters with all options', () => {
    const filters = parseArrayFilters({
      configIds: ['1', '2'],
      tags: ['tag1', 'tag2'],
      locations: ['loc1', 'loc2'],
      monitorTypes: ['type1', 'type2'],
      projects: ['project1', 'project2'],
      monitorQueryIds: ['query1', 'query2'],
      schedules: ['10s', '5'],
    });
    expect(filters.filtersStr).toMatchInlineSnapshot(
      `"synthetics-monitor-multi-space.attributes.tags:(\\"tag1\\" OR \\"tag2\\") AND synthetics-monitor-multi-space.attributes.project_id:(\\"project1\\" OR \\"project2\\") AND synthetics-monitor-multi-space.attributes.type:(\\"type1\\" OR \\"type2\\") AND synthetics-monitor-multi-space.attributes.locations.id:(\\"loc1\\" OR \\"loc2\\") AND (synthetics-monitor-multi-space.attributes.schedule_interval_seconds:10 OR synthetics-monitor-multi-space.attributes.schedule_interval_seconds:300) AND synthetics-monitor-multi-space.attributes.id:(\\"query1\\" OR \\"query2\\") AND synthetics-monitor-multi-space.attributes.config_id:(\\"1\\" OR \\"2\\")"`
    );
  });
});

describe('QuerySchema', () => {
  it('coerces query-string numbers and booleans', () => {
    expect(QuerySchema.parse({ page: '2', perPage: '10', internal: 'true' })).toEqual(
      expect.objectContaining({ page: 2, perPage: 10, internal: true })
    );
  });

  it('keeps the string "false" as false (not z.coerce.boolean)', () => {
    expect(QuerySchema.parse({ internal: 'false' }).internal).toBe(false);
  });

  it('defaults missing internal to false', () => {
    expect(QuerySchema.parse({}).internal).toBe(false);
  });

  it('accepts a single filter string or an array', () => {
    expect(QuerySchema.parse({ tags: 'prod' }).tags).toBe('prod');
    expect(QuerySchema.parse({ tags: ['prod', 'us'] }).tags).toEqual(['prod', 'us']);
  });

  it('parses JSON-encoded searchAfter the way config-schema arrayOf did', () => {
    expect(QuerySchema.parse({ searchAfter: '["monitor-1"]' }).searchAfter).toEqual(['monitor-1']);
    expect(QuerySchema.parse({ searchAfter: ['monitor-1'] }).searchAfter).toEqual(['monitor-1']);
  });

  it('rejects a non-JSON searchAfter string', () => {
    expect(QuerySchema.safeParse({ searchAfter: 'monitor-1' }).success).toBe(false);
  });

  it('rejects unknown query keys the way schema.object did', () => {
    expect(QuerySchema.safeParse({ filterr: 'prod' }).success).toBe(false);
  });

  it('accepts case-insensitive boolean query strings', () => {
    expect(QuerySchema.parse({ internal: 'TRUE' }).internal).toBe(true);
    expect(QuerySchema.parse({ showFromAllSpaces: 'False' }).showFromAllSpaces).toBe(false);
  });
});

describe('getSavedObjectKqlFilter', () => {
  it('returns empty string if no values are provided', () => {
    expect(getSavedObjectKqlFilter({ field: 'tags' })).toBe('');
  });

  it('returns KQL string if values are provided', () => {
    expect(getSavedObjectKqlFilter({ field: 'tags', values: 'apm' })).toBe(
      'synthetics-monitor-multi-space.attributes.tags:"apm"'
    );
  });

  it('searches at root when specified', () => {
    expect(getSavedObjectKqlFilter({ field: 'tags', values: 'apm', searchAtRoot: true })).toBe(
      'tags:"apm"'
    );
  });

  it('handles array values', () => {
    expect(getSavedObjectKqlFilter({ field: 'tags', values: ['apm', 'synthetics'] })).toBe(
      'synthetics-monitor-multi-space.attributes.tags:("apm" OR "synthetics")'
    );
  });

  it('escapes quotes', () => {
    expect(getSavedObjectKqlFilter({ field: 'tags', values: ['"apm', 'synthetics'] })).toBe(
      'synthetics-monitor-multi-space.attributes.tags:("\\"apm" OR "synthetics")'
    );
  });

  it('treats "All" as a literal when treatAllAsWildcard is false', () => {
    expect(getSavedObjectKqlFilter({ field: 'journey_id', values: ['All'] })).toBeUndefined();
    expect(
      getSavedObjectKqlFilter({
        field: 'journey_id',
        values: ['All'],
        treatAllAsWildcard: false,
      })
    ).toBe('synthetics-monitor-multi-space.attributes.journey_id:("All")');
  });
});

describe('getProjectIdKqlFilter', () => {
  it.each([
    ['plain name', 'my-project'],
    [
      'quotes and KQL operators',
      'a" or synthetics-monitor-multi-space.attributes.project_id: * or synthetics-monitor-multi-space.attributes.project_id: "b',
    ],
    ['backslash before quote', 'a\\" OR * OR "b'],
    ['wildcards and special characters', "* ? (AND NOT) : \\ ` '"],
    ['literal All', 'All'],
    ['empty string', ''],
  ])('parses %s as a single literal project_id equality node', (_label, projectId) => {
    const filter = getProjectIdKqlFilter(projectId);
    const ast = fromKueryExpression(filter);

    expect(ast).toEqual({
      type: 'function',
      function: 'is',
      arguments: [
        {
          type: 'literal',
          value: 'synthetics-monitor-multi-space.attributes.project_id',
          isQuoted: false,
        },
        { type: 'literal', value: projectId, isQuoted: true },
      ],
    });
  });
});

describe('getScheduleKqlFilter', () => {
  it('treats a bare number as minutes', () => {
    expect(getScheduleKqlFilter('10')).toBe(
      'synthetics-monitor-multi-space.attributes.schedule_interval_seconds:600'
    );
  });

  it('keeps seconds and minutes as separate clauses', () => {
    expect(getScheduleKqlFilter(['10s', '10m'])).toBe(
      '(synthetics-monitor-multi-space.attributes.schedule_interval_seconds:10 OR synthetics-monitor-multi-space.attributes.schedule_interval_seconds:600)'
    );
  });

  it('drops a value that is not a schedule', () => {
    expect(getScheduleKqlFilter('schedule1')).toBe('');
  });
});

describe('scheduleBucketLabel', () => {
  it('labels a duration that is not a whole number of minutes in seconds', () => {
    expect(scheduleBucketLabel(10)).toBe('10s');
    expect(scheduleBucketLabel(30)).toBe('30s');
  });

  it('labels a whole number of minutes in minutes', () => {
    expect(scheduleBucketLabel(180)).toBe('3m');
    expect(scheduleBucketLabel(600)).toBe('10m');
  });
});

describe('parseMappingKey', () => {
  it.each([
    ['name', 'name.keyword'],
    ['tags', 'tags'],
    ['tags.keyword', 'tags'],
    ['type', 'type.keyword'],
    ['schedule', 'schedule_interval_seconds'],
    ['schedule.keyword', 'schedule_interval_seconds'],
    ['project_id.keyword', 'project_id'],
    ['name.keyword', 'name.keyword'],
    ['created_at', 'created_at'],
  ])('maps %s to %s', (input, expected) => {
    expect(parseMappingKey(input)).toBe(expected);
  });
});
