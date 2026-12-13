/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { execFile } from 'child_process';
import { basename } from 'path';
import { AGENT_SESSIONS_DIR, parseAgentSessionStarted } from '../../common/agent_sessions';
import type { AuditedSandboxSession } from '../sandbox_audit';

/** Runs a bash command where the session files are: the sandbox pod, or the local file system. */
export type CommandRunner = (command: string) => Promise<{ stdout: string; exitCode: number }>;

export const MAX_RETURNED_SESSIONS = 5;
/** Messages shown above and below the best matching message of a session. */
export const CONTEXT_LINES = 20;
/** Matching lines listed for each returned session. */
export const MAX_HIT_LINES = 10;
const HIT_PREVIEW_CHARS = 120;
const MAX_MATCH_LINES_PER_TERM = 500;
const MATCH_EXCERPT_RADIUS = 200;
const CONTEXT_LINE_CHARS = 160;
const COMMAND_TIMEOUT_MS = 30_000;

/** Runs commands in a sandbox session. The sandbox executes them as `bash -c <command>`. */
export const createSandboxCommandRunner =
  (session: AuditedSandboxSession): CommandRunner =>
  async (command) => {
    const result = await session.runCommand({
      command,
      directory: '/workspace',
      timeout_seconds: COMMAND_TIMEOUT_MS / 1000,
    });
    return { stdout: result.stdout, exitCode: result.exit_code };
  };

/** Runs commands on this machine. Used when the recall agent is evaluated on its own. */
export const createLocalCommandRunner = (): CommandRunner => (command) =>
  new Promise((resolve) => {
    execFile(
      'bash',
      ['-c', command],
      { timeout: COMMAND_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 },
      (error, stdout) =>
        resolve({
          stdout,
          exitCode: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
        })
    );
  });

export const quoteShell = (value: string): string => `'${value.replace(/'/g, `'\\''`)}'`;

/** `ripgrep` when the machine has it, `grep` otherwise: same flags, same output shape. */
const GREP = [
  'G() { if command -v rg >/dev/null 2>&1; then rg -i -n -F --no-messages -e "$1" "$2";',
  'else grep -i -n -F -e "$1" "$2"; fi; }',
].join(' ');

const countCommand = (term: string, dir: string): string =>
  [
    'if command -v rg >/dev/null 2>&1;',
    `then rg -i -c -F --no-messages -e ${quoteShell(term)} ${quoteShell(dir)};`,
    `else grep -r -i -c -F -e ${quoteShell(term)} ${quoteShell(dir)} | grep -v ':0$'; fi`,
  ].join(' ');

const lineNumbersCommand = (terms: string[], file: string): string =>
  [
    GREP,
    ...terms.map(
      (term, index) =>
        `G ${quoteShell(term)} ${quoteShell(file)} | cut -d: -f1 | head -n ${MAX_MATCH_LINES_PER_TERM} | sed 's/^/${index}:/'`
    ),
  ].join('\n');

const windowCommand = (file: string, from: number, to: number): string =>
  `sed -n ${quoteShell(from > 1 ? `1p;${from},${to}p` : `1,${to}p`)} ${quoteShell(file)}`;

const previewCommand = (file: string, lines: number[]): string =>
  `awk ${quoteShell(`NR==1 || ${lines.map((line) => `NR==${line}`).join(' || ')} { print NR "\t" substr($0, 1, ${HIT_PREVIEW_CHARS}) }`)} ${quoteShell(file)}`;

export interface RecalledSessionLine {
  line: number;
  text: string;
}

export interface RecalledHitLine {
  line: number;
  /** The searched terms this line contains. */
  terms: string[];
  /** The start of the line. Read the file around `line` for the whole message. */
  preview: string;
}

export interface RecalledSession {
  /** Full path of the session file. */
  file_path: string;
  /** The trace id of the recorded session. */
  session_id: string;
  started_at?: string;
  matched_terms: string[];
  /** For each matched term, the number of lines of the file that contain it. */
  term_hits: Record<string, number>;
  /** Number of lines (messages) of the file that match at least one term. */
  matching_lines: number;
  /** The lines matching the most distinct terms, best first. */
  hit_lines: RecalledHitLine[];
  /** Set only when context lines are requested: the line matching the most terms. */
  matched_line?: number;
  /** Set only when context lines are requested: the matched line and the lines around it. */
  lines?: RecalledSessionLine[];
}

export interface AgentSessionSearchResult {
  total_matching_sessions: number;
  sessions: RecalledSession[];
}

const excerptAround = (text: string, terms: string[]): string => {
  const lower = text.toLowerCase();
  const positions = terms.map((term) => lower.indexOf(term.toLowerCase())).filter((at) => at >= 0);
  const at = positions.length > 0 ? Math.min(...positions) : 0;
  const start = Math.max(0, at - MATCH_EXCERPT_RADIUS);
  const end = at + MATCH_EXCERPT_RADIUS;
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
};

const parseCounts = (stdout: string): Array<[string, number]> =>
  stdout.split('\n').flatMap((row): Array<[string, number]> => {
    const at = row.lastIndexOf(':');
    const count = Number(row.slice(at + 1));
    return at > 0 && Number.isInteger(count) && count > 0 ? [[row.slice(0, at), count]] : [];
  });

/**
 * Greps the session files for literal terms, case-insensitively. Sessions rank by how many distinct
 * terms they contain, then by how many lines match. For each of the best sessions it returns the
 * file path, how many lines each term hit, and the lines that match the most terms, with the start
 * of each line. The caller reads the file itself. With `contextLines` it also returns the best line
 * and that many lines on each side of it.
 */
export const searchAgentSessions = async ({
  runner,
  terms,
  dir = AGENT_SESSIONS_DIR,
  limit = MAX_RETURNED_SESSIONS,
  contextLines = 0,
}: {
  runner: CommandRunner;
  terms: string[];
  dir?: string;
  limit?: number;
  contextLines?: number;
}): Promise<AgentSessionSearchResult> => {
  const uniqueTerms = [...new Set(terms.map((term) => term.trim()).filter(Boolean))];
  const perTerm = await Promise.all(
    uniqueTerms.map(async (term) => parseCounts((await runner(countCommand(term, dir))).stdout))
  );

  const byFile = new Map<string, { terms: Map<number, number>; lines: number }>();
  perTerm.forEach((counts, index) => {
    for (const [file, count] of counts) {
      if (basename(file).startsWith('.')) continue;
      const entry = byFile.get(file) ?? { terms: new Map<number, number>(), lines: 0 };
      entry.terms.set(index, count);
      entry.lines += count;
      byFile.set(file, entry);
    }
  });

  const ranked = [...byFile.entries()]
    .sort(
      ([fileA, a], [fileB, b]) =>
        b.terms.size - a.terms.size || b.lines - a.lines || fileA.localeCompare(fileB)
    )
    .slice(0, limit);

  const sessions = await Promise.all(
    ranked.map(async ([file, { terms: matched, lines }]): Promise<RecalledSession> => {
      const matchedIndexes = [...matched.keys()].sort((a, b) => a - b);
      const termsByLine = new Map<number, Set<number>>();
      const { stdout: numbers } = await runner(lineNumbersCommand(uniqueTerms, file));
      for (const row of numbers.split('\n')) {
        const [termIndex, lineNumber] = row.split(':').map(Number);
        if (!Number.isInteger(termIndex) || !Number.isInteger(lineNumber)) continue;
        termsByLine.set(lineNumber, (termsByLine.get(lineNumber) ?? new Set()).add(termIndex));
      }
      const bestLines = [...termsByLine.entries()]
        .sort(([lineA, a], [lineB, b]) => b.size - a.size || lineA - lineB)
        .slice(0, MAX_HIT_LINES);
      const matchedLine = bestLines[0]?.[0] ?? 1;

      const { stdout: previews } = await runner(
        previewCommand(
          file,
          bestLines.map(([line]) => line)
        )
      );
      const previewRows = previews.split('\n').map((row) => {
        const tab = row.indexOf('\t');
        return [Number(row.slice(0, tab)), row.slice(tab + 1)] as const;
      });
      const previewByLine = new Map(previewRows);

      const session: RecalledSession = {
        file_path: file,
        session_id: basename(file).replace(/\.txt$/, ''),
        started_at: parseAgentSessionStarted(previewByLine.get(1) ?? ''),
        matched_terms: matchedIndexes.map((index) => uniqueTerms[index]),
        term_hits: Object.fromEntries(
          matchedIndexes.map((index) => [uniqueTerms[index], matched.get(index) ?? 0])
        ),
        matching_lines: lines,
        hit_lines: bestLines.map(([line, lineTerms]) => ({
          line,
          terms: [...lineTerms].sort((a, b) => a - b).map((index) => uniqueTerms[index]),
          preview: previewByLine.get(line) ?? '',
        })),
      };
      if (contextLines <= 0) return session;

      const from = Math.max(2, matchedLine - contextLines);
      const to = matchedLine + contextLines;
      const { stdout } = await runner(windowCommand(file, from, to));
      const [, ...windowLines] = stdout.split('\n');
      const lineTerms = [...(termsByLine.get(matchedLine) ?? [])].map(
        (index) => uniqueTerms[index]
      );
      return {
        ...session,
        matched_line: matchedLine,
        lines: windowLines
          .filter((text, index) => text !== '' || index < windowLines.length - 1)
          .map((text, index) => {
            const line = from + index;
            return {
              line,
              text:
                line === matchedLine
                  ? excerptAround(text, lineTerms)
                  : text.length > CONTEXT_LINE_CHARS
                    ? `${text.slice(0, CONTEXT_LINE_CHARS)}…`
                    : text,
            };
          }),
      };
    })
  );

  return { total_matching_sessions: byFile.size, sessions };
};
