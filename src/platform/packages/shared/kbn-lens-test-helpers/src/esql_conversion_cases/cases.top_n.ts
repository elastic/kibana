/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { EsqlConversionCase } from './types';
import { count, dateHistogram, metric, terms } from './columns';
import { createEsqlConversionCaseContext } from './fixtures';

export const buildTopNCases = (): EsqlConversionCase[] => {
  const {
    ecommerce,
    ecommerceFrom,
    ecommerceWhere,
    ecommerceWithoutTimeField,
    logs,
    logsFrom,
    logsWhere,
  } = createEsqlConversionCaseContext();

  // Restricts the query to the top values of a dimension that `LIMIT n BY` cannot cap globally
  // (outer Top values, or Top values above a date histogram). Pass `where: null` to omit the
  // time filter (data views without a time field).
  const outerTopNSubquery = ({
    field,
    score,
    sort,
    size,
    from = logsFrom,
    where: whereOption,
  }: {
    field: string;
    score: string;
    sort: string;
    size: number;
    from?: string;
    where?: string | null;
  }) => {
    const where = whereOption === null ? undefined : (whereOption ?? logsWhere);
    return [
      from,
      ...(where ? [where] : []),
      `WHERE ${field} IS NOT NULL`,
      `STATS ${score} BY ${field}`,
      `SORT ${sort}`,
      `LIMIT ${size}`,
      `KEEP ${field}`,
    ].join(' | ');
  };

  const outerTopNFilter = (args: Parameters<typeof outerTopNSubquery>[0]) =>
    `WHERE ${args.field} IN (${outerTopNSubquery(args)})`;

  return [
    {
      group: 'top_n',
      dataset: logs,
      description: 'top values ordered by metric column',
      columns: {
        col1: terms('host.keyword', {
          size: 3,
          orderBy: { type: 'column', columnId: 'col2' },
          orderDirection: 'desc',
        }),
        col2: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2'],
      expected: {
        success: true,
        esql: `${logsFrom} | ${logsWhere} | WHERE host.keyword IS NOT NULL | STATS AVG(bytes) BY host.keyword | SORT \`AVG(bytes)\` DESC, host.keyword ASC | LIMIT 3`,
        columnNames: ['AVG(bytes)', 'host.keyword'],
        expectedSourceIds: { 'AVG(bytes)': ['col2'], 'host.keyword': ['col1'] },
      },
    },
    {
      group: 'top_n',
      dataset: ecommerce,
      description:
        'top values ordered by a dotted-field metric — SORT doubles backticks inside the quoted expression name',
      columns: {
        col1: terms('category.keyword', {
          size: 9,
          orderBy: { type: 'column', columnId: 'col2' },
          orderDirection: 'desc',
        }),
        col2: metric('median', 'products.base_price'),
      },
      columnOrder: ['col1', 'col2'],
      expected: {
        success: true,
        // STATS quotes the dotted field; SORT quotes the whole MEDIAN(...) output name as one
        // identifier, so inner backticks are escaped by doubling (``).
        esql: `${ecommerceFrom} | ${ecommerceWhere} | WHERE category.keyword IS NOT NULL | STATS MEDIAN(\`products.base_price\`) BY category.keyword | SORT \`MEDIAN(\`\`products.base_price\`\`)\` DESC, category.keyword ASC | LIMIT 9`,
        columnNames: ['MEDIAN(`products.base_price`)', 'category.keyword'],
        expectedSourceIds: {
          'MEDIAN(`products.base_price`)': ['col2'],
          'category.keyword': ['col1'],
        },
      },
    },
    {
      group: 'top_n',
      dataset: logs,
      description: 'top values ordered alphabetically',
      columns: {
        col1: terms('host.keyword', { size: 5, orderBy: { type: 'alphabetical' } }),
        col2: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2'],
      expected: {
        success: true,
        esql: `${logsFrom} | ${logsWhere} | WHERE host.keyword IS NOT NULL | STATS AVG(bytes) BY host.keyword | SORT host.keyword ASC | LIMIT 5`,
        columnNames: ['AVG(bytes)', 'host.keyword'],
        expectedSourceIds: { 'AVG(bytes)': ['col2'], 'host.keyword': ['col1'] },
      },
    },
    {
      group: 'top_n',
      dataset: logs,
      description: 'top values sorted by metric alias when column roles are provided',
      columns: {
        col1: terms('host.keyword', {
          orderBy: { type: 'column', columnId: 'col2' },
          orderDirection: 'desc',
        }),
        col2: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2'],
      columnRoles: { col2: 'avg_bytes' },
      expected: {
        success: true,
        esql: `${logsFrom} | ${logsWhere} | WHERE host.keyword IS NOT NULL | STATS avg_bytes = AVG(bytes) BY host.keyword | SORT avg_bytes DESC, host.keyword ASC | LIMIT 5`,
        columnNames: ['avg_bytes', 'host.keyword'],
        expectedSourceIds: { avg_bytes: ['col2'], 'host.keyword': ['col1'] },
      },
    },
    // Most documents have no `memory`, so without the null filter the null group would be the
    // top value by count and the only row kept; DSL terms never rank missing documents.
    {
      group: 'top_n',
      dataset: logs,
      description: 'top values on a sparse field excludes the null group',
      columns: {
        col1: terms(
          'memory',
          { size: 1, orderBy: { type: 'column', columnId: 'col2' }, orderDirection: 'desc' },
          { dataType: 'number' }
        ),
        col2: count(),
      },
      columnOrder: ['col1', 'col2'],
      expected: {
        success: true,
        esql: `${logsFrom} | ${logsWhere} | WHERE memory IS NOT NULL | STATS COUNT(*) BY memory | SORT \`COUNT(*)\` DESC, memory ASC | LIMIT 1`,
        columnNames: ['COUNT(*)', 'memory'],
        expectedSourceIds: { 'COUNT(*)': ['col2'], memory: ['col1'] },
      },
    },
    {
      group: 'top_n',
      dataset: logs,
      description: 'terms ordered by a missing column is not convertible',
      columns: {
        col1: terms('host.keyword', {
          orderBy: { type: 'column', columnId: 'missing-metric' },
          orderDirection: 'desc',
        }),
        col2: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2'],
      expected: {
        success: false,
        reason: 'terms_rank_metric_not_supported',
      },
    },
    {
      group: 'top_n',
      dataset: logs,
      description: 'terms with rare ranking is not convertible',
      columns: {
        col1: terms('host.keyword', { orderBy: { type: 'rare', maxDocCount: 3 } }),
        col2: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2'],
      expected: {
        success: false,
        reason: 'terms_order_by_not_supported',
      },
    },
    {
      group: 'top_n',
      dataset: logs,
      description: 'single terms with other bucket ordered alphabetically',
      columns: {
        col1: terms('host.keyword', { size: 3, otherBucket: true }),
        col2: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2'],
      expected: {
        success: true,
        esql: `${logsFrom} | ${logsWhere} | WHERE host.keyword IS NOT NULL | EVAL key_host_keyword = CASE(host.keyword IN (${logsFrom} | ${logsWhere} | WHERE host.keyword IS NOT NULL | STATS COUNT(*) BY host.keyword | SORT host.keyword ASC | LIMIT 3 | KEEP host.keyword), host.keyword, NULL) | STATS AVG(bytes) BY key_host_keyword | EVAL named_host_keyword = CASE(key_host_keyword IS NULL, 0::LONG, 1::LONG) | SORT named_host_keyword DESC, key_host_keyword ASC | LIMIT 4 | EVAL host.keyword = COALESCE(TO_STRING(key_host_keyword), "Other"::KEYWORD) | DROP named_host_keyword, key_host_keyword`,
        columnNames: ['AVG(bytes)', 'host.keyword'],
        expectedSourceIds: { 'AVG(bytes)': ['col2'], 'host.keyword': ['col1'] },
        // The dataset has 4 hosts, so size 3 yields an Other row; "Other" sorts before the
        // lowercase hosts in plain ASC order, so this fails without the named flag.
        expectedLastRow: { 'host.keyword': 'Other' },
      },
    },
    {
      group: 'top_n',
      dataset: logs,
      description: 'single terms with other bucket ordered alphabetically DESC keeps Other last',
      columns: {
        col1: terms('host.keyword', { size: 3, otherBucket: true, orderDirection: 'desc' }),
        col2: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2'],
      expected: {
        success: true,
        esql: `${logsFrom} | ${logsWhere} | WHERE host.keyword IS NOT NULL | EVAL key_host_keyword = CASE(host.keyword IN (${logsFrom} | ${logsWhere} | WHERE host.keyword IS NOT NULL | STATS COUNT(*) BY host.keyword | SORT host.keyword DESC | LIMIT 3 | KEEP host.keyword), host.keyword, NULL) | STATS AVG(bytes) BY key_host_keyword | EVAL named_host_keyword = CASE(key_host_keyword IS NULL, 0::LONG, 1::LONG) | SORT named_host_keyword DESC, key_host_keyword DESC | LIMIT 4 | EVAL host.keyword = COALESCE(TO_STRING(key_host_keyword), "Other"::KEYWORD) | DROP named_host_keyword, key_host_keyword`,
        columnNames: ['AVG(bytes)', 'host.keyword'],
        expectedSourceIds: { 'AVG(bytes)': ['col2'], 'host.keyword': ['col1'] },
        expectedLastRow: { 'host.keyword': 'Other' },
      },
    },
    {
      group: 'top_n',
      dataset: logs,
      description: 'single terms with other bucket ranked by metric DESC',
      columns: {
        col1: terms('host.keyword', {
          size: 3,
          orderBy: { type: 'column', columnId: 'col2' },
          orderDirection: 'desc',
          otherBucket: true,
        }),
        col2: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2'],
      expected: {
        success: true,
        esql: `${logsFrom} | ${logsWhere} | WHERE host.keyword IS NOT NULL | EVAL key_host_keyword = CASE(host.keyword IN (${logsFrom} | ${logsWhere} | WHERE host.keyword IS NOT NULL | STATS rank_host_keyword = AVG(bytes) BY host.keyword | SORT rank_host_keyword DESC, host.keyword ASC | LIMIT 3 | KEEP host.keyword), host.keyword, NULL) | STATS AVG(bytes) BY key_host_keyword | EVAL named_host_keyword = CASE(key_host_keyword IS NULL, 0::LONG, 1::LONG) | SORT named_host_keyword DESC, \`AVG(bytes)\` DESC, key_host_keyword ASC | LIMIT 4 | EVAL host.keyword = COALESCE(TO_STRING(key_host_keyword), "Other"::KEYWORD) | DROP named_host_keyword, key_host_keyword`,
        columnNames: ['AVG(bytes)', 'host.keyword'],
        expectedSourceIds: { 'AVG(bytes)': ['col2'], 'host.keyword': ['col1'] },
        expectedLastRow: { 'host.keyword': 'Other' },
      },
    },
    {
      group: 'top_n',
      dataset: logs,
      description: 'single terms with other bucket ranked by metric ASC',
      columns: {
        col1: terms('host.keyword', {
          size: 3,
          orderBy: { type: 'column', columnId: 'col2' },
          orderDirection: 'asc',
          otherBucket: true,
        }),
        col2: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2'],
      expected: {
        success: true,
        esql: `${logsFrom} | ${logsWhere} | WHERE host.keyword IS NOT NULL | EVAL key_host_keyword = CASE(host.keyword IN (${logsFrom} | ${logsWhere} | WHERE host.keyword IS NOT NULL | STATS rank_host_keyword = AVG(bytes) BY host.keyword | SORT rank_host_keyword ASC, host.keyword ASC | LIMIT 3 | KEEP host.keyword), host.keyword, NULL) | STATS AVG(bytes) BY key_host_keyword | EVAL named_host_keyword = CASE(key_host_keyword IS NULL, 0::LONG, 1::LONG) | SORT named_host_keyword DESC, \`AVG(bytes)\` ASC, key_host_keyword ASC | LIMIT 4 | EVAL host.keyword = COALESCE(TO_STRING(key_host_keyword), "Other"::KEYWORD) | DROP named_host_keyword, key_host_keyword`,
        columnNames: ['AVG(bytes)', 'host.keyword'],
        expectedSourceIds: { 'AVG(bytes)': ['col2'], 'host.keyword': ['col1'] },
        expectedLastRow: { 'host.keyword': 'Other' },
      },
    },
    {
      group: 'top_n',
      dataset: logs,
      description: 'single terms on an ip field with other bucket groups by the typed ip key',
      columns: {
        col1: terms(
          'clientip',
          {
            size: 9,
            orderBy: { type: 'column', columnId: 'col2' },
            orderDirection: 'desc',
            otherBucket: true,
          },
          { dataType: 'ip' }
        ),
        col2: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2'],
      expected: {
        success: true,
        esql: `${logsFrom} | ${logsWhere} | WHERE clientip IS NOT NULL | EVAL key_clientip = CASE(clientip IN (${logsFrom} | ${logsWhere} | WHERE clientip IS NOT NULL | STATS rank_clientip = AVG(bytes) BY clientip | SORT rank_clientip DESC, clientip ASC | LIMIT 9 | KEEP clientip), clientip, NULL) | STATS AVG(bytes) BY key_clientip | EVAL named_clientip = CASE(key_clientip IS NULL, 0::LONG, 1::LONG) | SORT named_clientip DESC, \`AVG(bytes)\` DESC, key_clientip ASC | LIMIT 10 | EVAL clientip = COALESCE(TO_STRING(key_clientip), "Other"::KEYWORD) | DROP named_clientip, key_clientip`,
        columnNames: ['AVG(bytes)', 'clientip'],
        expectedSourceIds: { 'AVG(bytes)': ['col2'], clientip: ['col1'] },
        expectedLastRow: { clientip: 'Other' },
      },
    },
    {
      group: 'top_n',
      dataset: logs,
      description: 'other bucket key column does not shadow a field that a metric reads',
      // The sample data has no field named like a helper column.
      skipApiExecution: true,
      columns: {
        col1: terms('host.keyword', {
          size: 3,
          orderBy: { type: 'column', columnId: 'col2' },
          orderDirection: 'desc',
          otherBucket: true,
        }),
        col2: metric('sum', 'key_host_keyword'),
      },
      columnOrder: ['col1', 'col2'],
      expected: {
        success: true,
        esql: `${logsFrom} | ${logsWhere} | WHERE host.keyword IS NOT NULL | EVAL key_host_keyword_1 = CASE(host.keyword IN (${logsFrom} | ${logsWhere} | WHERE host.keyword IS NOT NULL | STATS rank_host_keyword = SUM(key_host_keyword) BY host.keyword | SORT rank_host_keyword DESC, host.keyword ASC | LIMIT 3 | KEEP host.keyword), host.keyword, NULL) | STATS SUM(key_host_keyword) BY key_host_keyword_1 | EVAL named_host_keyword = CASE(key_host_keyword_1 IS NULL, 0::LONG, 1::LONG) | SORT named_host_keyword DESC, \`SUM(key_host_keyword)\` DESC, key_host_keyword_1 ASC | LIMIT 4 | EVAL host.keyword = COALESCE(TO_STRING(key_host_keyword_1), "Other"::KEYWORD) | DROP named_host_keyword, key_host_keyword_1`,
        columnNames: ['SUM(key_host_keyword)', 'host.keyword'],
        expectedSourceIds: { 'SUM(key_host_keyword)': ['col2'], 'host.keyword': ['col1'] },
      },
    },
    {
      group: 'top_n',
      dataset: logs,
      description: 'other bucket named flag column does not shadow a field that a metric reads',
      // The sample data has no field named like a helper column.
      skipApiExecution: true,
      columns: {
        col1: terms('host.keyword', {
          size: 3,
          orderBy: { type: 'column', columnId: 'col2' },
          orderDirection: 'desc',
          otherBucket: true,
        }),
        col2: metric('sum', 'named_host_keyword'),
      },
      columnOrder: ['col1', 'col2'],
      expected: {
        success: true,
        esql: `${logsFrom} | ${logsWhere} | WHERE host.keyword IS NOT NULL | EVAL key_host_keyword = CASE(host.keyword IN (${logsFrom} | ${logsWhere} | WHERE host.keyword IS NOT NULL | STATS rank_host_keyword = SUM(named_host_keyword) BY host.keyword | SORT rank_host_keyword DESC, host.keyword ASC | LIMIT 3 | KEEP host.keyword), host.keyword, NULL) | STATS SUM(named_host_keyword) BY key_host_keyword | EVAL named_host_keyword_1 = CASE(key_host_keyword IS NULL, 0::LONG, 1::LONG) | SORT named_host_keyword_1 DESC, \`SUM(named_host_keyword)\` DESC, key_host_keyword ASC | LIMIT 4 | EVAL host.keyword = COALESCE(TO_STRING(key_host_keyword), "Other"::KEYWORD) | DROP named_host_keyword_1, key_host_keyword`,
        columnNames: ['SUM(named_host_keyword)', 'host.keyword'],
        expectedSourceIds: { 'SUM(named_host_keyword)': ['col2'], 'host.keyword': ['col1'] },
      },
    },
    {
      group: 'top_n',
      // The data view has a field named like the key column that no layer column references,
      // for example one a metric filter query could read after the remap.
      dataset: { ...logs, fieldTypes: { ...logs.fieldTypes, key_host_keyword: 'number' } },
      description: 'other bucket key column does not shadow a data view field',
      skipApiExecution: true,
      columns: {
        col1: terms('host.keyword', {
          size: 3,
          orderBy: { type: 'column', columnId: 'col2' },
          orderDirection: 'desc',
          otherBucket: true,
        }),
        col2: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2'],
      expected: {
        success: true,
        esql: `${logsFrom} | ${logsWhere} | WHERE host.keyword IS NOT NULL | EVAL key_host_keyword_1 = CASE(host.keyword IN (${logsFrom} | ${logsWhere} | WHERE host.keyword IS NOT NULL | STATS rank_host_keyword = AVG(bytes) BY host.keyword | SORT rank_host_keyword DESC, host.keyword ASC | LIMIT 3 | KEEP host.keyword), host.keyword, NULL) | STATS AVG(bytes) BY key_host_keyword_1 | EVAL named_host_keyword = CASE(key_host_keyword_1 IS NULL, 0::LONG, 1::LONG) | SORT named_host_keyword DESC, \`AVG(bytes)\` DESC, key_host_keyword_1 ASC | LIMIT 4 | EVAL host.keyword = COALESCE(TO_STRING(key_host_keyword_1), "Other"::KEYWORD) | DROP named_host_keyword, key_host_keyword_1`,
        columnNames: ['AVG(bytes)', 'host.keyword'],
        expectedSourceIds: { 'AVG(bytes)': ['col2'], 'host.keyword': ['col1'] },
      },
    },
    {
      group: 'top_n',
      dataset: logs,
      description: 'single terms with other bucket and missing values is not convertible',
      columns: {
        col1: terms('host.keyword', { otherBucket: true, missingBucket: true }),
        col2: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2'],
      expected: {
        success: false,
        reason: 'terms_other_bucket_not_supported',
      },
    },
    // Two Top values with Other on the outer dimension: the outer typed key drives the remap and
    // the inner `LIMIT n BY key` runs per outer group, including Other. The dataset has 5
    // operating systems, so size 2 groups three of them into Other; its last row is the third
    // host kept inside Other, aggregated over every remaining document of those three systems.
    {
      group: 'top_n',
      dataset: logs,
      description: 'nested terms with other bucket on the outer dimension ranked by metric DESC',
      columns: {
        col1: terms('machine.os.keyword', {
          size: 2,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'desc',
          otherBucket: true,
        }),
        col2: terms('host.keyword', {
          size: 3,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'desc',
        }),
        col3: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2', 'col3'],
      expected: {
        success: true,
        esql: `${logsFrom} | ${logsWhere} | WHERE machine.os.keyword IS NOT NULL | EVAL key_machine_os_keyword = CASE(machine.os.keyword IN (${logsFrom} | ${logsWhere} | WHERE machine.os.keyword IS NOT NULL | STATS rank_machine_os_keyword = AVG(bytes) BY machine.os.keyword | SORT rank_machine_os_keyword DESC, machine.os.keyword ASC | LIMIT 2 | KEEP machine.os.keyword), machine.os.keyword, NULL) | INLINE STATS rank_machine_os_keyword = AVG(bytes) BY key_machine_os_keyword | WHERE host.keyword IS NOT NULL | STATS AVG(bytes) BY rank_machine_os_keyword, key_machine_os_keyword, host.keyword | SORT \`AVG(bytes)\` DESC, host.keyword ASC | LIMIT 3 BY key_machine_os_keyword | EVAL named_machine_os_keyword = CASE(key_machine_os_keyword IS NULL, 0::LONG, 1::LONG) | SORT named_machine_os_keyword DESC, rank_machine_os_keyword DESC, key_machine_os_keyword ASC, \`AVG(bytes)\` DESC, host.keyword ASC | EVAL machine.os.keyword = COALESCE(TO_STRING(key_machine_os_keyword), "Other"::KEYWORD) | DROP named_machine_os_keyword, key_machine_os_keyword, rank_machine_os_keyword`,
        columnNames: ['AVG(bytes)', 'host.keyword', 'machine.os.keyword'],
        expectedSourceIds: {
          'AVG(bytes)': ['col3'],
          'machine.os.keyword': ['col1'],
          'host.keyword': ['col2'],
        },
        // Other is win 7, win 8 and osx; its third host is www.elastic.co: 2938 documents,
        // 14803157 bytes.
        expectedLastRow: {
          'machine.os.keyword': 'Other',
          'host.keyword': 'www.elastic.co',
          'AVG(bytes)': 14803157 / 2938,
        },
      },
    },
    {
      group: 'top_n',
      dataset: logs,
      description: 'nested terms with other bucket on the outer dimension ranked by metric ASC',
      columns: {
        col1: terms('machine.os.keyword', {
          size: 2,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'asc',
          otherBucket: true,
        }),
        col2: terms('host.keyword', {
          size: 3,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'desc',
        }),
        col3: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2', 'col3'],
      expected: {
        success: true,
        esql: `${logsFrom} | ${logsWhere} | WHERE machine.os.keyword IS NOT NULL | EVAL key_machine_os_keyword = CASE(machine.os.keyword IN (${logsFrom} | ${logsWhere} | WHERE machine.os.keyword IS NOT NULL | STATS rank_machine_os_keyword = AVG(bytes) BY machine.os.keyword | SORT rank_machine_os_keyword ASC, machine.os.keyword ASC | LIMIT 2 | KEEP machine.os.keyword), machine.os.keyword, NULL) | INLINE STATS rank_machine_os_keyword = AVG(bytes) BY key_machine_os_keyword | WHERE host.keyword IS NOT NULL | STATS AVG(bytes) BY rank_machine_os_keyword, key_machine_os_keyword, host.keyword | SORT \`AVG(bytes)\` DESC, host.keyword ASC | LIMIT 3 BY key_machine_os_keyword | EVAL named_machine_os_keyword = CASE(key_machine_os_keyword IS NULL, 0::LONG, 1::LONG) | SORT named_machine_os_keyword DESC, rank_machine_os_keyword ASC, key_machine_os_keyword ASC, \`AVG(bytes)\` DESC, host.keyword ASC | EVAL machine.os.keyword = COALESCE(TO_STRING(key_machine_os_keyword), "Other"::KEYWORD) | DROP named_machine_os_keyword, key_machine_os_keyword, rank_machine_os_keyword`,
        columnNames: ['AVG(bytes)', 'host.keyword', 'machine.os.keyword'],
        expectedSourceIds: {
          'AVG(bytes)': ['col3'],
          'machine.os.keyword': ['col1'],
          'host.keyword': ['col2'],
        },
        // Other is win xp, ios and win 8; its third host is www.elastic.co: 2831 documents,
        // 14692951 bytes.
        expectedLastRow: {
          'machine.os.keyword': 'Other',
          'host.keyword': 'www.elastic.co',
          'AVG(bytes)': 14692951 / 2831,
        },
      },
    },
    {
      group: 'top_n',
      dataset: logs,
      description: 'nested terms with other bucket on the outer dimension ranked alphabetically',
      columns: {
        col1: terms('machine.os.keyword', {
          size: 2,
          orderBy: { type: 'alphabetical' },
          orderDirection: 'asc',
          otherBucket: true,
        }),
        col2: terms('host.keyword', {
          size: 3,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'desc',
        }),
        col3: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2', 'col3'],
      expected: {
        success: true,
        esql: `${logsFrom} | ${logsWhere} | WHERE machine.os.keyword IS NOT NULL | EVAL key_machine_os_keyword = CASE(machine.os.keyword IN (${logsFrom} | ${logsWhere} | WHERE machine.os.keyword IS NOT NULL | STATS COUNT(*) BY machine.os.keyword | SORT machine.os.keyword ASC | LIMIT 2 | KEEP machine.os.keyword), machine.os.keyword, NULL) | WHERE host.keyword IS NOT NULL | STATS AVG(bytes) BY key_machine_os_keyword, host.keyword | SORT \`AVG(bytes)\` DESC, host.keyword ASC | LIMIT 3 BY key_machine_os_keyword | EVAL named_machine_os_keyword = CASE(key_machine_os_keyword IS NULL, 0::LONG, 1::LONG) | SORT named_machine_os_keyword DESC, key_machine_os_keyword ASC, \`AVG(bytes)\` DESC, host.keyword ASC | EVAL machine.os.keyword = COALESCE(TO_STRING(key_machine_os_keyword), "Other"::KEYWORD) | DROP named_machine_os_keyword, key_machine_os_keyword`,
        columnNames: ['AVG(bytes)', 'host.keyword', 'machine.os.keyword'],
        expectedSourceIds: {
          'AVG(bytes)': ['col3'],
          'machine.os.keyword': ['col1'],
          'host.keyword': ['col2'],
        },
        // Other is win 7, win 8 and win xp; its third host is www.elastic.co: 2894 documents,
        // 14884033 bytes.
        expectedLastRow: {
          'machine.os.keyword': 'Other',
          'host.keyword': 'www.elastic.co',
          'AVG(bytes)': 14884033 / 2894,
        },
      },
    },
    // The inner null filter runs after the outer rank, so documents without `memory` still count
    // towards which hosts are named, while no null `memory` row takes an inner slot.
    {
      group: 'top_n',
      dataset: logs,
      description:
        'nested terms with other bucket on the outer dimension and a sparse inner field excludes the null group',
      columns: {
        col1: terms('host.keyword', {
          size: 2,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'desc',
          otherBucket: true,
        }),
        col2: terms(
          'memory',
          { size: 2, orderBy: { type: 'column', columnId: 'col3' }, orderDirection: 'desc' },
          { dataType: 'number' }
        ),
        col3: count(),
      },
      columnOrder: ['col1', 'col2', 'col3'],
      expected: {
        success: true,
        esql: `${logsFrom} | ${logsWhere} | WHERE host.keyword IS NOT NULL | EVAL key_host_keyword = CASE(host.keyword IN (${logsFrom} | ${logsWhere} | WHERE host.keyword IS NOT NULL | STATS rank_host_keyword = COUNT(*) BY host.keyword | SORT rank_host_keyword DESC, host.keyword ASC | LIMIT 2 | KEEP host.keyword), host.keyword, NULL) | INLINE STATS rank_host_keyword = COUNT(*) BY key_host_keyword | WHERE memory IS NOT NULL | STATS COUNT(*) BY rank_host_keyword, key_host_keyword, memory | SORT \`COUNT(*)\` DESC, memory ASC | LIMIT 2 BY key_host_keyword | EVAL named_host_keyword = CASE(key_host_keyword IS NULL, 0::LONG, 1::LONG) | SORT named_host_keyword DESC, rank_host_keyword DESC, key_host_keyword ASC, \`COUNT(*)\` DESC, memory ASC | EVAL host.keyword = COALESCE(TO_STRING(key_host_keyword), "Other"::KEYWORD) | DROP named_host_keyword, key_host_keyword, rank_host_keyword`,
        columnNames: ['COUNT(*)', 'memory', 'host.keyword'],
        expectedSourceIds: {
          'COUNT(*)': ['col3'],
          'host.keyword': ['col1'],
          memory: ['col2'],
        },
      },
    },
    // Other is the single remaining host, elastic-elastic-elastic.org, where `osx` and `win 7`
    // both have 90 documents at the size 3 cutoff; the key tie-break keeps `osx`, as DSL does.
    {
      group: 'top_n',
      dataset: logs,
      description: 'nested terms with other bucket on the outer dimension break inner ties by key',
      columns: {
        col1: terms('host.keyword', {
          size: 3,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'desc',
          otherBucket: true,
        }),
        col2: terms('machine.os.keyword', {
          size: 3,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'desc',
        }),
        col3: count(),
      },
      columnOrder: ['col1', 'col2', 'col3'],
      expected: {
        success: true,
        esql: `${logsFrom} | ${logsWhere} | WHERE host.keyword IS NOT NULL | EVAL key_host_keyword = CASE(host.keyword IN (${logsFrom} | ${logsWhere} | WHERE host.keyword IS NOT NULL | STATS rank_host_keyword = COUNT(*) BY host.keyword | SORT rank_host_keyword DESC, host.keyword ASC | LIMIT 3 | KEEP host.keyword), host.keyword, NULL) | INLINE STATS rank_host_keyword = COUNT(*) BY key_host_keyword | WHERE machine.os.keyword IS NOT NULL | STATS COUNT(*) BY rank_host_keyword, key_host_keyword, machine.os.keyword | SORT \`COUNT(*)\` DESC, machine.os.keyword ASC | LIMIT 3 BY key_host_keyword | EVAL named_host_keyword = CASE(key_host_keyword IS NULL, 0::LONG, 1::LONG) | SORT named_host_keyword DESC, rank_host_keyword DESC, key_host_keyword ASC, \`COUNT(*)\` DESC, machine.os.keyword ASC | EVAL host.keyword = COALESCE(TO_STRING(key_host_keyword), "Other"::KEYWORD) | DROP named_host_keyword, key_host_keyword, rank_host_keyword`,
        columnNames: ['COUNT(*)', 'machine.os.keyword', 'host.keyword'],
        expectedSourceIds: {
          'COUNT(*)': ['col3'],
          'host.keyword': ['col1'],
          'machine.os.keyword': ['col2'],
        },
        expectedLastRow: {
          'host.keyword': 'Other',
          'machine.os.keyword': 'osx',
          'COUNT(*)': 90,
        },
      },
    },
    {
      group: 'top_n',
      dataset: logs,
      description: 'nested terms with other bucket on the inner dimension is not convertible',
      columns: {
        col1: terms('machine.os.keyword', {
          size: 2,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'desc',
        }),
        col2: terms('host.keyword', {
          size: 3,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'desc',
          otherBucket: true,
        }),
        col3: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2', 'col3'],
      expected: {
        success: false,
        reason: 'terms_other_bucket_not_supported',
      },
    },
    // Both dimensions share one result column, so the Other key would replace the inner group
    // that DSL expands into the remaining values.
    {
      group: 'top_n',
      dataset: logs,
      description:
        'nested terms on the same field with other bucket on the outer dimension is not convertible',
      columns: {
        col1: terms('host.keyword', {
          size: 2,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'desc',
          otherBucket: true,
        }),
        col2: terms('host.keyword', {
          size: 3,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'desc',
        }),
        col3: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2', 'col3'],
      expected: {
        success: false,
        reason: 'terms_other_bucket_same_field_not_supported',
      },
    },
    // A multi-field inner dimension does not share the outer result column, so the blocker
    // reported is its own rather than the same-field Other one.
    {
      group: 'top_n',
      dataset: logs,
      description:
        'nested terms with other bucket on the outer dimension and a multi-field inner dimension on the same field reports multiple fields',
      columns: {
        col1: terms('host.keyword', {
          size: 2,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'desc',
          otherBucket: true,
        }),
        col2: terms('host.keyword', {
          size: 3,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'desc',
          secondaryFields: ['geo.dest'],
        }),
        col3: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2', 'col3'],
      expected: {
        success: false,
        reason: 'terms_multiple_fields_not_supported',
      },
    },
    // The nested Other path limits by the outer key only, so a bucket between the two Top
    // values would pick the inner top N across every date bucket instead of per date bucket.
    {
      group: 'top_n',
      dataset: logs,
      description:
        'nested terms with a date histogram between and other bucket on the outer dimension is not convertible',
      columns: {
        col1: terms('machine.os.keyword', {
          size: 2,
          orderBy: { type: 'column', columnId: 'col4' },
          orderDirection: 'desc',
          otherBucket: true,
        }),
        col2: dateHistogram('timestamp', { interval: '1d' }),
        col3: terms('host.keyword', {
          size: 3,
          orderBy: { type: 'column', columnId: 'col4' },
          orderDirection: 'desc',
        }),
        col4: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2', 'col3', 'col4'],
      expected: {
        success: false,
        reason: 'terms_other_bucket_not_supported',
      },
    },
    {
      group: 'top_n',
      dataset: logs,
      description: 'terms below a date histogram with other bucket is not convertible',
      columns: {
        col1: dateHistogram('timestamp', { interval: '1d' }),
        col2: terms('host.keyword', {
          size: 5,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'desc',
          otherBucket: true,
        }),
        col3: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2', 'col3'],
      expected: {
        success: false,
        reason: 'terms_other_bucket_not_supported',
      },
    },
    {
      group: 'top_n',
      dataset: logs,
      description:
        'terms above a date histogram with other bucket and missing values is not convertible',
      columns: {
        col1: terms('host.keyword', {
          size: 5,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'desc',
          otherBucket: true,
          missingBucket: true,
        }),
        col2: dateHistogram('timestamp', { interval: '1d' }),
        col3: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2', 'col3'],
      expected: {
        success: false,
        reason: 'terms_other_bucket_not_supported',
      },
    },
    // Top values above a date histogram with Other: the typed key from the single Top values shape
    // is the series, and the same remap keeps Other as one series that sorts last. The dataset
    // has 4 hosts, so size 2 groups two hosts into Other; the last row is Other on the last date
    // bucket (2023-06-15) and its value is the aggregate over every remaining document of that
    // bucket, not any single host's.
    {
      group: 'top_n',
      dataset: logs,
      description: 'terms above a date histogram with other bucket ranked by metric DESC',
      columns: {
        col1: terms('host.keyword', {
          size: 2,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'desc',
          otherBucket: true,
        }),
        col2: dateHistogram('timestamp', { interval: '1d' }),
        col3: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2', 'col3'],
      expected: {
        success: true,
        esql: `${logsFrom} | ${logsWhere} | WHERE host.keyword IS NOT NULL | EVAL key_host_keyword = CASE(host.keyword IN (${logsFrom} | ${logsWhere} | WHERE host.keyword IS NOT NULL | STATS rank_host_keyword = AVG(bytes) BY host.keyword | SORT rank_host_keyword DESC, host.keyword ASC | LIMIT 2 | KEEP host.keyword), host.keyword, NULL) | INLINE STATS rank_host_keyword = AVG(bytes) BY key_host_keyword | STATS AVG(bytes) BY rank_host_keyword, key_host_keyword, BUCKET(timestamp, 1 day) | EVAL named_host_keyword = CASE(key_host_keyword IS NULL, 0::LONG, 1::LONG) | SORT named_host_keyword DESC, rank_host_keyword DESC, key_host_keyword ASC, \`BUCKET(timestamp, 1 day)\` ASC | EVAL host.keyword = COALESCE(TO_STRING(key_host_keyword), "Other"::KEYWORD) | DROP named_host_keyword, key_host_keyword, rank_host_keyword | LIMIT 10000`,
        columnNames: ['AVG(bytes)', 'BUCKET(timestamp, 1 day)', 'host.keyword'],
        expectedSourceIds: {
          'AVG(bytes)': ['col3'],
          'host.keyword': ['col1'],
          'BUCKET(timestamp, 1 day)': ['col2'],
        },
        // Other is www.elastic.co and elastic-elastic-elastic.org: 74 documents, 359124 bytes.
        expectedLastRow: { 'host.keyword': 'Other', 'AVG(bytes)': 359124 / 74 },
      },
    },
    {
      group: 'top_n',
      dataset: logs,
      description: 'terms above a date histogram with other bucket ranked by metric ASC',
      columns: {
        col1: terms('host.keyword', {
          size: 2,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'asc',
          otherBucket: true,
        }),
        col2: dateHistogram('timestamp', { interval: '1d' }),
        col3: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2', 'col3'],
      expected: {
        success: true,
        esql: `${logsFrom} | ${logsWhere} | WHERE host.keyword IS NOT NULL | EVAL key_host_keyword = CASE(host.keyword IN (${logsFrom} | ${logsWhere} | WHERE host.keyword IS NOT NULL | STATS rank_host_keyword = AVG(bytes) BY host.keyword | SORT rank_host_keyword ASC, host.keyword ASC | LIMIT 2 | KEEP host.keyword), host.keyword, NULL) | INLINE STATS rank_host_keyword = AVG(bytes) BY key_host_keyword | STATS AVG(bytes) BY rank_host_keyword, key_host_keyword, BUCKET(timestamp, 1 day) | EVAL named_host_keyword = CASE(key_host_keyword IS NULL, 0::LONG, 1::LONG) | SORT named_host_keyword DESC, rank_host_keyword ASC, key_host_keyword ASC, \`BUCKET(timestamp, 1 day)\` ASC | EVAL host.keyword = COALESCE(TO_STRING(key_host_keyword), "Other"::KEYWORD) | DROP named_host_keyword, key_host_keyword, rank_host_keyword | LIMIT 10000`,
        columnNames: ['AVG(bytes)', 'BUCKET(timestamp, 1 day)', 'host.keyword'],
        expectedSourceIds: {
          'AVG(bytes)': ['col3'],
          'host.keyword': ['col1'],
          'BUCKET(timestamp, 1 day)': ['col2'],
        },
        // Other is artifacts.elastic.co and cdn.elastic-elastic-elastic.org: 131 documents,
        // 825173 bytes.
        expectedLastRow: { 'host.keyword': 'Other', 'AVG(bytes)': 825173 / 131 },
      },
    },
    {
      group: 'top_n',
      dataset: logs,
      description: 'terms above a date histogram (auto interval) with other bucket',
      columns: {
        col1: terms('host.keyword', {
          size: 2,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'desc',
          otherBucket: true,
        }),
        col2: dateHistogram('timestamp', { interval: 'auto' }),
        col3: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2', 'col3'],
      expected: {
        success: true,
        esql: `${logsFrom} | ${logsWhere} | WHERE host.keyword IS NOT NULL | EVAL key_host_keyword = CASE(host.keyword IN (${logsFrom} | ${logsWhere} | WHERE host.keyword IS NOT NULL | STATS rank_host_keyword = AVG(bytes) BY host.keyword | SORT rank_host_keyword DESC, host.keyword ASC | LIMIT 2 | KEEP host.keyword), host.keyword, NULL) | INLINE STATS rank_host_keyword = AVG(bytes) BY key_host_keyword | STATS AVG(bytes) BY rank_host_keyword, key_host_keyword, timestamp = BUCKET(timestamp, 100, ?_tstart, ?_tend) | EVAL named_host_keyword = CASE(key_host_keyword IS NULL, 0::LONG, 1::LONG) | SORT named_host_keyword DESC, rank_host_keyword DESC, key_host_keyword ASC, timestamp ASC | EVAL host.keyword = COALESCE(TO_STRING(key_host_keyword), "Other"::KEYWORD) | DROP named_host_keyword, key_host_keyword, rank_host_keyword | LIMIT 10000`,
        columnNames: ['AVG(bytes)', 'timestamp', 'host.keyword'],
        expectedSourceIds: {
          'AVG(bytes)': ['col3'],
          'host.keyword': ['col1'],
          timestamp: ['col2'],
        },
        // The auto bucket width depends on Elasticsearch, so only the label is pinned here.
        expectedLastRow: { 'host.keyword': 'Other' },
      },
    },
    {
      group: 'top_n',
      dataset: logs,
      description: 'terms above a date histogram with other bucket ranked alphabetically DESC',
      columns: {
        col1: terms('host.keyword', {
          size: 2,
          orderBy: { type: 'alphabetical' },
          orderDirection: 'desc',
          otherBucket: true,
        }),
        col2: dateHistogram('timestamp', { interval: '1d' }),
        col3: count(),
      },
      columnOrder: ['col1', 'col2', 'col3'],
      expected: {
        success: true,
        esql: `${logsFrom} | ${logsWhere} | WHERE host.keyword IS NOT NULL | EVAL key_host_keyword = CASE(host.keyword IN (${logsFrom} | ${logsWhere} | WHERE host.keyword IS NOT NULL | STATS COUNT(*) BY host.keyword | SORT host.keyword DESC | LIMIT 2 | KEEP host.keyword), host.keyword, NULL) | STATS COUNT(*) BY key_host_keyword, BUCKET(timestamp, 1 day) | EVAL named_host_keyword = CASE(key_host_keyword IS NULL, 0::LONG, 1::LONG) | SORT named_host_keyword DESC, key_host_keyword DESC, \`BUCKET(timestamp, 1 day)\` ASC | EVAL host.keyword = COALESCE(TO_STRING(key_host_keyword), "Other"::KEYWORD) | DROP named_host_keyword, key_host_keyword | LIMIT 10000`,
        columnNames: ['COUNT(*)', 'BUCKET(timestamp, 1 day)', 'host.keyword'],
        expectedSourceIds: {
          'COUNT(*)': ['col3'],
          'host.keyword': ['col1'],
          'BUCKET(timestamp, 1 day)': ['col2'],
        },
        // Other is artifacts.elastic.co and cdn.elastic-elastic-elastic.org.
        expectedLastRow: { 'host.keyword': 'Other', 'COUNT(*)': 131 },
      },
    },
    // Top values above a date histogram: rank the top N globally, then plot those series over
    // time (`IN (subquery)` + optional INLINE STATS rank; no LIMIT n / LIMIT n BY).
    {
      group: 'top_n',
      dataset: logs,
      description: 'terms above a date histogram (fixed interval) ranked by metric DESC',
      columns: {
        col1: terms('host.keyword', {
          size: 5,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'desc',
        }),
        col2: dateHistogram('timestamp', { interval: '1d' }),
        col3: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2', 'col3'],
      expected: {
        success: true,
        esql: `${logsFrom} | ${logsWhere} | ${outerTopNFilter({
          field: 'host.keyword',
          score: 'rank_host_keyword = AVG(bytes)',
          sort: 'rank_host_keyword DESC, host.keyword ASC',
          size: 5,
        })} | INLINE STATS rank_host_keyword = AVG(bytes) BY host.keyword | STATS AVG(bytes) BY rank_host_keyword, host.keyword, BUCKET(timestamp, 1 day) | SORT rank_host_keyword DESC, host.keyword ASC, \`BUCKET(timestamp, 1 day)\` ASC | DROP rank_host_keyword | LIMIT 10000`,
        columnNames: ['AVG(bytes)', 'host.keyword', 'BUCKET(timestamp, 1 day)'],
        expectedSourceIds: {
          'AVG(bytes)': ['col3'],
          'host.keyword': ['col1'],
          'BUCKET(timestamp, 1 day)': ['col2'],
        },
      },
    },
    {
      group: 'top_n',
      dataset: logs,
      description: 'terms above a date histogram (fixed interval) ranked by metric ASC',
      columns: {
        col1: terms('host.keyword', {
          size: 3,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'asc',
        }),
        col2: dateHistogram('timestamp', { interval: '1d' }),
        col3: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2', 'col3'],
      expected: {
        success: true,
        esql: `${logsFrom} | ${logsWhere} | ${outerTopNFilter({
          field: 'host.keyword',
          score: 'rank_host_keyword = AVG(bytes)',
          sort: 'rank_host_keyword ASC, host.keyword ASC',
          size: 3,
        })} | INLINE STATS rank_host_keyword = AVG(bytes) BY host.keyword | STATS AVG(bytes) BY rank_host_keyword, host.keyword, BUCKET(timestamp, 1 day) | SORT rank_host_keyword ASC, host.keyword ASC, \`BUCKET(timestamp, 1 day)\` ASC | DROP rank_host_keyword | LIMIT 10000`,
        columnNames: ['AVG(bytes)', 'host.keyword', 'BUCKET(timestamp, 1 day)'],
        expectedSourceIds: {
          'AVG(bytes)': ['col3'],
          'host.keyword': ['col1'],
          'BUCKET(timestamp, 1 day)': ['col2'],
        },
      },
    },
    {
      group: 'top_n',
      dataset: logs,
      description: 'terms above a date histogram (auto interval) ranked by metric',
      columns: {
        col1: terms('host.keyword', {
          size: 4,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'desc',
        }),
        col2: dateHistogram('timestamp', { interval: 'auto' }),
        col3: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2', 'col3'],
      expected: {
        success: true,
        esql: `${logsFrom} | ${logsWhere} | ${outerTopNFilter({
          field: 'host.keyword',
          score: 'rank_host_keyword = AVG(bytes)',
          sort: 'rank_host_keyword DESC, host.keyword ASC',
          size: 4,
        })} | INLINE STATS rank_host_keyword = AVG(bytes) BY host.keyword | STATS AVG(bytes) BY rank_host_keyword, host.keyword, timestamp = BUCKET(timestamp, 100, ?_tstart, ?_tend) | SORT rank_host_keyword DESC, host.keyword ASC, timestamp ASC | DROP rank_host_keyword | LIMIT 10000`,
        columnNames: ['AVG(bytes)', 'host.keyword', 'timestamp'],
        expectedSourceIds: {
          'AVG(bytes)': ['col3'],
          'host.keyword': ['col1'],
          timestamp: ['col2'],
        },
      },
    },
    {
      group: 'top_n',
      dataset: logs,
      description: 'terms above a date histogram ranked alphabetically DESC',
      columns: {
        col1: terms('host.keyword', {
          size: 5,
          orderBy: { type: 'alphabetical' },
          orderDirection: 'desc',
        }),
        col2: dateHistogram('timestamp', { interval: '1d' }),
        col3: count(),
      },
      columnOrder: ['col1', 'col2', 'col3'],
      expected: {
        success: true,
        esql: `${logsFrom} | ${logsWhere} | ${outerTopNFilter({
          field: 'host.keyword',
          score: 'COUNT(*)',
          sort: 'host.keyword DESC',
          size: 5,
        })} | STATS COUNT(*) BY host.keyword, BUCKET(timestamp, 1 day) | SORT host.keyword DESC, \`BUCKET(timestamp, 1 day)\` ASC | LIMIT 10000`,
        columnNames: ['COUNT(*)', 'host.keyword', 'BUCKET(timestamp, 1 day)'],
        expectedSourceIds: {
          'COUNT(*)': ['col3'],
          'host.keyword': ['col1'],
          'BUCKET(timestamp, 1 day)': ['col2'],
        },
      },
    },
    {
      group: 'top_n',
      dataset: logs,
      description: 'terms above a date histogram ranked alphabetically ASC',
      columns: {
        col1: terms('host.keyword', {
          size: 4,
          orderBy: { type: 'alphabetical' },
          orderDirection: 'asc',
        }),
        col2: dateHistogram('timestamp', { interval: '1d' }),
        col3: count(),
      },
      columnOrder: ['col1', 'col2', 'col3'],
      expected: {
        success: true,
        esql: `${logsFrom} | ${logsWhere} | ${outerTopNFilter({
          field: 'host.keyword',
          score: 'COUNT(*)',
          sort: 'host.keyword ASC',
          size: 4,
        })} | STATS COUNT(*) BY host.keyword, BUCKET(timestamp, 1 day) | SORT host.keyword ASC, \`BUCKET(timestamp, 1 day)\` ASC | LIMIT 10000`,
        columnNames: ['COUNT(*)', 'host.keyword', 'BUCKET(timestamp, 1 day)'],
        expectedSourceIds: {
          'COUNT(*)': ['col3'],
          'host.keyword': ['col1'],
          'BUCKET(timestamp, 1 day)': ['col2'],
        },
      },
    },
    {
      group: 'top_n',
      dataset: logs,
      description: 'terms above a date histogram uses the metric column role in STATS only',
      columns: {
        col1: terms('host.keyword', {
          size: 5,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'desc',
        }),
        col2: dateHistogram('timestamp', { interval: '1d' }),
        col3: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2', 'col3'],
      columnRoles: { col3: 'avg_bytes' },
      expected: {
        success: true,
        esql: `${logsFrom} | ${logsWhere} | ${outerTopNFilter({
          field: 'host.keyword',
          score: 'rank_host_keyword = AVG(bytes)',
          sort: 'rank_host_keyword DESC, host.keyword ASC',
          size: 5,
        })} | INLINE STATS rank_host_keyword = AVG(bytes) BY host.keyword | STATS avg_bytes = AVG(bytes) BY rank_host_keyword, host.keyword, BUCKET(timestamp, 1 day) | SORT rank_host_keyword DESC, host.keyword ASC, \`BUCKET(timestamp, 1 day)\` ASC | DROP rank_host_keyword | LIMIT 10000`,
        columnNames: ['avg_bytes', 'host.keyword', 'BUCKET(timestamp, 1 day)'],
        expectedSourceIds: {
          avg_bytes: ['col3'],
          'host.keyword': ['col1'],
          'BUCKET(timestamp, 1 day)': ['col2'],
        },
      },
    },
    {
      group: 'top_n',
      dataset: logs,
      description: 'terms above a date histogram ranked by a KQL-filtered metric',
      columns: {
        col1: terms('host.keyword', {
          size: 5,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'desc',
        }),
        col2: dateHistogram('timestamp', { interval: '1d' }),
        col3: count({ filter: { language: 'kuery', query: 'bytes > 1000' } }),
      },
      columnOrder: ['col1', 'col2', 'col3'],
      expected: {
        success: true,
        esql: `${logsFrom} | ${logsWhere} | ${outerTopNFilter({
          field: 'host.keyword',
          score: 'rank_host_keyword = COUNT(*) WHERE KQL("bytes > 1000")',
          sort: 'rank_host_keyword DESC, host.keyword ASC',
          size: 5,
        })} | INLINE STATS rank_host_keyword = COUNT(*) WHERE KQL("bytes > 1000") BY host.keyword | STATS COUNT(*) WHERE KQL("bytes > 1000") BY rank_host_keyword, host.keyword, BUCKET(timestamp, 1 day) | SORT rank_host_keyword DESC, host.keyword ASC, \`BUCKET(timestamp, 1 day)\` ASC | DROP rank_host_keyword | LIMIT 10000`,
        columnNames: [
          'COUNT(*) WHERE KQL("bytes > 1000")',
          'host.keyword',
          'BUCKET(timestamp, 1 day)',
        ],
        expectedSourceIds: {
          'COUNT(*) WHERE KQL("bytes > 1000")': ['col3'],
          'host.keyword': ['col1'],
          'BUCKET(timestamp, 1 day)': ['col2'],
        },
      },
    },
    {
      group: 'top_n',
      dataset: ecommerceWithoutTimeField,
      description: 'terms above a date histogram without a time field omits WHERE in the subquery',
      skipApiExecution: true,
      columns: {
        col1: terms('category.keyword', {
          size: 3,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'desc',
        }),
        col2: dateHistogram('order_date', { interval: '1d' }),
        col3: count(),
      },
      columnOrder: ['col1', 'col2', 'col3'],
      expected: {
        success: true,
        esql: `${ecommerceFrom} | ${outerTopNFilter({
          field: 'category.keyword',
          score: 'rank_category_keyword = COUNT(*)',
          sort: 'rank_category_keyword DESC, category.keyword ASC',
          size: 3,
          from: ecommerceFrom,
          where: null,
        })} | INLINE STATS rank_category_keyword = COUNT(*) BY category.keyword | STATS COUNT(*) BY rank_category_keyword, category.keyword, BUCKET(order_date, 1 day) | SORT rank_category_keyword DESC, category.keyword ASC, \`BUCKET(order_date, 1 day)\` ASC | DROP rank_category_keyword | LIMIT 10000`,
        columnNames: ['COUNT(*)', 'category.keyword', 'BUCKET(order_date, 1 day)'],
        expectedSourceIds: {
          'COUNT(*)': ['col3'],
          'category.keyword': ['col1'],
          'BUCKET(order_date, 1 day)': ['col2'],
        },
      },
    },
    // A date histogram above Top values ranks the top N per time bucket, which is the
    // inner-terms `LIMIT n BY` path with the bucket as the group. The bucket output name is
    // an expression for fixed intervals, so LIMIT BY and SORT quote it as one identifier.
    {
      group: 'top_n',
      dataset: logs,
      description: 'date histogram (fixed interval) above terms ranked by metric',
      columns: {
        col1: dateHistogram('timestamp', { interval: '1d' }),
        col2: terms('host.keyword', {
          size: 5,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'desc',
        }),
        col3: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2', 'col3'],
      expected: {
        success: true,
        esql: `${logsFrom} | ${logsWhere} | WHERE host.keyword IS NOT NULL | STATS AVG(bytes) BY BUCKET(timestamp, 1 day), host.keyword | SORT \`AVG(bytes)\` DESC, host.keyword ASC | LIMIT 5 BY \`BUCKET(timestamp, 1 day)\` | SORT \`BUCKET(timestamp, 1 day)\` ASC, \`AVG(bytes)\` DESC, host.keyword ASC | LIMIT 10000`,
        columnNames: ['AVG(bytes)', 'BUCKET(timestamp, 1 day)', 'host.keyword'],
        expectedSourceIds: {
          'AVG(bytes)': ['col3'],
          'BUCKET(timestamp, 1 day)': ['col1'],
          'host.keyword': ['col2'],
        },
      },
    },
    {
      group: 'top_n',
      dataset: logs,
      description: 'date histogram (auto interval) above terms ranked alphabetically',
      columns: {
        col1: dateHistogram('timestamp', { interval: 'auto' }),
        col2: terms('host.keyword', {
          size: 4,
          orderBy: { type: 'alphabetical' },
          orderDirection: 'desc',
        }),
        col3: count(),
      },
      columnOrder: ['col1', 'col2', 'col3'],
      expected: {
        success: true,
        // The auto-interval bucket is aliased to its source field, so it needs no quoting.
        esql: `${logsFrom} | ${logsWhere} | WHERE host.keyword IS NOT NULL | STATS COUNT(*) BY timestamp = BUCKET(timestamp, 100, ?_tstart, ?_tend), host.keyword | SORT host.keyword DESC | LIMIT 4 BY timestamp | SORT timestamp ASC, host.keyword DESC | LIMIT 10000`,
        columnNames: ['COUNT(*)', 'timestamp', 'host.keyword'],
        expectedSourceIds: {
          'COUNT(*)': ['col3'],
          timestamp: ['col1'],
          'host.keyword': ['col2'],
        },
      },
    },
    {
      group: 'top_n',
      dataset: logs,
      description:
        'terms above a date histogram above terms keeps the top N per outer value and bucket',
      columns: {
        col1: terms('geo.src', {
          size: 5,
          orderBy: { type: 'column', columnId: 'col4' },
          orderDirection: 'desc',
        }),
        col2: dateHistogram('timestamp', { interval: '1d' }),
        col3: terms('host.keyword', {
          size: 3,
          orderBy: { type: 'column', columnId: 'col4' },
          orderDirection: 'desc',
        }),
        col4: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2', 'col3', 'col4'],
      expected: {
        success: true,
        esql: `${logsFrom} | ${logsWhere} | ${outerTopNFilter({
          field: 'geo.src',
          score: 'rank_geo_src = AVG(bytes)',
          sort: 'rank_geo_src DESC, geo.src ASC',
          size: 5,
        })} | INLINE STATS rank_geo_src = AVG(bytes) BY geo.src | WHERE host.keyword IS NOT NULL | STATS AVG(bytes) BY rank_geo_src, geo.src, BUCKET(timestamp, 1 day), host.keyword | SORT \`AVG(bytes)\` DESC, host.keyword ASC | LIMIT 3 BY geo.src, \`BUCKET(timestamp, 1 day)\` | SORT rank_geo_src DESC, geo.src ASC, \`BUCKET(timestamp, 1 day)\` ASC, \`AVG(bytes)\` DESC, host.keyword ASC | DROP rank_geo_src | LIMIT 10000`,
        columnNames: ['AVG(bytes)', 'geo.src', 'BUCKET(timestamp, 1 day)', 'host.keyword'],
        expectedSourceIds: {
          'AVG(bytes)': ['col4'],
          'geo.src': ['col1'],
          'BUCKET(timestamp, 1 day)': ['col2'],
          'host.keyword': ['col3'],
        },
      },
    },
    {
      group: 'top_n',
      dataset: logs,
      description: 'date histogram above two terms dimensions is not convertible',
      columns: {
        col1: dateHistogram('timestamp', { interval: '1d' }),
        col2: terms('geo.src', {}),
        col3: terms('host.keyword', {}),
        col4: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2', 'col3', 'col4'],
      expected: {
        success: false,
        reason: 'terms_date_histogram_not_supported',
      },
    },
    {
      group: 'top_n',
      dataset: logs,
      description: 'two terms dimensions above a date histogram is not convertible',
      columns: {
        col1: terms('geo.src', {}),
        col2: terms('host.keyword', {}),
        col3: dateHistogram('timestamp', { interval: '1d' }),
        col4: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2', 'col3', 'col4'],
      expected: {
        success: false,
        reason: 'terms_date_histogram_not_supported',
      },
    },
    {
      group: 'top_n',
      dataset: logs,
      description:
        'single terms with accuracy mode and other bucket reports accuracy (Other is supported)',
      columns: {
        col1: terms('host.keyword', { accuracyMode: true, otherBucket: true }),
        col2: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2'],
      expected: {
        success: false,
        reason: 'terms_accuracy_mode_not_supported',
      },
    },
    {
      group: 'top_n',
      dataset: logs,
      description: 'three terms dimensions are not convertible',
      columns: {
        col1: terms('geo.src', {}),
        col2: terms('geo.dest', {}),
        col3: terms('host.keyword', {}),
        col4: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2', 'col3', 'col4'],
      expected: {
        success: false,
        reason: 'terms_multi_level_not_supported',
      },
    },
    // Multi-terms parity has three parts: the outer dimension keeps only its top values,
    // `LIMIT n BY` keeps the inner top values per outer value, and a second SORT applies the
    // outer ordering that the leading SORT cannot express because `LIMIT BY` consumes it.
    // A metric-ranked outer dimension is ordered by its metric per outer value: INLINE STATS
    // computes it as a `rank_<field>` column for the second SORT, and DROP removes it after.
    {
      group: 'top_n',
      dataset: logs,
      description: 'two terms both ranked by metric DESC',
      columns: {
        col1: terms('geo.src', {
          size: 5,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'desc',
        }),
        col2: terms('host.keyword', {
          size: 3,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'desc',
        }),
        col3: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2', 'col3'],
      expected: {
        success: true,
        esql: `${logsFrom} | ${logsWhere} | ${outerTopNFilter({
          field: 'geo.src',
          score: 'rank_geo_src = AVG(bytes)',
          sort: 'rank_geo_src DESC, geo.src ASC',
          size: 5,
        })} | INLINE STATS rank_geo_src = AVG(bytes) BY geo.src | WHERE host.keyword IS NOT NULL | STATS AVG(bytes) BY rank_geo_src, geo.src, host.keyword | SORT \`AVG(bytes)\` DESC, host.keyword ASC | LIMIT 3 BY geo.src | SORT rank_geo_src DESC, geo.src ASC, \`AVG(bytes)\` DESC, host.keyword ASC | DROP rank_geo_src`,
        columnNames: ['AVG(bytes)', 'geo.src', 'host.keyword'],
        expectedSourceIds: {
          'AVG(bytes)': ['col3'],
          'geo.src': ['col1'],
          'host.keyword': ['col2'],
        },
      },
    },
    // Two Top values on the same field collapse into one result column that both Lens columns
    // read from, so the inner `LIMIT n BY` sees one row per outer value, as DSL does.
    {
      group: 'top_n',
      dataset: logs,
      description: 'two terms on the same field without other bucket',
      columns: {
        col1: terms('host.keyword', {
          size: 2,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'desc',
        }),
        col2: terms('host.keyword', {
          size: 3,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'desc',
        }),
        col3: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2', 'col3'],
      expected: {
        success: true,
        esql: `${logsFrom} | ${logsWhere} | ${outerTopNFilter({
          field: 'host.keyword',
          score: 'rank_host_keyword = AVG(bytes)',
          sort: 'rank_host_keyword DESC, host.keyword ASC',
          size: 2,
        })} | INLINE STATS rank_host_keyword = AVG(bytes) BY host.keyword | WHERE host.keyword IS NOT NULL | STATS AVG(bytes) BY rank_host_keyword, host.keyword | SORT \`AVG(bytes)\` DESC, host.keyword ASC | LIMIT 3 BY host.keyword | SORT rank_host_keyword DESC, host.keyword ASC, \`AVG(bytes)\` DESC | DROP rank_host_keyword`,
        columnNames: ['AVG(bytes)', 'host.keyword'],
        expectedSourceIds: {
          'AVG(bytes)': ['col3'],
          'host.keyword': ['col1', 'col2'],
        },
        // One row per outer host; the second of the top 2 is cdn.elastic-elastic-elastic.org:
        // 2255 documents, 12602429 bytes.
        expectedLastRow: {
          'host.keyword': 'cdn.elastic-elastic-elastic.org',
          'AVG(bytes)': 12602429 / 2255,
        },
      },
    },
    // The inner null filter runs after the outer rank, so documents without `memory` still count
    // towards the outer top N, while no null `memory` row takes an inner slot. Outer size is 4
    // because only elastic-elastic-elastic.org has `memory` in this archive; size 2 (the two
    // busiest hosts) yields an empty result after the inner null filter.
    {
      group: 'top_n',
      dataset: logs,
      description: 'two terms with a sparse inner field exclude the inner null group',
      columns: {
        col1: terms('host.keyword', {
          size: 4,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'desc',
        }),
        col2: terms(
          'memory',
          { size: 2, orderBy: { type: 'column', columnId: 'col3' }, orderDirection: 'desc' },
          { dataType: 'number' }
        ),
        col3: count(),
      },
      columnOrder: ['col1', 'col2', 'col3'],
      expected: {
        success: true,
        esql: `${logsFrom} | ${logsWhere} | ${outerTopNFilter({
          field: 'host.keyword',
          score: 'rank_host_keyword = COUNT(*)',
          sort: 'rank_host_keyword DESC, host.keyword ASC',
          size: 4,
        })} | INLINE STATS rank_host_keyword = COUNT(*) BY host.keyword | WHERE memory IS NOT NULL | STATS COUNT(*) BY rank_host_keyword, host.keyword, memory | SORT \`COUNT(*)\` DESC, memory ASC | LIMIT 2 BY host.keyword | SORT rank_host_keyword DESC, host.keyword ASC, \`COUNT(*)\` DESC, memory ASC | DROP rank_host_keyword`,
        columnNames: ['COUNT(*)', 'host.keyword', 'memory'],
        expectedSourceIds: {
          'COUNT(*)': ['col3'],
          'host.keyword': ['col1'],
          memory: ['col2'],
        },
        expectedLastRow: {
          'host.keyword': 'elastic-elastic-elastic.org',
          memory: 0,
          'COUNT(*)': 12,
        },
      },
    },
    {
      group: 'top_n',
      dataset: logs,
      description: 'two terms both ranked by count DESC',
      columns: {
        col1: terms('agent.keyword', {
          size: 9,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'desc',
        }),
        col2: terms('host.keyword', {
          size: 9,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'desc',
        }),
        col3: count(),
      },
      columnOrder: ['col1', 'col2', 'col3'],
      expected: {
        success: true,
        esql: `${logsFrom} | ${logsWhere} | ${outerTopNFilter({
          field: 'agent.keyword',
          score: 'rank_agent_keyword = COUNT(*)',
          sort: 'rank_agent_keyword DESC, agent.keyword ASC',
          size: 9,
        })} | INLINE STATS rank_agent_keyword = COUNT(*) BY agent.keyword | WHERE host.keyword IS NOT NULL | STATS COUNT(*) BY rank_agent_keyword, agent.keyword, host.keyword | SORT \`COUNT(*)\` DESC, host.keyword ASC | LIMIT 9 BY agent.keyword | SORT rank_agent_keyword DESC, agent.keyword ASC, \`COUNT(*)\` DESC, host.keyword ASC | DROP rank_agent_keyword`,
        columnNames: ['COUNT(*)', 'agent.keyword', 'host.keyword'],
        expectedSourceIds: {
          'COUNT(*)': ['col3'],
          'agent.keyword': ['col1'],
          'host.keyword': ['col2'],
        },
      },
    },
    // Metric ties break by the term key in ascending order, as DSL terms do. In the last outer
    // group, elastic-elastic-elastic.org, `osx` and `win 7` both have 90 documents at the size 3
    // cutoff; the key tie-break keeps `osx`.
    {
      group: 'top_n',
      dataset: logs,
      description: 'two terms ranked by count break inner ties by key',
      columns: {
        col1: terms('host.keyword', {
          size: 4,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'desc',
        }),
        col2: terms('machine.os.keyword', {
          size: 3,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'desc',
        }),
        col3: count(),
      },
      columnOrder: ['col1', 'col2', 'col3'],
      expected: {
        success: true,
        esql: `${logsFrom} | ${logsWhere} | ${outerTopNFilter({
          field: 'host.keyword',
          score: 'rank_host_keyword = COUNT(*)',
          sort: 'rank_host_keyword DESC, host.keyword ASC',
          size: 4,
        })} | INLINE STATS rank_host_keyword = COUNT(*) BY host.keyword | WHERE machine.os.keyword IS NOT NULL | STATS COUNT(*) BY rank_host_keyword, host.keyword, machine.os.keyword | SORT \`COUNT(*)\` DESC, machine.os.keyword ASC | LIMIT 3 BY host.keyword | SORT rank_host_keyword DESC, host.keyword ASC, \`COUNT(*)\` DESC, machine.os.keyword ASC | DROP rank_host_keyword`,
        columnNames: ['COUNT(*)', 'host.keyword', 'machine.os.keyword'],
        expectedSourceIds: {
          'COUNT(*)': ['col3'],
          'host.keyword': ['col1'],
          'machine.os.keyword': ['col2'],
        },
        expectedLastRow: {
          'host.keyword': 'elastic-elastic-elastic.org',
          'machine.os.keyword': 'osx',
          'COUNT(*)': 90,
        },
      },
    },
    {
      group: 'top_n',
      dataset: logs,
      description: 'outer ranked by a different metric than the inner dimension',
      columns: {
        col1: terms('geo.src', {
          size: 5,
          orderBy: { type: 'column', columnId: 'col4' },
          orderDirection: 'desc',
        }),
        col2: terms('host.keyword', {
          size: 3,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'desc',
        }),
        col3: metric('average', 'bytes'),
        col4: count(),
      },
      columnOrder: ['col1', 'col2', 'col3', 'col4'],
      expected: {
        success: true,
        esql: `${logsFrom} | ${logsWhere} | ${outerTopNFilter({
          field: 'geo.src',
          score: 'rank_geo_src = COUNT(*)',
          sort: 'rank_geo_src DESC, geo.src ASC',
          size: 5,
        })} | INLINE STATS rank_geo_src = COUNT(*) BY geo.src | WHERE host.keyword IS NOT NULL | STATS AVG(bytes), COUNT(*) BY rank_geo_src, geo.src, host.keyword | SORT \`AVG(bytes)\` DESC, host.keyword ASC | LIMIT 3 BY geo.src | SORT rank_geo_src DESC, geo.src ASC, \`AVG(bytes)\` DESC, host.keyword ASC | DROP rank_geo_src`,
        columnNames: ['AVG(bytes)', 'COUNT(*)', 'geo.src', 'host.keyword'],
        expectedSourceIds: {
          'AVG(bytes)': ['col3'],
          'COUNT(*)': ['col4'],
          'geo.src': ['col1'],
          'host.keyword': ['col2'],
        },
      },
    },
    {
      group: 'top_n',
      dataset: logs,
      description: 'outer ranked by a KQL-filtered metric keeps the filter in the rank',
      columns: {
        col1: terms('geo.src', {
          size: 5,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'desc',
        }),
        col2: terms('host.keyword', {
          size: 3,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'desc',
        }),
        col3: count({ filter: { language: 'kuery', query: 'bytes > 1000' } }),
      },
      columnOrder: ['col1', 'col2', 'col3'],
      expected: {
        success: true,
        esql: `${logsFrom} | ${logsWhere} | ${outerTopNFilter({
          field: 'geo.src',
          score: 'rank_geo_src = COUNT(*) WHERE KQL("bytes > 1000")',
          sort: 'rank_geo_src DESC, geo.src ASC',
          size: 5,
        })} | INLINE STATS rank_geo_src = COUNT(*) WHERE KQL("bytes > 1000") BY geo.src | WHERE host.keyword IS NOT NULL | STATS COUNT(*) WHERE KQL("bytes > 1000") BY rank_geo_src, geo.src, host.keyword | SORT \`COUNT(*) WHERE KQL("bytes > 1000")\` DESC, host.keyword ASC | LIMIT 3 BY geo.src | SORT rank_geo_src DESC, geo.src ASC, \`COUNT(*) WHERE KQL("bytes > 1000")\` DESC, host.keyword ASC | DROP rank_geo_src`,
        columnNames: ['COUNT(*) WHERE KQL("bytes > 1000")', 'geo.src', 'host.keyword'],
        expectedSourceIds: {
          'COUNT(*) WHERE KQL("bytes > 1000")': ['col3'],
          'geo.src': ['col1'],
          'host.keyword': ['col2'],
        },
      },
    },
    {
      group: 'top_n',
      dataset: logs,
      description: 'outer rank uses its own alias when the metric has a column role',
      columns: {
        col1: terms('geo.src', {
          size: 5,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'desc',
        }),
        col2: terms('host.keyword', {
          size: 3,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'desc',
        }),
        col3: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2', 'col3'],
      columnRoles: { col3: 'avg_bytes' },
      expected: {
        success: true,
        esql: `${logsFrom} | ${logsWhere} | ${outerTopNFilter({
          field: 'geo.src',
          score: 'rank_geo_src = AVG(bytes)',
          sort: 'rank_geo_src DESC, geo.src ASC',
          size: 5,
        })} | INLINE STATS rank_geo_src = AVG(bytes) BY geo.src | WHERE host.keyword IS NOT NULL | STATS avg_bytes = AVG(bytes) BY rank_geo_src, geo.src, host.keyword | SORT avg_bytes DESC, host.keyword ASC | LIMIT 3 BY geo.src | SORT rank_geo_src DESC, geo.src ASC, avg_bytes DESC, host.keyword ASC | DROP rank_geo_src`,
        columnNames: ['avg_bytes', 'geo.src', 'host.keyword'],
        expectedSourceIds: {
          avg_bytes: ['col3'],
          'geo.src': ['col1'],
          'host.keyword': ['col2'],
        },
      },
    },
    {
      group: 'top_n',
      dataset: logs,
      description: 'outer alphabetical, inner metric',
      columns: {
        col1: terms('geo.src', {
          size: 5,
          orderBy: { type: 'alphabetical' },
          orderDirection: 'asc',
        }),
        col2: terms('host.keyword', {
          size: 3,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'desc',
        }),
        col3: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2', 'col3'],
      expected: {
        success: true,
        esql: `${logsFrom} | ${logsWhere} | ${outerTopNFilter({
          field: 'geo.src',
          score: 'COUNT(*)',
          sort: 'geo.src ASC',
          size: 5,
        })} | WHERE host.keyword IS NOT NULL | STATS AVG(bytes) BY geo.src, host.keyword | SORT \`AVG(bytes)\` DESC, host.keyword ASC | LIMIT 3 BY geo.src | SORT geo.src ASC, \`AVG(bytes)\` DESC, host.keyword ASC`,
        columnNames: ['AVG(bytes)', 'geo.src', 'host.keyword'],
        expectedSourceIds: {
          'AVG(bytes)': ['col3'],
          'geo.src': ['col1'],
          'host.keyword': ['col2'],
        },
      },
    },
    {
      group: 'top_n',
      dataset: logs,
      description: 'both dimensions alphabetical',
      columns: {
        col1: terms('geo.src', {
          orderBy: { type: 'alphabetical' },
          orderDirection: 'asc',
        }),
        col2: terms('host.keyword', {
          size: 4,
          orderBy: { type: 'alphabetical' },
          orderDirection: 'desc',
        }),
        col3: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2', 'col3'],
      expected: {
        success: true,
        esql: `${logsFrom} | ${logsWhere} | ${outerTopNFilter({
          field: 'geo.src',
          score: 'COUNT(*)',
          sort: 'geo.src ASC',
          size: 5,
        })} | WHERE host.keyword IS NOT NULL | STATS AVG(bytes) BY geo.src, host.keyword | SORT host.keyword DESC | LIMIT 4 BY geo.src | SORT geo.src ASC, host.keyword DESC`,
        columnNames: ['AVG(bytes)', 'geo.src', 'host.keyword'],
        expectedSourceIds: {
          'AVG(bytes)': ['col3'],
          'geo.src': ['col1'],
          'host.keyword': ['col2'],
        },
      },
    },
    {
      group: 'top_n',
      dataset: logs,
      description: 'both dimensions ranked by the same metric in opposite directions',
      columns: {
        col1: terms('geo.src', {
          size: 5,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'asc',
        }),
        col2: terms('host.keyword', {
          size: 3,
          orderBy: { type: 'column', columnId: 'col3' },
          orderDirection: 'desc',
        }),
        col3: metric('average', 'bytes'),
      },
      columnOrder: ['col1', 'col2', 'col3'],
      expected: {
        success: true,
        esql: `${logsFrom} | ${logsWhere} | ${outerTopNFilter({
          field: 'geo.src',
          score: 'rank_geo_src = AVG(bytes)',
          sort: 'rank_geo_src ASC, geo.src ASC',
          size: 5,
        })} | INLINE STATS rank_geo_src = AVG(bytes) BY geo.src | WHERE host.keyword IS NOT NULL | STATS AVG(bytes) BY rank_geo_src, geo.src, host.keyword | SORT \`AVG(bytes)\` DESC, host.keyword ASC | LIMIT 3 BY geo.src | SORT rank_geo_src ASC, geo.src ASC, \`AVG(bytes)\` DESC, host.keyword ASC | DROP rank_geo_src`,
        columnNames: ['AVG(bytes)', 'geo.src', 'host.keyword'],
        expectedSourceIds: {
          'AVG(bytes)': ['col3'],
          'geo.src': ['col1'],
          'host.keyword': ['col2'],
        },
      },
    },
  ];
};
