/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  applyEvidenceMetadata,
  extractMermaid,
  parseEdgeCondition,
  parseMermaidDecisionTree,
  parseStoredDecisionTree,
  serializeEvidenceMetadata,
  splitEdgeLine,
  stripCheckmarks,
} from './mermaid';

const TREE = `flowchart TD
    S1([High checkout error rate]) -->|✅| E1[Query error logs]
    E1 -->|✅ database errors| D1{{Connection pool exhausted?}}
    D1 -->|✅ yes| X1((Connection leak in deploy))
    D1 -->|no| E2[Search traces]
    E2 --> X2((Slow query performance))`;

describe('extractMermaid', () => {
  it('returns the fenced block including its fences', () => {
    const markdown = `# Checkout latency\n\nSome prose.\n\n\`\`\`mermaid\n${TREE}\n\`\`\`\n\nMore prose.\n`;

    const extracted = extractMermaid(markdown);

    expect(extracted.startsWith('```mermaid')).toBe(true);
    expect(extracted.endsWith('```')).toBe(true);
    expect(extracted).toContain('S1([High checkout error rate])');
  });

  it('accepts tilde fences and longer fence runs', () => {
    expect(extractMermaid(`~~~~mermaid\n${TREE}\n~~~~\n`)).toContain('flowchart TD');
  });

  it('falls back to a bare flowchart when the file carries no fences', () => {
    const extracted = extractMermaid(`Some heading\n\n${TREE}\n`);

    expect(extracted.startsWith('flowchart TD')).toBe(true);
  });

  it('throws on an unterminated fence rather than silently truncating', () => {
    expect(() => extractMermaid(`\`\`\`mermaid\n${TREE}\n`)).toThrow(
      'Malformed Mermaid code fence in decision-tree file'
    );
  });

  it('throws when the file holds more than one Mermaid block', () => {
    expect(() =>
      extractMermaid(`\`\`\`mermaid\n${TREE}\n\`\`\`\n\n\`\`\`mermaid\n${TREE}\n\`\`\`\n`)
    ).toThrow('Multiple Mermaid code fences found in decision-tree file');
  });

  it('throws when there is no flowchart at all', () => {
    expect(() => extractMermaid('# Notes\n\nNothing structured here.\n')).toThrow(
      'No Mermaid flowchart found in decision-tree file'
    );
  });
});

describe('parseMermaidDecisionTree', () => {
  it('derives each node type from its shape', () => {
    const tree = parseMermaidDecisionTree(TREE, 'symptom:checkout-error-rate');

    const typesById = Object.fromEntries(tree.nodes.map((node) => [node.node_id, node.node_type]));
    expect(typesById).toEqual({
      S1: 'symptom',
      E1: 'evidence_gatherer',
      D1: 'decision',
      X1: 'end',
      E2: 'evidence_gatherer',
      X2: 'end',
    });
    expect(tree.tree_id).toBe('symptom:checkout-error-rate');
  });

  it('accepts the single-brace decision shape', () => {
    const tree = parseMermaidDecisionTree('flowchart TD\n  E1[Check] --> D1{Is it broken?}');

    expect(tree.nodes.find((node) => node.node_id === 'D1')?.node_type).toBe('decision');
  });

  it('reads the dash-delimited edge label form', () => {
    const tree = parseMermaidDecisionTree(
      'flowchart TD\n  E1[Check] -- "pool full" --> X1((Leak))'
    );

    expect(tree.edges[0].condition).toBe('pool full');
  });

  it('strips code fences before parsing', () => {
    const tree = parseMermaidDecisionTree(`\`\`\`mermaid\n${TREE}\n\`\`\``);

    expect(tree.nodes).toHaveLength(6);
  });

  it('skips styling directives instead of treating them as nodes', () => {
    const tree = parseMermaidDecisionTree(
      `${TREE}\n    classDef symptom fill:#fff\n    class S1 symptom\n    %% a comment`
    );

    expect(tree.nodes.map((node) => node.node_id).sort()).toEqual([
      'D1',
      'E1',
      'E2',
      'S1',
      'X1',
      'X2',
    ]);
  });

  it('backfills nodes referenced only from an edge', () => {
    const tree = parseMermaidDecisionTree('flowchart TD\n  S1([Symptom]) --> E9');

    const backfilled = tree.nodes.find((node) => node.node_id === 'E9');
    expect(backfilled).toEqual({ node_id: 'E9', node_type: 'evidence_gatherer', label: 'E9' });
  });

  it('collapses duplicate definitions with the last one winning', () => {
    const tree = parseMermaidDecisionTree(
      'flowchart TD\n  S1([First]) --> E1[Check]\n  S1([Second]) --> E2[Other]'
    );

    expect(tree.nodes.find((node) => node.node_id === 'S1')?.label).toBe('Second');
  });

  it('prunes a disconnected component but keeps converging paths', () => {
    const converging = `flowchart TD
    S1([First symptom]) --> D1{{Shared decision}}
    S2([Second symptom]) --> D1
    D1 -->|yes| X1((Root cause))
    S9([Orphan symptom]) --> X9((Orphan end))`;

    const tree = parseMermaidDecisionTree(converging);

    const nodeIds = tree.nodes.map((node) => node.node_id).sort();
    expect(nodeIds).toEqual(['D1', 'S1', 'S2', 'X1']);
    expect(tree.edges).toHaveLength(3);
  });

  it('strips display-only visit counters from labels', () => {
    const tree = parseMermaidDecisionTree(
      'flowchart TD\n  S1([Checkout latency  \u00b7  visits 4 \u00b7 reinforced 2]) --> E1[Check]'
    );

    expect(tree.nodes.find((node) => node.node_id === 'S1')?.label).toBe('Checkout latency');
  });

  it('strips a fractional reinforcement counter from labels', () => {
    const tree = parseMermaidDecisionTree(
      'flowchart TD\n  S1([Checkout latency · visits 4 · reinforced 1.35]) --> E1[Check]'
    );

    expect(tree.nodes.find((node) => node.node_id === 'S1')?.label).toBe('Checkout latency');
  });

  it('parses long node lines in linear time', () => {
    // Sized so the node-shape and visit-counter regexes this replaced take 40-50 s each: well over
    // the bound, well under the CI job timeout. The scanners take milliseconds.
    const label = `x${' '.repeat(200_000)}y`;
    const lines: Array<[string, Array<[string, string]>]> = [
      ['a'.repeat(160_000), []],
      ['a(['.repeat(280_000), []],
      [`A[${label}]`, [['A', label]]],
    ];

    for (const [line, expectedNodes] of lines) {
      const started = performance.now();
      const { nodes, edges } = parseMermaidDecisionTree(`flowchart TD\n  ${line}`);
      expect(performance.now() - started).toBeLessThan(5_000);
      expect(nodes.map(({ node_id: nodeId, label: nodeLabel }) => [nodeId, nodeLabel])).toEqual(
        expectedNodes
      );
      expect(edges).toEqual([]);
    }
  });
});

describe('splitEdgeLine', () => {
  const NO_LABELS = {
    dashOpen: undefined,
    dashCondition: undefined,
    dashClose: undefined,
    pipeOpen: undefined,
    pipeCondition: undefined,
    pipeClose: undefined,
  };
  const PART_ORDER = [
    'left',
    'leftGap',
    'dashOpen',
    'dashCondition',
    'dashClose',
    'arrow',
    'arrowGap',
    'pipeOpen',
    'pipeCondition',
    'pipeClose',
    'right',
  ] as const;

  it.each([
    [
      'A -->|yes| B',
      {
        left: 'A',
        leftGap: ' ',
        arrow: '-->',
        arrowGap: '',
        pipeOpen: '|',
        pipeCondition: 'yes',
        pipeClose: '| ',
        right: 'B',
      },
    ],
    [
      'A -- no --> B',
      {
        left: 'A',
        leftGap: ' ',
        dashOpen: '-- ',
        dashCondition: 'no',
        dashClose: ' ',
        arrow: '-->',
        arrowGap: ' ',
        right: 'B',
      },
    ],
    [
      'A -- "pool full" --> B',
      {
        left: 'A',
        leftGap: ' ',
        dashOpen: '-- "',
        dashCondition: 'pool full',
        dashClose: '" ',
        arrow: '-->',
        arrowGap: ' ',
        right: 'B',
      },
    ],
    [
      'A -- x -->|y| B',
      {
        left: 'A',
        leftGap: ' ',
        dashOpen: '-- ',
        dashCondition: 'x',
        dashClose: ' ',
        arrow: '-->',
        arrowGap: '',
        pipeOpen: '|',
        pipeCondition: 'y',
        pipeClose: '| ',
        right: 'B',
      },
    ],
    ['A --- B', { left: 'A', leftGap: ' ', arrow: '---', arrowGap: ' ', right: 'B' }],
  ])('splits %j into parts that rebuild it', (line, expected) => {
    const groups = splitEdgeLine(line);

    expect(groups).toStrictEqual({ ...NO_LABELS, ...expected });
    expect(PART_ORDER.map((part) => groups?.[part] ?? '').join('')).toBe(line);
  });

  it('returns undefined for a line without an arrow', () => {
    expect(splitEdgeLine('A[No arrow] -- here')).toBeUndefined();
  });

  it('splits long whitespace runs in linear time', () => {
    // Inputs CodeQL reported for the regex this replaced, sized so it takes 40-50 s on each: well
    // over the bound, well under the CI job timeout. The scanner takes milliseconds.
    const cases: ReadonlyArray<[string, string, number]> = [
      ['a', '\t\t', 150_000],
      ['a--', '\t', 6_000],
      ['a--!', '\t\t', 110_000],
      ['a-->', '\t', 220_000],
    ];
    const lines = cases.map(([prefix, repeated, times]) => prefix + repeated.repeat(times));

    for (const line of lines) {
      const markdown = `flowchart TD\n  ${line}\u2705`;
      const started = performance.now();
      // A line terminator makes the regex fail only at the end; edge lines are split on them first.
      const groups = splitEdgeLine(`${line}\n`);
      const { nodes, edges } = parseMermaidDecisionTree(markdown);
      const stripped = stripCheckmarks(markdown);
      // Loose, so a paused CI worker does not fail it.
      expect(performance.now() - started).toBeLessThan(5_000);
      expect(groups).toBeUndefined();
      expect(nodes).toEqual([]);
      expect(edges).toEqual([]);
      expect(stripped).toBe(markdown);
    }
  });
});

describe('parseEdgeCondition', () => {
  it.each([
    ['"✅ error rate high"', { condition: 'error rate high' }],
    ['✅ "yes"', { condition: 'yes' }],
    [`"✅ status is 'failed'"`, { condition: "status is 'failed'" }],
    ['  yes ', { condition: 'yes' }],
    ['✅', { condition: 'next' }],
    ['', { condition: 'next' }],
  ])('parses %j', (rawCondition, expected) => {
    expect(parseEdgeCondition(rawCondition)).toEqual(expected);
  });
});

describe('stripCheckmarks', () => {
  const LEGACY = `# Checkout latency

Prose keeps its ✅.
Status -- ✅ verified.

\`\`\`mermaid
${TREE}
    E2 -- "✅ slow spans" --> X3((Slow dependency))
    E2 -- ✅ --> X4((Escalate))
    E2 -->|"✅ retries"| X5((Retry storm))
    E2 -->|✅✅ errors| X6((Error storm))
    E2 -->|\u00a0✅ timeouts| X7((Timeout))
    E2 -->|"✅ 'OOMKilled' seen"| X8((Out of memory))
    E2 -->|✅ "no"| X9((Healthy))
    E7[Check -- ✅ pods]
\`\`\`
`;

  it('removes the leading ✅ from every edge label and nothing else', () => {
    const stripped = stripCheckmarks(LEGACY);

    expect(stripped).toBe(
      LEGACY.replace('-->|✅| ', '--> ')
        .replace('|✅ database errors|', '|database errors|')
        .replace('|✅ yes|', '|yes|')
        .replace('"✅ slow spans"', '"slow spans"')
        .replace('E2 -- ✅ --> X4', 'E2 --> X4')
        .replace('|"✅ retries"|', '|"retries"|')
        .replace('|✅✅ errors|', '|errors|')
        .replace(`|"✅ 'OOMKilled' seen"|`, `|"'OOMKilled' seen"|`)
        .replace('|✅ "no"|', '|"no"|')
        .replace('|\u00a0✅ timeouts|', '|\u00a0timeouts|')
    );
    expect(parseMermaidDecisionTree(extractMermaid(stripped))).toEqual(
      parseMermaidDecisionTree(extractMermaid(LEGACY))
    );
  });

  it('is idempotent and leaves a file without ✅ unchanged', () => {
    const stripped = stripCheckmarks(LEGACY);

    expect(stripCheckmarks(stripped)).toBe(stripped);
    expect(stripCheckmarks(TREE.replace(/✅ ?/g, ''))).toBe(TREE.replace(/✅ ?/g, ''));
  });

  it.each([
    // The condition is `''`, so the label stays.
    [`D1 -->|"✅ ''"| E2`, `D1 -->|"''"| E2`],
    // Stripping the first run would expose the second to the parser.
    ['D1 -->|✅"✅"| E2', 'D1 -->|✅"✅"| E2'],
    // Without the dash label, the parser would read the pipe label.
    ['D1 -- ✅ -->|yes| E2', 'D1 -- ✅ -->|yes| E2'],
    // Without the dash label, the line would split on another arrow and become an edge.
    ['D1 -- ✅---✅next --> E2', 'D1 -- ✅---✅next --> E2'],
  ])('strips %j to %j without changing the parsed tree', (line, expected) => {
    const legacy = `flowchart TD\n  ${line}`;
    const stripped = stripCheckmarks(legacy);

    expect(stripped).toBe(`flowchart TD\n  ${expected}`);
    expect(parseMermaidDecisionTree(stripped)).toEqual(parseMermaidDecisionTree(legacy));
  });

  it('handles labels opening with a long whitespace run', () => {
    const blank = ' '.repeat(100_000) + '\u00a0'.repeat(100_000);
    const flowchart = (labels: string[]) =>
      ['flowchart TD', ...labels.map((label, index) => `  S1 -->|${label}| X${index}`)].join('\n');

    expect(
      stripCheckmarks(
        flowchart([`${blank}✅ yes`, `${blank}no ✅`, `"${blank}✅ retry"`, `"${blank}stop ✅"`])
      )
    ).toBe(flowchart([`${blank}yes`, `${blank}no ✅`, `"${blank}retry"`, `"${blank}stop ✅"`]));
  });
});

describe('applyEvidenceMetadata', () => {
  it('attaches descriptions to the matching evidence nodes', () => {
    const tree = parseMermaidDecisionTree(TREE);

    applyEvidenceMetadata(tree, [
      'E1: Elasticsearch - Search checkout-* for service=checkout',
      'E2: Elasticsearch - Search APM traces',
    ]);

    expect(tree.nodes.find((node) => node.node_id === 'E1')?.node_metadata).toEqual({
      description: 'Elasticsearch - Search checkout-* for service=checkout',
    });
  });

  it('ignores entries with no separator or no description', () => {
    const tree = parseMermaidDecisionTree(TREE);

    applyEvidenceMetadata(tree, ['E1 no separator', 'E2:   ']);

    expect(tree.nodes.find((node) => node.node_id === 'E1')?.node_metadata).toBeUndefined();
    expect(tree.nodes.find((node) => node.node_id === 'E2')?.node_metadata).toBeUndefined();
  });
});

describe('serializeEvidenceMetadata', () => {
  it('emits node_id: description for evidence nodes that have metadata', () => {
    const tree = parseMermaidDecisionTree(TREE);
    applyEvidenceMetadata(tree, ['E1: Search checkout-* logs']);

    expect(serializeEvidenceMetadata(tree)).toEqual(['E1: Search checkout-* logs']);
  });
});

describe('parseStoredDecisionTree', () => {
  it('reapplies persisted evidence metadata onto the parsed graph', () => {
    const tree = parseStoredDecisionTree(TREE, 'symptom:checkout-error-rate', [
      'E1: Search checkout-* logs',
    ]);

    expect(tree.nodes.find((node) => node.node_id === 'E1')?.node_metadata).toEqual({
      description: 'Search checkout-* logs',
    });
  });
});
