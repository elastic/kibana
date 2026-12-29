/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Parser, isColumn } from '@elastic/esql';
import type { ESQLAstItem } from '@elastic/esql/types';
import {
  injectMetadataId,
  injectMetadataColumns,
  ESQL_SOURCE_METADATA_COLUMNS,
} from './inject_metadata_id';

const columnNamesOf = (args: ESQLAstItem[]): string[] =>
  args.flatMap((arg) => (isColumn(arg) ? [arg.name] : []));

/** Parses the printed query back and returns the column names of each KEEP, in order. */
const keepColumnsOf = (query: string): string[][] => {
  const { root, errors } = Parser.parse(query);
  expect(errors).toEqual([]);
  return root.commands.filter((cmd) => cmd.name === 'keep').map((cmd) => columnNamesOf(cmd.args));
};

const metadataOf = (query: string): string[] => {
  const { root } = Parser.parse(query);
  const from = root.commands.find((cmd) => cmd.name === 'from');
  for (const arg of from?.args ?? []) {
    if (!Array.isArray(arg) && arg.type === 'option' && arg.name === 'metadata') {
      return columnNamesOf(arg.args);
    }
  }
  return [];
};

describe('injectMetadataId', () => {
  describe('METADATA _id injection into FROM', () => {
    it('injects METADATA _id when FROM has no metadata', () => {
      expect(injectMetadataId('FROM logs*')).toBe('FROM logs* METADATA _id');
    });

    it('preserves query when METADATA _id already exists', () => {
      expect(injectMetadataId('FROM logs* METADATA _id')).toBe('FROM logs* METADATA _id');
    });

    it('preserves query when METADATA _id exists with other fields', () => {
      expect(injectMetadataId('FROM logs* METADATA _id, _version, _index')).toBe(
        'FROM logs* METADATA _id, _version, _index'
      );
    });

    it('appends _id when METADATA exists without _id', () => {
      expect(injectMetadataId('FROM logs* METADATA _index')).toBe(
        'FROM logs* METADATA _index, _id'
      );
    });

    it('injects METADATA _id with multiple source indices', () => {
      expect(injectMetadataId('FROM logs*, other-index*')).toBe(
        'FROM logs*, other-index* METADATA _id'
      );
    });

    it('injects METADATA _id before pipe commands', () => {
      expect(injectMetadataId('FROM logs* | WHERE x > 5')).toBe(
        'FROM logs* METADATA _id | WHERE x > 5'
      );
    });

    it('handles trailing whitespace', () => {
      expect(injectMetadataId('FROM logs*  ')).toBe('FROM logs* METADATA _id');
    });

    it('handles multi-line query', () => {
      expect(injectMetadataId('FROM packetbeat*\n        | LIMIT 100')).toBe(
        'FROM packetbeat* METADATA _id | LIMIT 100'
      );
    });
  });

  describe('KEEP best-effort fix', () => {
    it('adds _id to KEEP when missing', () => {
      expect(injectMetadataId('FROM logs* METADATA _id | KEEP agent.name')).toBe(
        'FROM logs* METADATA _id | KEEP agent.name, _id'
      );
    });

    it('does not add _id to KEEP when already present', () => {
      expect(injectMetadataId('FROM logs* METADATA _id | KEEP agent.name, _id')).toBe(
        'FROM logs* METADATA _id | KEEP agent.name, _id'
      );
    });

    it('adds _id to KEEP with partial wildcard', () => {
      expect(injectMetadataId('FROM logs* | KEEP agent.*')).toBe(
        'FROM logs* METADATA _id | KEEP agent.*, _id'
      );
    });

    it('handles KEEP followed by other commands', () => {
      expect(injectMetadataId('FROM logs* | KEEP a, b | EVAL c = a')).toBe(
        'FROM logs* METADATA _id | KEEP a, b, _id | EVAL c = a'
      );
    });

    it('handles KEEP with _id already present and no METADATA', () => {
      expect(injectMetadataId('FROM logs* | KEEP agent.name, _id')).toBe(
        'FROM logs* METADATA _id | KEEP agent.name, _id'
      );
    });
  });

  describe('DROP _id (accepted limitation)', () => {
    it('does not modify DROP _id - accepted limitation', () => {
      expect(injectMetadataId('FROM logs* | DROP _id')).toBe('FROM logs* METADATA _id | DROP _id');
    });

    it('injects METADATA but does not remove explicit DROP', () => {
      expect(injectMetadataId('FROM logs* METADATA _id | DROP _id')).toBe(
        'FROM logs* METADATA _id | DROP _id'
      );
    });

    it('does not inject _id into KEEP that appears after DROP _id', () => {
      expect(injectMetadataId('FROM logs* | DROP _id | KEEP agent.name')).toBe(
        'FROM logs* METADATA _id | DROP _id | KEEP agent.name'
      );
    });

    it('injects _id into KEEP that appears before DROP _id', () => {
      expect(injectMetadataId('FROM logs* | KEEP agent.name | DROP _id')).toBe(
        'FROM logs* METADATA _id | KEEP agent.name, _id | DROP _id'
      );
    });

    it('DROP multiple fields including _id stops KEEP injection downstream', () => {
      expect(injectMetadataId('FROM logs* | DROP _id, agent.type | KEEP host')).toBe(
        'FROM logs* METADATA _id | DROP _id, agent.type | KEEP host'
      );
    });

    it('DROP without _id does not affect KEEP injection', () => {
      expect(injectMetadataId('FROM logs* | DROP agent.type | KEEP agent.name')).toBe(
        'FROM logs* METADATA _id | DROP agent.type | KEEP agent.name, _id'
      );
    });

    it('DROP with wildcard _* stops KEEP injection', () => {
      expect(injectMetadataId('FROM logs* | DROP _* | KEEP agent.name')).toBe(
        'FROM logs* METADATA _id | DROP _* | KEEP agent.name'
      );
    });

    it('DROP with global wildcard * stops KEEP injection', () => {
      expect(injectMetadataId('FROM logs* | DROP * | KEEP agent.name')).toBe(
        'FROM logs* METADATA _id | DROP * | KEEP agent.name'
      );
    });
  });

  describe('RENAME _id (stops KEEP injection)', () => {
    it('does not inject _id into KEEP after RENAME _id AS', () => {
      expect(injectMetadataId('FROM logs* | RENAME _id AS doc_id | KEEP agent.name')).toBe(
        'FROM logs* METADATA _id | RENAME _id AS doc_id | KEEP agent.name'
      );
    });

    it('injects _id into KEEP before RENAME _id AS', () => {
      expect(injectMetadataId('FROM logs* | KEEP agent.name | RENAME _id AS doc_id')).toBe(
        'FROM logs* METADATA _id | KEEP agent.name, _id | RENAME _id AS doc_id'
      );
    });

    it('RENAME of a different column does not affect KEEP injection', () => {
      expect(injectMetadataId('FROM logs* | RENAME host AS hostname | KEEP hostname')).toBe(
        'FROM logs* METADATA _id | RENAME host AS hostname | KEEP hostname, _id'
      );
    });

    it('RENAME _id mid-pipeline stops injection for downstream KEEP', () => {
      expect(
        injectMetadataId('FROM logs* | KEEP a, _id | RENAME _id AS my_id | KEEP a, my_id')
      ).toBe('FROM logs* METADATA _id | KEEP a, _id | RENAME _id AS my_id | KEEP a, my_id');
    });

    it('RENAME other_col AS _id does NOT stop KEEP injection (known use case)', () => {
      expect(injectMetadataId('FROM logs* | RENAME doc_id AS _id | KEEP agent.name')).toBe(
        'FROM logs* METADATA _id | RENAME doc_id AS _id | KEEP agent.name, _id'
      );
    });
  });

  describe('EVAL _id (stops KEEP injection)', () => {
    it('does not inject _id into KEEP after EVAL _id = expr', () => {
      expect(injectMetadataId('FROM logs* | EVAL _id = "overwritten" | KEEP agent.name')).toBe(
        'FROM logs* METADATA _id | EVAL _id = "overwritten" | KEEP agent.name'
      );
    });

    it('injects _id into KEEP before EVAL _id = expr', () => {
      expect(injectMetadataId('FROM logs* | KEEP agent.name | EVAL _id = "overwritten"')).toBe(
        'FROM logs* METADATA _id | KEEP agent.name, _id | EVAL _id = "overwritten"'
      );
    });

    it('EVAL of a different column does not affect KEEP injection', () => {
      expect(injectMetadataId('FROM logs* | EVAL x = 1 | KEEP x')).toBe(
        'FROM logs* METADATA _id | EVAL x = 1 | KEEP x, _id'
      );
    });

    it('EVAL _id mid-pipeline stops injection for downstream KEEP', () => {
      expect(injectMetadataId('FROM logs* | KEEP a, _id | EVAL _id = "test" | KEEP a, _id')).toBe(
        'FROM logs* METADATA _id | KEEP a, _id | EVAL _id = "test" | KEEP a, _id'
      );
    });
  });

  describe('DISSECT/GROK (does not stop KEEP injection)', () => {
    it('injects _id into KEEP after DISSECT', () => {
      expect(injectMetadataId('FROM logs* | DISSECT message "%{parsed}" | KEEP parsed')).toBe(
        'FROM logs* METADATA _id | DISSECT message "%{parsed}" | KEEP parsed, _id'
      );
    });

    it('injects _id into KEEP after GROK', () => {
      expect(injectMetadataId('FROM logs* | GROK message "%{WORD:parsed}" | KEEP parsed')).toBe(
        'FROM logs* METADATA _id | GROK message "%{WORD:parsed}" | KEEP parsed, _id'
      );
    });

    it('injects _id into KEEP before DISSECT', () => {
      expect(injectMetadataId('FROM logs* | KEEP agent.name | DISSECT message "%{parsed}"')).toBe(
        'FROM logs* METADATA _id | KEEP agent.name, _id | DISSECT message "%{parsed}"'
      );
    });
  });

  describe('KEEP with wildcards', () => {
    it('adds _id to KEEP * (redundant but harmless)', () => {
      expect(injectMetadataId('FROM logs* | KEEP *')).toBe('FROM logs* METADATA _id | KEEP *, _id');
    });

    it('adds _id to KEEP _* (redundant but harmless)', () => {
      expect(injectMetadataId('FROM logs* | KEEP _*')).toBe(
        'FROM logs* METADATA _id | KEEP _*, _id'
      );
    });
  });

  describe('multiple KEEP commands', () => {
    it('injects _id into both KEEP commands', () => {
      expect(injectMetadataId('FROM logs* | KEEP a, b | KEEP a')).toBe(
        'FROM logs* METADATA _id | KEEP a, b, _id | KEEP a, _id'
      );
    });
  });

  describe('lowercase commands', () => {
    it('normalizes lowercase commands to uppercase in output', () => {
      expect(
        injectMetadataId('from logs* metadata _index | where x > 5 | keep agent.name | limit 10')
      ).toBe('FROM logs* METADATA _index, _id | WHERE x > 5 | KEEP agent.name, _id | LIMIT 10');
    });
  });
});

describe('injectMetadataColumns', () => {
  const SOURCE = { metadataColumns: ESQL_SOURCE_METADATA_COLUMNS };
  const withFields = (extraKeepColumns: string[]) => ({ ...SOURCE, extraKeepColumns });

  it('upserts every metadata column into FROM, keeping the ones already there', () => {
    const query = injectMetadataColumns('FROM logs* METADATA _index', SOURCE);

    expect(query).toBe('FROM logs* METADATA _index, _id, _version, _source');
    expect(metadataOf(query)).toEqual(['_index', '_id', '_version', '_source']);
  });

  it('is a no-op for a query that already carries the metadata columns and has no KEEP', () => {
    const query = 'FROM logs* METADATA _id, _index, _version, _source | WHERE x > 1';

    expect(injectMetadataColumns(query, withFields(['host.upper']))).toBe(query);
  });

  it('widens every KEEP with the metadata columns and the extra columns', () => {
    const query = injectMetadataColumns(
      'FROM logs* | KEEP @timestamp, host.name | EVAL x = 1 | KEEP host.name, x',
      withFields(['host.hostname_upper', 'user.account'])
    );

    expect(query).toBe(
      'FROM logs* METADATA _id, _index, _version, _source | KEEP @timestamp, host.name, _id, _index, _version, _source, `host.hostname_upper`, `user.account` | EVAL x = 1 | KEEP host.name, x, _id, _index, _version, _source, `host.hostname_upper`, `user.account`'
    );
    expect(keepColumnsOf(query)).toEqual([
      [
        '@timestamp',
        'host.name',
        '_id',
        '_index',
        '_version',
        '_source',
        'host.hostname_upper',
        'user.account',
      ],
      [
        'host.name',
        'x',
        '_id',
        '_index',
        '_version',
        '_source',
        'host.hostname_upper',
        'user.account',
      ],
    ]);
  });

  it('does not duplicate names a KEEP already lists, in either spelling', () => {
    const query = injectMetadataColumns(
      'FROM logs* METADATA _id | KEEP _source, `user.account`, user.name, _id',
      withFields(['user.account'])
    );

    expect(keepColumnsOf(query)).toEqual([
      ['_source', 'user.account', 'user.name', '_id', '_index', '_version'],
    ]);
  });

  it('quotes names with characters that are not valid in a bare identifier', () => {
    const query = injectMetadataColumns(
      'FROM logs* | KEEP a',
      withFields(['my-field', '1st.value'])
    );

    expect(query).toContain('KEEP a, _id, _index, _version, _source, `my-field`, `1st.value`');
    expect(keepColumnsOf(query)).toEqual([
      ['a', '_id', '_index', '_version', '_source', 'my-field', '1st.value'],
    ]);
  });

  it('never adds the extra columns to METADATA', () => {
    const query = injectMetadataColumns('FROM logs*', withFields(['host.upper']));

    expect(query).toBe('FROM logs* METADATA _id, _index, _version, _source');
  });

  describe('per-name stop rules', () => {
    it('stops only the dropped name after DROP and keeps appending the others', () => {
      const query = injectMetadataColumns(
        'FROM logs* | KEEP a | DROP _version, host.upper | KEEP a',
        withFields(['host.upper'])
      );

      expect(keepColumnsOf(query)).toEqual([
        ['a', '_id', '_index', '_version', '_source', 'host.upper'],
        ['a', '_id', '_index', '_source'],
      ]);
    });

    it('stops every name after a wildcard DROP', () => {
      const query = injectMetadataColumns(
        'FROM logs* | DROP host.* | KEEP a',
        withFields(['host.upper'])
      );

      expect(keepColumnsOf(query)).toEqual([['a']]);
    });

    it('stops a name after RENAME <name> AS', () => {
      const query = injectMetadataColumns(
        'FROM logs* | RENAME _source AS doc, host.upper AS hu | KEEP a',
        withFields(['host.upper'])
      );

      expect(keepColumnsOf(query)).toEqual([['a', '_id', '_index', '_version']]);
    });

    it('stops a name after EVAL <name> =', () => {
      const query = injectMetadataColumns(
        'FROM logs* | EVAL _id = "x", host.upper = TO_UPPER(host.name) | KEEP a',
        withFields(['host.upper'])
      );

      expect(keepColumnsOf(query)).toEqual([['a', '_index', '_version', '_source']]);
    });

    it('does not stop at commands that keep the names intact', () => {
      const query = injectMetadataColumns(
        'FROM logs* | WHERE _source IS NOT NULL | DISSECT message "%{p}" | MV_EXPAND host.upper | KEEP p',
        withFields(['host.upper'])
      );

      expect(keepColumnsOf(query)).toEqual([
        ['p', '_id', '_index', '_version', '_source', 'host.upper'],
      ]);
    });
  });

  it('keeps injectMetadataId as the _id-only form', () => {
    expect(injectMetadataId('FROM logs* | KEEP a')).toBe(
      injectMetadataColumns('FROM logs* | KEEP a', { metadataColumns: ['_id'] })
    );
  });
});
