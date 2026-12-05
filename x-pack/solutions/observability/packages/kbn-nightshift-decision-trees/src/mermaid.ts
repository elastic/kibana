/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  DecisionEdgeView,
  DecisionNodeType,
  DecisionNodeView,
  DecisionTreeView,
} from './types';

interface NodeShape {
  nodeType: DecisionNodeType;
  /** Tried in order right after the node ID. */
  openers: readonly string[];
  closer: string;
}

/**
 * Node shapes encode the node type, so a shape mismatch silently changes semantics.
 * Order matters: `([...])` and `((...))` must be tried before the bare `[...]`
 * evidence shape, which would otherwise match their inner brackets.
 */
const NODE_SHAPES: readonly NodeShape[] = [
  { nodeType: 'symptom', openers: ['(['], closer: '])' },
  { nodeType: 'end', openers: ['(('], closer: '))' },
  // Tolerate both the single-brace `{label}` and double-brace `{{label}}` decision shapes.
  { nodeType: 'decision', openers: ['{{', '{'], closer: '}' },
  { nodeType: 'evidence_gatherer', openers: ['['], closer: ']' },
];

const WORD_CHAR_RE = /\w/;

const LETTER_RE = /[A-Za-z]/;

/** The parts of an edge line; joining them in order rebuilds the line. */
export interface EdgeLineGroups {
  left: string;
  leftGap: string;
  dashOpen: string | undefined;
  dashCondition: string | undefined;
  dashClose: string | undefined;
  arrow: string;
  arrowGap: string;
  pipeOpen: string | undefined;
  pipeCondition: string | undefined;
  pipeClose: string | undefined;
  right: string;
}

type EdgeTail = Pick<
  EdgeLineGroups,
  'arrowGap' | 'pipeOpen' | 'pipeCondition' | 'pipeClose' | 'right'
>;

const WHITESPACE_RE = /\s/;

/** The characters `.` does not match. */
const DOT_EXCLUDED = new Set(['\n', '\r', '\u2028', '\u2029']);

/** For each index, the first index at or after it where `needle` starts, or `text.length`. */
const nextOccurrences = (text: string, needle: string): Int32Array => {
  const next = new Int32Array(text.length + 2).fill(text.length);
  for (let index = text.length - needle.length; index >= 0; index--) {
    next[index] = text.startsWith(needle, index) ? index : next[index + 1];
  }
  return next;
};

/** Splits an edge line into its parts, reading a `-->|label|` or `-- "label" -->` condition. */
export const splitEdgeLine = (line: string): EdgeLineGroups | undefined => {
  // Gives exactly the groups of this regex, which backtracks polynomially on long whitespace runs:
  //
  //   ^(?<left>.+?)(?<leftGap>\s*)(?:(?<dashOpen>--\s*"?)(?<dashCondition>[^"|>]+?)(?<dashClose>"?\s*))?
  //   (?<arrow>-->|---)(?<arrowGap>\s*)(?:(?<pipeOpen>\|)(?<pipeCondition>[^|]*)(?<pipeClose>\|\s*))?(?<right>.+)$
  //
  // Positions are precomputed right to left, then each choice the regex would try is reduced to the
  // one that can succeed: an arrow or a dash label must start with `-`, so a greedy `\s*` before one
  // only succeeds when it takes its whole run, and the lazy condition ends at the first position
  // followed by an arrow and a matching tail. That keeps the scan linear.
  const { length } = line;
  // Per position: the whitespace run starting there, the first `"`, `|` or `>` at or after it (which
  // ends a dash condition), and the first `|` at or after it.
  const whitespaceRun = new Int32Array(length + 2);
  const conditionRunEnd = new Int32Array(length + 2).fill(length);
  const nextPipe = new Int32Array(length + 2).fill(length);
  let firstExcluded = length;
  let lastExcluded = -1;
  for (let index = length - 1; index >= 0; index--) {
    const char = line[index];
    whitespaceRun[index] = WHITESPACE_RE.test(char) ? whitespaceRun[index + 1] + 1 : 0;
    conditionRunEnd[index] =
      char === '"' || char === '|' || char === '>' ? index : conditionRunEnd[index + 1];
    nextPipe[index] = char === '|' ? index : nextPipe[index + 1];
    if (DOT_EXCLUDED.has(char)) {
      firstExcluded = index;
      lastExcluded = Math.max(lastExcluded, index);
    }
  }
  const skipWhitespace = (index: number): number => index + whitespaceRun[index];
  // `(?<right>.+)$`: a non-empty rest of the line that `.` matches throughout.
  const rightFits = (start: number): boolean => start < length && start > lastExcluded;

  // Everything after the arrow, trying the pipe label first, then the longest gap that leaves a right.
  const splitTail = (start: number): EdgeTail | undefined => {
    const gapEnd = skipWhitespace(start);
    if (line[gapEnd] === '|') {
      const closingPipe = nextPipe[gapEnd + 1];
      const rightStart =
        closingPipe + 1 + Math.min(whitespaceRun[closingPipe + 1], length - closingPipe - 2);
      if (closingPipe + 1 < length && rightFits(rightStart)) {
        return {
          arrowGap: line.slice(start, gapEnd),
          pipeOpen: '|',
          pipeCondition: line.slice(gapEnd + 1, closingPipe),
          pipeClose: line.slice(closingPipe, rightStart),
          right: line.slice(rightStart),
        };
      }
    }
    const rightStart = Math.min(gapEnd, length - 1);
    if (rightStart < start || !rightFits(rightStart)) {
      return undefined;
    }
    return {
      arrowGap: line.slice(start, rightStart),
      pipeOpen: undefined,
      pipeCondition: undefined,
      pipeClose: undefined,
      right: line.slice(rightStart),
    };
  };

  // Whether an arrow followed by a matching tail starts at each position.
  const arrowFits = new Uint8Array(length + 2);
  for (let index = 0; index + 3 <= length; index++) {
    arrowFits[index] =
      line[index] === '-' &&
      line[index + 1] === '-' &&
      (line[index + 2] === '>' || line[index + 2] === '-') &&
      splitTail(index + 3) !== undefined
        ? 1
        : 0;
  }
  // `(?<dashClose>"?\s*)`: where the arrow must start once a dash condition ends at `index`.
  const arrowAfterCondition = (index: number): number =>
    line[index] === '"' ? skipWhitespace(index + 1) : skipWhitespace(index);
  // The first position at or after each index where a dash condition can end.
  const nextConditionEnd = new Int32Array(length + 2).fill(length + 1);
  for (let index = length; index >= 0; index--) {
    nextConditionEnd[index] = arrowFits[arrowAfterCondition(index)]
      ? index
      : nextConditionEnd[index + 1];
  }

  const withTail = (
    head: Omit<EdgeLineGroups, keyof EdgeTail | 'arrow'>,
    arrowStart: number
  ): EdgeLineGroups | undefined => {
    const tail = splitTail(arrowStart + 3);
    return tail && { ...head, arrow: line.slice(arrowStart, arrowStart + 3), ...tail };
  };

  // `(?<dashOpen>--\s*"?)`: the quote is tried first, then `\s*` gives back one character at a time.
  const splitDashLabel = (
    head: Pick<EdgeLineGroups, 'left' | 'leftGap'>,
    dashStart: number
  ): EdgeLineGroups | undefined => {
    if (line[dashStart + 1] !== '-') {
      return undefined;
    }
    const blankStart = dashStart + 2;
    const blankEnd = skipWhitespace(blankStart);
    const conditionStarts = line[blankEnd] === '"' ? [blankEnd + 1] : [];
    for (let start = blankEnd; start >= blankStart; start--) {
      conditionStarts.push(start);
    }
    for (const conditionStart of conditionStarts) {
      const conditionEnd = nextConditionEnd[conditionStart + 1];
      if (conditionEnd <= conditionRunEnd[conditionStart]) {
        const arrowStart = arrowAfterCondition(conditionEnd);
        return withTail(
          {
            ...head,
            dashOpen: line.slice(dashStart, conditionStart),
            dashCondition: line.slice(conditionStart, conditionEnd),
            dashClose: line.slice(conditionEnd, arrowStart),
          },
          arrowStart
        );
      }
    }
    return undefined;
  };

  // `(?<left>.+?)` grows one character at a time; ends sharing a gap end share an outcome, and both
  // the dash label and the arrow must start with `-`.
  for (let leftEnd = 1; leftEnd <= firstExcluded && leftEnd < length; leftEnd++) {
    const gapEnd = skipWhitespace(leftEnd);
    if (line[gapEnd] === '-' && (leftEnd === 1 || skipWhitespace(leftEnd - 1) !== gapEnd)) {
      const head = { left: line.slice(0, leftEnd), leftGap: line.slice(leftEnd, gapEnd) };
      const groups =
        splitDashLabel(head, gapEnd) ??
        (arrowFits[gapEnd]
          ? withTail(
              { ...head, dashOpen: undefined, dashCondition: undefined, dashClose: undefined },
              gapEnd
            )
          : undefined);
      if (groups) {
        return groups;
      }
    }
  }
  return undefined;
};

/**
 * The legacy ✅ markers older prompts put at the start of edge labels; they carry no meaning now.
 * A lone U+FE0F belongs to the run too, as older parsers kept the one a stripped `✅️` left behind.
 */
const CHECKMARK_RUN = String.raw`(?:[\u2705\uFE0F]\s*)+`;

const CHECKMARK_PREFIX_RE = new RegExp(`^${CHECKMARK_RUN}`);

/**
 * The ✅ run opening a raw label, after any opening quote, which it keeps. Applied per line.
 * Whitespace after the quote is only tried once a quote matched, so no two quantifiers share a
 * character and a long blank label cannot backtrack quadratically.
 */
const LABEL_CHECKMARKS_RE = new RegExp(String.raw`^(\s*(?:["']\s*)?)${CHECKMARK_RUN}`);

const BARE_ID_RE = /^([A-Za-z]\w*)$/;

const SURROUNDING_QUOTES_RE = /^["']|["']$/g;

/** Condition the parser gives an edge drawn without a label. */
export const UNLABELED_EDGE_CONDITION = 'next';

/**
 * Display-only usage counters some renderers append; never persisted into a label. The lookbehind
 * starts a match only where a whitespace run starts, so a long blank run is read once, not per start.
 */
const STATS_SUFFIX_RE = /(?<!\s)\s*\u00b7\s*visits\s+\d+\s*\u00b7\s*reinforced\s+\d+(?:\.\d+)?\s*$/;

const SKIPPED_LINE_PREFIXES = ['flowchart', '%%', 'style ', 'classDef ', 'class '];

const LINE_TERMINATOR = /\r\n|[\n\r\v\f\u001c-\u001e\u0085\u2028\u2029]/g;

/** Splits text into lines while keeping each line's terminator, like Python's splitlines(keepends=True). */
const splitLinesKeepEnds = (text: string): string[] => {
  const lines: string[] = [];
  const terminator = new RegExp(LINE_TERMINATOR.source, 'g');
  let start = 0;
  let match = terminator.exec(text);
  while (match !== null) {
    const end = match.index + match[0].length;
    lines.push(text.slice(start, end));
    start = end;
    match = terminator.exec(text);
  }
  if (start < text.length) {
    lines.push(text.slice(start));
  }
  return lines;
};

/** Drops a leading legacy ✅ run from an unquoted condition; nothing left means an unlabeled edge. */
export const conditionWithoutCheckmarks = (condition: string): string =>
  condition.replace(CHECKMARK_PREFIX_RE, '').trim() || UNLABELED_EDGE_CONDITION;

/** Cleans a raw edge label into its condition, dropping quotes and any legacy leading ✅. */
export const parseEdgeCondition = (rawCondition: string): { condition: string } => {
  // Drops the ✅ run as stripCheckmarks does before unquoting, so a legacy label parses the same
  // before and after stripping: `✅ "yes"` and `"✅ yes"` both give `yes`.
  const condition = rawCondition
    .replace(LABEL_CHECKMARKS_RE, '$1')
    .trim()
    .replace(SURROUNDING_QUOTES_RE, '')
    .trim();
  return { condition: condition || UNLABELED_EDGE_CONDITION };
};

/** Rebuilds a label without its leading ✅ run; a label without a condition becomes `whenEmpty`. */
const relabel = (open: string, label: string, close: string, whenEmpty: string): string => {
  const stripped = label.replace(LABEL_CHECKMARKS_RE, '$1');
  if (stripped === label) {
    return open + label + close;
  }
  return parseEdgeCondition(label).condition === UNLABELED_EDGE_CONDITION
    ? whenEmpty
    : open + stripped + close;
};

/** What the parser reads from an edge line: its two ends and its condition. */
const edgeParts = (body: string): string => {
  const groups = splitEdgeLine(body);
  if (!groups) {
    return '';
  }
  const { left, dashCondition, pipeCondition, right } = groups;
  const { condition } = parseEdgeCondition((dashCondition ?? pipeCondition ?? '').trim());
  return JSON.stringify([left.trim(), right.trim(), condition]);
};

/**
 * Strips the ✅ run opening the edge label of one Mermaid line, leaving any other line as is. A line
 * that would then parse differently, such as `A -->|✅"✅"| B` or `A -- ✅ -->|yes| B`, keeps its ✅.
 */
const stripEdgeLineCheckmarks = (line: string): string => {
  const body = line.trim();
  if (!body.includes('\u2705') || SKIPPED_LINE_PREFIXES.some((prefix) => body.startsWith(prefix))) {
    return line;
  }
  const groups = splitEdgeLine(body);
  if (!groups) {
    return line;
  }
  const {
    left,
    leftGap,
    dashOpen = '',
    dashCondition = '',
    dashClose = '',
    arrow,
    arrowGap,
    pipeOpen = '',
    pipeCondition = '',
    pipeClose = '',
    right,
  } = groups;
  const strippedBody = [
    left,
    leftGap,
    relabel(dashOpen, dashCondition, dashClose, ''),
    arrow,
    arrowGap,
    // A dropped pipe label keeps the space after it, so `A -->|✅| B` becomes `A --> B`.
    relabel(pipeOpen, pipeCondition, pipeClose, pipeClose.slice(1)),
    right,
  ].join('');
  if (edgeParts(strippedBody) !== edgeParts(body)) {
    return line;
  }
  const lead = line.slice(0, line.length - line.trimStart().length);
  return lead + strippedBody + line.slice(lead.length + body.length);
};

const FENCE_OPENER_RE = /^[ \t]*(`{3,}|~{3,})[ \t]*mermaid[ \t]*$/i;

const FLOWCHART_RE = /flowchart\s+TD/i;

/** True when `line` closes a block opened with `openingFence`. */
const isClosingFence = (line: string, openingFence: string): boolean => {
  const stripped = line.trim();
  return (
    stripped.length >= openingFence.length &&
    stripped.length > 0 &&
    [...stripped].every((char) => char === openingFence[0])
  );
};

/**
 * Removes the leading ✅ from every edge label of the Mermaid flowchart, and a label left without a
 * condition, leaving every other byte of the markdown and every parsed edge untouched.
 */
export const stripCheckmarks = (markdown: string): string => {
  const lines = splitLinesKeepEnds(markdown);
  // Like extractMermaid: the fenced blocks, or else everything from a bare `flowchart TD` on.
  const fenced = lines.some((line) => FENCE_OPENER_RE.test(line.trimEnd()));
  let inMermaid = false;
  let openingFence = '';
  return lines
    .map((line) => {
      if (!fenced) {
        inMermaid = inMermaid || FLOWCHART_RE.test(line);
        return inMermaid ? stripEdgeLineCheckmarks(line) : line;
      }
      if (!inMermaid) {
        const opener = FENCE_OPENER_RE.exec(line.trimEnd());
        if (opener) {
          inMermaid = true;
          openingFence = opener[1];
        }
        return line;
      }
      if (isClosingFence(line, openingFence)) {
        inMermaid = false;
        return line;
      }
      return stripEdgeLineCheckmarks(line);
    })
    .join('');
};

/**
 * Pulls the single Mermaid block out of a decision-tree markdown file, fences included.
 * Falls back to a bare `flowchart TD` body when the file carries no fences at all.
 *
 * Throws when the file has an unterminated fence or more than one Mermaid block, because
 * both mean the agent's edit corrupted the file and persisting it would lose the tree.
 */
export const extractMermaid = (markdown: string): string => {
  const mermaidBlocks: string[] = [];
  let inMermaidBlock = false;
  let openingFence = '';
  let blockLines: string[] = [];

  for (const line of splitLinesKeepEnds(markdown)) {
    const lineWithoutNewline = line.trimEnd();

    if (inMermaidBlock) {
      if (isClosingFence(lineWithoutNewline, openingFence)) {
        mermaidBlocks.push([...blockLines, line].join('').trim());
        inMermaidBlock = false;
        openingFence = '';
        blockLines = [];
      } else {
        blockLines.push(line);
      }
      continue;
    }

    const opener = FENCE_OPENER_RE.exec(lineWithoutNewline);
    if (opener) {
      inMermaidBlock = true;
      openingFence = opener[1];
      blockLines = [line];
    }
  }

  if (inMermaidBlock) {
    throw new Error('Malformed Mermaid code fence in decision-tree file');
  }
  if (mermaidBlocks.length > 1) {
    throw new Error('Multiple Mermaid code fences found in decision-tree file');
  }
  if (mermaidBlocks.length === 1) {
    return mermaidBlocks[0];
  }

  const flowchart = /(flowchart\s+TD[\s\S]*)/i.exec(markdown);
  if (flowchart) {
    return flowchart[1].trim();
  }
  throw new Error('No Mermaid flowchart found in decision-tree file');
};

interface ParsedNode {
  nodeId: string;
  nodeType: DecisionNodeType;
  label: string;
}

const tryParseNode = (text: string): ParsedNode | undefined => {
  // Finds what `/([A-Za-z]\w*)\(\[(.+?)\]\)/.exec(trimmed)` and the other shapes' regexes would, in
  // linear time; those regexes retry every start of a long word and every lazy label end. The
  // opener is not a word character, so the ID always runs to the end of a word, starting at its
  // first letter, and the lazy label ends at the first closer, unless a line terminator comes first.
  const trimmed = text.trim();
  const { length } = trimmed;
  // Per index: where the ID ending just before it starts, or -1, and the first line terminator.
  const idStarts = new Int32Array(length + 1).fill(-1);
  let firstLetter = -1;
  for (let index = 0; index < length; index++) {
    const char = trimmed[index];
    if (WORD_CHAR_RE.test(char)) {
      firstLetter = firstLetter === -1 && LETTER_RE.test(char) ? index : firstLetter;
      idStarts[index + 1] = firstLetter;
    } else {
      firstLetter = -1;
    }
  }
  const nextExcluded = new Int32Array(length + 2).fill(length);
  for (let index = length - 1; index >= 0; index--) {
    nextExcluded[index] = DOT_EXCLUDED.has(trimmed[index]) ? index : nextExcluded[index + 1];
  }

  for (const { nodeType, openers, closer } of NODE_SHAPES) {
    const nextCloser = nextOccurrences(trimmed, closer);
    for (let idEnd = 1; idEnd < length; idEnd++) {
      const idStart = idStarts[idEnd];
      if (idStart === -1) {
        continue;
      }
      for (const opener of openers) {
        const labelStart = idEnd + opener.length;
        const labelEnd = labelStart < length ? nextCloser[labelStart + 1] : length;
        if (
          trimmed.startsWith(opener, idEnd) &&
          labelEnd < length &&
          nextExcluded[labelStart] >= labelEnd
        ) {
          return {
            nodeId: trimmed.slice(idStart, idEnd),
            nodeType,
            label: trimmed.slice(labelStart, labelEnd).trim(),
          };
        }
      }
    }
  }
  return undefined;
};

const extractNodeId = (text: string): string | undefined => {
  const trimmed = text.trim();
  const bare = BARE_ID_RE.exec(trimmed);
  if (bare) {
    return bare[1];
  }
  return tryParseNode(trimmed)?.nodeId;
};

/**
 * Parses a Mermaid `flowchart TD` diagram into nodes and edges.
 *
 * Deliberately lenient, matching the reference implementation: unrecognized lines are
 * skipped, duplicate node definitions collapse with the last winning, and IDs referenced
 * only from edges are backfilled as evidence nodes so the graph stays connected.
 */
export const parseMermaidDecisionTree = (
  mermaidText: string,
  treeId: string = ''
): DecisionTreeView => {
  const nodes = new Map<string, DecisionNodeView>();
  const edges: DecisionEdgeView[] = [];

  const body = mermaidText.replace(/```mermaid\s*/g, '').replace(/```\s*$/, '');

  const registerNode = (text: string): string | undefined => {
    const parsed = tryParseNode(text);
    if (!parsed) {
      return undefined;
    }
    nodes.set(parsed.nodeId, {
      node_id: parsed.nodeId,
      node_type: parsed.nodeType,
      label: parsed.label.replace(STATS_SUFFIX_RE, ''),
    });
    return parsed.nodeId;
  };

  for (const rawLine of body.split(LINE_TERMINATOR)) {
    const line = rawLine.trim();
    if (!line || SKIPPED_LINE_PREFIXES.some((prefix) => line.startsWith(prefix))) {
      continue;
    }

    const groups = splitEdgeLine(line);
    if (!groups) {
      registerNode(line);
      continue;
    }

    const { left, dashCondition, pipeCondition, right } = groups;
    const rawCondition = (dashCondition ?? pipeCondition ?? '').trim();

    const sourceId = registerNode(left.trim()) ?? extractNodeId(left);
    const targetId = registerNode(right.trim()) ?? extractNodeId(right);
    if (!sourceId || !targetId) {
      continue;
    }

    const { condition } = parseEdgeCondition(rawCondition);
    edges.push({ source_node_id: sourceId, target_node_id: targetId, condition });
  }

  for (const edge of edges) {
    for (const referencedId of [edge.source_node_id, edge.target_node_id]) {
      if (!nodes.has(referencedId)) {
        nodes.set(referencedId, {
          node_id: referencedId,
          node_type: 'evidence_gatherer',
          label: referencedId,
        });
      }
    }
  }

  return {
    tree_id: treeId,
    ...pruneDisconnected(nodes, edges),
  };
};

/**
 * Keeps only the connected component containing the primary root. Traversal is undirected
 * so converging paths (several symptoms feeding one decision) survive.
 */
const pruneDisconnected = (
  nodes: Map<string, DecisionNodeView>,
  edges: DecisionEdgeView[]
): { nodes: DecisionNodeView[]; edges: DecisionEdgeView[] } => {
  const targets = new Set(edges.map((edge) => edge.target_node_id));
  const roots = [...nodes.keys()].filter((nodeId) => !targets.has(nodeId));
  if (roots.length <= 1) {
    return { nodes: [...nodes.values()], edges };
  }

  const symptomRoots = roots.filter((nodeId) => nodes.get(nodeId)?.node_type === 'symptom');
  const root = symptomRoots.length > 0 ? symptomRoots[0] : [...roots].sort()[0];

  const adjacency = new Map<string, Set<string>>();
  const link = (from: string, to: string) => {
    const neighbours = adjacency.get(from) ?? new Set<string>();
    neighbours.add(to);
    adjacency.set(from, neighbours);
  };
  for (const edge of edges) {
    link(edge.source_node_id, edge.target_node_id);
    link(edge.target_node_id, edge.source_node_id);
  }

  const connected = new Set<string>();
  const queue = [root];
  while (queue.length > 0) {
    const nodeId = queue.pop()!;
    if (connected.has(nodeId)) {
      continue;
    }
    connected.add(nodeId);
    for (const neighbour of adjacency.get(nodeId) ?? []) {
      if (!connected.has(neighbour)) {
        queue.push(neighbour);
      }
    }
  }

  return {
    nodes: [...nodes.values()].filter((node) => connected.has(node.node_id)),
    edges: edges.filter(
      (edge) => connected.has(edge.source_node_id) && connected.has(edge.target_node_id)
    ),
  };
};

/** Serializes evidence-node descriptions back to the `<node_id>: <description>` form. */
export const serializeEvidenceMetadata = (tree: DecisionTreeView): string[] =>
  tree.nodes.flatMap((node) =>
    node.node_type === 'evidence_gatherer' && node.node_metadata?.description
      ? [`${node.node_id}: ${node.node_metadata.description}`]
      : []
  );

/** Parses stored Mermaid and reapplies persisted evidence metadata. */
export const parseStoredDecisionTree = (
  mermaid: string,
  treeId: string,
  metadata: string[] = []
): DecisionTreeView => {
  const tree = parseMermaidDecisionTree(mermaid, treeId);
  applyEvidenceMetadata(tree, metadata);
  return tree;
};

/** Attaches `<node_id>: <description>` entries onto their evidence nodes, in place. */
export const applyEvidenceMetadata = (tree: DecisionTreeView, entries: string[]): void => {
  if (entries.length === 0) {
    return;
  }
  const nodesById = new Map(tree.nodes.map((node) => [node.node_id, node]));
  for (const entry of entries) {
    const separator = entry.indexOf(':');
    if (separator === -1) {
      continue;
    }
    const nodeId = entry.slice(0, separator).trim();
    const description = entry.slice(separator + 1).trim();
    const node = nodesById.get(nodeId);
    if (node && description) {
      node.node_metadata = { description };
    }
  }
};
