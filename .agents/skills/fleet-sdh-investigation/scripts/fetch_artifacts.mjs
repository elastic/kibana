#!/usr/bin/env node
/*
 * Download upload.elastic.co artifacts referenced in SDH issue text.
 *
 * Support posts artifacts in two layouts. One-line command:
 *   curl -s -L -H "Authorization: <token>" -o '<file>' "https://upload.elastic.co/d/<hash>"
 * or a block:
 *   File name: <file>
 *   You can download the file here: https://upload.elastic.co/d/<hash>.
 *   Use this Authorization Token: <token>
 *
 * The token is per upload. This script NEVER executes issue text: it extracts the token, URL and
 * file name with strict patterns, then runs curl with fixed arguments. Tokens are never printed,
 * logged, or written to the manifest. Standard library only (no node_modules); zips are extracted
 * with the system `unzip` after the archive has been listed and checked.
 *
 * Usage:
 *   node fetch_artifacts.mjs --dest DIR [--text-file FILE ...] [--dry-run] [--max-bytes N]
 * Reads issue/comment text from --text-file (repeatable) or stdin. Writes DIR/manifest.json.
 */

import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const URL_RE = /https:\/\/upload\.elastic\.co\/d\/([0-9a-f]{16,128})/;
const TOKEN_RE = /Authorization(?:\s+Token)?:\s*([A-Za-z0-9_-]{8,128})/i;
const NAME_RE = /-o\s+(?:'([^']+)'|"([^"]+)"|(\S+))/;
const FILE_NAME_RE = /^\s*File name:\s*(.+?)\s*$/i;
const UNSAFE_NAME_CHARS = /[^A-Za-z0-9._ -]/g;
// In the block layout the token follows the link directly, at most one blank line later.
const TOKEN_WINDOW_LINES = 2;

const DEFAULT_MAX_BYTES = 500 * 1024 * 1024;
const MAX_UNZIPPED_BYTES = 2 * 1024 * 1024 * 1024;
const MAX_ZIP_MEMBERS = 5000;

const digestName = (digest) => `${digest.slice(0, 8)}.bin`;

export const safeName = (raw, fallback) => {
  const base = basename(String(raw ?? '').replaceAll('\\', '/'));
  const cleaned = base
    .replace(UNSAFE_NAME_CHARS, '_')
    .replace(/^[. ]+/, '')
    .slice(0, 120);
  return cleaned || fallback;
};

/** One entry per distinct upload hash: { hash, token | null, name }. */
export const parseEntries = (text) => {
  const entries = new Map();
  let pendingName = null;
  let current = null;
  let currentLine = -1;

  text.split(/\r?\n/).forEach((line, index) => {
    const fileNameMatch = FILE_NAME_RE.exec(line);
    if (fileNameMatch) {
      // A "File name:" line starts a new block; a trailing "(note)" is not part of the name.
      pendingName = safeName(fileNameMatch[1].replace(/\(.*$/, '').trim(), '');
      current = null;
      return;
    }

    const tokenMatch = TOKEN_RE.exec(line);
    const urlMatch = URL_RE.exec(line);

    if (urlMatch) {
      const [, hash] = urlMatch;
      const nameMatch = NAME_RE.exec(line);
      const rawName = nameMatch ? nameMatch[1] ?? nameMatch[2] ?? nameMatch[3] : null;
      if (!entries.has(hash)) entries.set(hash, { hash, token: null, name: null });
      const entry = entries.get(hash);
      if (rawName && !entry.name) entry.name = safeName(rawName, digestName(hash));
      if (pendingName && !entry.name) entry.name = pendingName;
      pendingName = null;
      if (tokenMatch && !entry.token) entry.token = tokenMatch[1];
      current = entry;
      currentLine = index;
    } else if (tokenMatch && current && !current.token && index - currentLine <= TOKEN_WINDOW_LINES) {
      current.token = tokenMatch[1];
    }
  });

  return [...entries.values()].map((entry) => ({
    ...entry,
    name: entry.name || digestName(entry.hash),
  }));
};

const uniquePath = (dest, name) => {
  let path = join(dest, name);
  const dot = name.lastIndexOf('.');
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  for (let counter = 1; existsSync(path); counter++) {
    path = join(dest, `${stem}_${counter}${ext}`);
  }
  return path;
};

const download = ({ hash, token }, path, maxBytes) => {
  // The header goes through a 0600 temp file so the token never appears in argv / ps output.
  const headerDir = mkdtempSync(join(tmpdir(), 'sdh-hdr-'));
  const headerFile = join(headerDir, 'header');
  writeFileSync(headerFile, `Authorization: ${token}\n`, { mode: 0o600 });
  try {
    const result = spawnSync(
      'curl',
      [
        '-sS',
        '-L',
        '--max-time',
        '600',
        '--max-filesize',
        String(maxBytes),
        '-H',
        `@${headerFile}`,
        '-o',
        path,
        '-w',
        '%{http_code}',
        `https://upload.elastic.co/d/${hash}`,
      ],
      { encoding: 'utf8' }
    );
    if (result.error) return 'curl_unavailable';
    const httpCode = (result.stdout ?? '').trim().slice(-3);
    if (result.status !== 0 || httpCode !== '200') {
      rmSync(path, { force: true });
      // Report only the status: curl's own error text is never printed.
      return /^\d{3}$/.test(httpCode) && httpCode !== '000'
        ? `http_${httpCode}`
        : `curl_exit_${result.status}`;
    }
    return 'downloaded';
  } finally {
    rmSync(headerDir, { recursive: true, force: true });
  }
};

const unzip = (args) => spawnSync('unzip', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

/**
 * Extract a zip next to itself. The archive is listed first and refused if it has symlinks or
 * special entries, path traversal, too many members, or too many uncompressed bytes.
 * Returns { extractedTo, status }.
 */
export const extractZip = (zipPath) => {
  const names = unzip(['-Z1', zipPath]);
  if (names.error) return { extractedTo: null, status: 'unzip_unavailable' };
  if (names.status !== 0) return { extractedTo: null, status: 'not_a_zip' };

  const members = names.stdout.split('\n').filter(Boolean);
  const info = unzip(['-Z', zipPath]).stdout ?? '';
  const totals = /(\d+) files?, (\d+) bytes uncompressed/.exec(unzip(['-Zt', zipPath]).stdout ?? '');
  if (
    members.length > MAX_ZIP_MEMBERS ||
    !totals ||
    Number(totals[1]) > MAX_ZIP_MEMBERS ||
    Number(totals[2]) > MAX_UNZIPPED_BYTES
  ) {
    return { extractedTo: null, status: 'zip_too_large' };
  }

  // zipinfo lines start with the entry type: '-' file, 'd' directory, 'l' symlink, others special.
  const hasSpecialEntry = info
    .split('\n')
    .some((line) => /^[lcbps][-rwxsStTa]{2,9}\s/.test(line));
  if (hasSpecialEntry) return { extractedTo: null, status: 'zip_symlink' };

  const target = zipPath.toLowerCase().endsWith('.zip')
    ? zipPath.slice(0, -4)
    : `${zipPath}_extracted`;
  const root = resolve(target);
  const escapes = members.some((name) => {
    if (name.startsWith('/') || name.includes('\\') || name.split('/').includes('..')) return true;
    const resolved = resolve(root, name);
    return resolved !== root && !resolved.startsWith(root + sep);
  });
  if (escapes) return { extractedTo: null, status: 'zip_path_traversal' };

  mkdirSync(root, { recursive: true });
  const result = unzip(['-qq', '-o', zipPath, '-d', root]);
  if (result.status !== 0) return { extractedTo: null, status: 'unzip_failed' };
  return { extractedTo: target, status: 'extracted' };
};

const run = ({ dest, textFiles, dryRun, maxBytes }) => {
  const text = textFiles.length
    ? textFiles.map((file) => readFileSync(file, 'utf8')).join('\n')
    : readFileSync(0, 'utf8');

  mkdirSync(dest, { recursive: true });
  const manifest = parseEntries(text).map((entry) => {
    const record = { name: entry.name, hashPrefix: entry.hash.slice(0, 8), hasToken: !!entry.token };
    const existing = join(dest, entry.name);
    if (!entry.token) return { ...record, status: 'no_token' };
    if (dryRun) return { ...record, status: 'would_download' };
    if (existsSync(existing)) return { ...record, status: 'already_present', path: existing };

    const path = uniquePath(dest, entry.name);
    const status = download(entry, path, maxBytes);
    if (status !== 'downloaded') return { ...record, status };

    const downloaded = { ...record, status, path, bytes: statSync(path).size };
    if (!path.toLowerCase().endsWith('.zip')) return downloaded;
    const { extractedTo, status: extract } = extractZip(path);
    return { ...downloaded, extract, ...(extractedTo ? { extractedTo } : {}) };
  });

  writeFileSync(join(dest, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(JSON.stringify(manifest, null, 2));
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({
    options: {
      dest: { type: 'string' },
      'text-file': { type: 'string', multiple: true },
      'dry-run': { type: 'boolean', default: false },
      'max-bytes': { type: 'string' },
    },
  });
  if (!values.dest) {
    console.error('usage: fetch_artifacts.mjs --dest DIR [--text-file FILE ...] [--dry-run] [--max-bytes N]');
    process.exit(2);
  }
  run({
    dest: values.dest,
    textFiles: values['text-file'] ?? [],
    dryRun: values['dry-run'],
    maxBytes: Number(values['max-bytes'] ?? DEFAULT_MAX_BYTES),
  });
}
