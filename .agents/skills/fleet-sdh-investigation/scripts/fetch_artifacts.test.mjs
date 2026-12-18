/*
 * Tests for fetch_artifacts.mjs (parsing, zip safety and the dry-run CLI). Nothing here touches the
 * network. Run from this directory:  node --test fetch_artifacts.test.mjs
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { crc32 } from 'node:zlib';

import { extractZip, parseEntries } from './fetch_artifacts.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'fetch_artifacts.mjs');
const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);
const HASH_C = 'c'.repeat(64);
const HASH_D = 'd'.repeat(64);

const tempDirs = [];
const makeTempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'sdh-fetch-test-'));
  tempDirs.push(dir);
  return dir;
};
after(() => tempDirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

/** Build a stored (uncompressed) zip with arbitrary entry names, optionally as symlinks. */
const buildZip = (entries) => {
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const { name, data = '', symlink = false } of entries) {
    const nameBuf = Buffer.from(name);
    const dataBuf = Buffer.from(data);
    const crc = crc32(dataBuf);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x21, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(dataBuf.length, 18);
    local.writeUInt32LE(dataBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    chunks.push(local, nameBuf, dataBuf);

    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE((3 << 8) | 20, 4); // made by: Unix
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0x21, 14);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(dataBuf.length, 20);
    entry.writeUInt32LE(dataBuf.length, 24);
    entry.writeUInt16LE(nameBuf.length, 28);
    entry.writeUInt32LE(((symlink ? 0o120777 : 0o100644) << 16) >>> 0, 38);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, nameBuf);

    offset += local.length + nameBuf.length + dataBuf.length;
  }
  const centralBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, centralBuf, end]);
};

const writeZip = (dir, name, entries) => {
  const path = join(dir, name);
  writeFileSync(path, buildZip(entries));
  return path;
};

const byName = (entries) => Object.fromEntries(entries.map((entry) => [entry.name, entry]));

describe('parseEntries', () => {
  it('parses the one-line curl layout', () => {
    const text = `* curl -s -L -H "Authorization: 0123456789abcdef" -o 'diag.zip' "https://upload.elastic.co/d/${HASH_A}"`;
    assert.deepEqual(parseEntries(text), [
      { hash: HASH_A, token: '0123456789abcdef', name: 'diag.zip' },
    ]);
  });

  it('pairs name, url and token in the block layout', () => {
    const text = [
      'File name: logs.txt',
      `You can download the file here: https://upload.elastic.co/d/${HASH_A}.`,
      'Use this Authorization Token: 0123456789abcdef',
      '',
      'File name: logs_9.4.2.txt(working without issues)',
      `You can download the file here: https://upload.elastic.co/d/${HASH_B}.`,
      'Use this Authorization Token: fedcba9876543210',
    ].join('\n');
    const entries = byName(parseEntries(text));
    assert.equal(entries['logs.txt'].token, '0123456789abcdef');
    // A trailing "(note)" is not part of the file name.
    assert.equal(entries['logs_9.4.2.txt'].token, 'fedcba9876543210');
  });

  it('does not attach an unrelated token to a link that has none', () => {
    const text = [
      'File name: orphan.png',
      `You can download the file here: https://upload.elastic.co/d/${HASH_C}.`,
      '',
      'Some unrelated text',
      'Use this Authorization Token: 1111111111111111',
    ].join('\n');
    const entries = parseEntries(text);
    assert.equal(entries.length, 1);
    assert.equal(entries[0].token, null);
  });

  it('lists a repeated hash once', () => {
    const line = `curl -H "Authorization: 2222222222222222" -o logs.txt "https://upload.elastic.co/d/${HASH_D}"\n`;
    assert.equal(parseEntries(line + line).length, 1);
  });

  it('sanitizes a hostile file name and never executes issue text', () => {
    const text = `curl -H "Authorization: 0123456789abcdef" -o '../../etc/evil$(touch pwned).zip' "https://upload.elastic.co/d/${HASH_A}"; touch injected`;
    const [{ name }] = parseEntries(text);
    assert.ok(!name.includes('/') && !name.includes('$') && !name.startsWith('.'), name);
    assert.ok(!existsSync('pwned') && !existsSync('injected'));
  });

  it('ignores links on other hosts', () => {
    const text = `curl -H "Authorization: 0123456789abcdef" -o x "https://example.com/d/${HASH_A}"`;
    assert.deepEqual(parseEntries(text), []);
  });
});

describe('extractZip', () => {
  it('extracts a normal zip next to itself', () => {
    const dir = makeTempDir();
    const zip = writeZip(dir, 'good.zip', [{ name: 'a/ok.txt', data: 'y' }]);
    const { extractedTo, status } = extractZip(zip);
    assert.equal(status, 'extracted');
    assert.equal(readFileSync(join(extractedTo, 'a', 'ok.txt'), 'utf8'), 'y');
  });

  it('refuses path traversal and writes nothing outside', () => {
    const dir = makeTempDir();
    const zip = writeZip(dir, 'evil.zip', [
      { name: '../escape.txt', data: 'x' },
      { name: 'ok.txt', data: 'y' },
    ]);
    assert.deepEqual(extractZip(zip), { extractedTo: null, status: 'zip_path_traversal' });
    assert.ok(!existsSync(join(dir, 'escape.txt')));
  });

  it('refuses absolute paths', () => {
    const dir = makeTempDir();
    const zip = writeZip(dir, 'abs.zip', [{ name: '/tmp/abs.txt', data: 'x' }]);
    assert.equal(extractZip(zip).status, 'zip_path_traversal');
  });

  it('refuses symlink entries', () => {
    const dir = makeTempDir();
    const zip = writeZip(dir, 'link.zip', [
      { name: 'link', data: '/etc', symlink: true },
      { name: 'link/x.txt', data: 'x' },
    ]);
    assert.deepEqual(extractZip(zip), { extractedTo: null, status: 'zip_symlink' });
    assert.ok(!existsSync(join(dir, 'link')));
  });

  it('reports a non-zip instead of throwing', () => {
    const dir = makeTempDir();
    const path = join(dir, 'fake.zip');
    writeFileSync(path, 'not a zip');
    assert.deepEqual(extractZip(path), { extractedTo: null, status: 'not_a_zip' });
  });
});

describe('CLI (dry run)', () => {
  it('lists what it would download and never prints a token', () => {
    const dir = makeTempDir();
    const input = [
      'File name: logs.txt',
      `You can download the file here: https://upload.elastic.co/d/${HASH_A}.`,
      'Use this Authorization Token: 0123456789abcdef',
      `* curl -H "Authorization: fedcba9876543210" -o 'diag.zip' "https://upload.elastic.co/d/${HASH_B}"`,
      `See https://upload.elastic.co/d/${HASH_C} (no token)`,
    ].join('\n');
    const result = spawnSync(process.execPath, [SCRIPT, '--dest', join(dir, 'out'), '--dry-run'], {
      input,
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    assert.ok(!result.stdout.includes('0123456789abcdef') && !result.stdout.includes('fedcba9876543210'));
    const manifest = JSON.parse(readFileSync(join(dir, 'out', 'manifest.json'), 'utf8'));
    assert.deepEqual(
      manifest.map(({ name, status }) => [name, status]),
      [
        ['logs.txt', 'would_download'],
        ['diag.zip', 'would_download'],
        ['cccccccc.bin', 'no_token'],
      ]
    );
    assert.ok(!JSON.stringify(manifest).includes('0123456789abcdef'));
  });
});
