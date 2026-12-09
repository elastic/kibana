/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Path from 'path';
import { createCipheriv, createHash } from 'crypto';
import { gzipSync } from 'zlib';
import AdmZip from 'adm-zip';
import Fs from 'fs/promises';
import type { ToolingLog } from '@kbn/tooling-log';
import {
  getSecurityLabsArtifactName,
  getSecurityLabsLegacyDateVersion,
  LATEST_MANIFEST_FORMAT_VERSION,
} from '@kbn/product-doc-common';
import { getSecurityLabsMappings } from '../artifact/mappings';
import { getSecurityLabsManifest } from '../artifact/manifest';
import type { SemanticTextMapping } from '../artifact/semantic_text';

// Obfuscation only, not security: keeps antivirus software from flagging the malware research
// in the content (same scheme as @kbn/ai-security-labs-content). Must match the product_doc_base
// installer.
const contentCipherAlgorithm = 'aes-256-ecb';
const contentCipherKey = createHash('sha256').update('ELASTIC').digest();

/**
 * Gzips then encrypts a content file, so the artifact keeps the size of the plaintext one.
 */
export const encryptContentFile = (content: Buffer): Buffer => {
  const cipher = createCipheriv(contentCipherAlgorithm, contentCipherKey, null);
  return Buffer.concat([cipher.update(gzipSync(content)), cipher.final()]);
};

/**
 * Creates the final artifact zips containing mappings, manifest, and content chunks.
 *
 * Writes an encrypted artifact (`security-labs-encrypted-*`, `.ndjson.enc` content files) for
 * Kibana versions that can decrypt it, and a plaintext artifact for those that cannot.
 *
 * For timestamped ELSER builds, also writes legacy `YYYY.MM.DD` alias zips, one plaintext and
 * one encrypted, for Kibana 9.3-9.5 BWC (date-only parsers from
 * https://github.com/elastic/kibana/pull/246099). Jina / non-ELSER builds do not
 * get aliases.
 */
export const createArtifact = async ({
  buildFolder,
  targetFolder,
  version,
  inferenceId,
  semanticTextMapping,
  log,
}: {
  buildFolder: string;
  targetFolder: string;
  version: string;
  inferenceId?: string;
  semanticTextMapping?: SemanticTextMapping;
  log: ToolingLog;
}) => {
  log.info(
    `Starting to create artifact from build folder [${buildFolder}] into target [${targetFolder}]`
  );

  await Fs.mkdir(targetFolder, { recursive: true });

  const mappings = getSecurityLabsMappings(semanticTextMapping);
  const mappingFileContent = Buffer.from(JSON.stringify(mappings, undefined, 2), 'utf-8');
  const manifest = getSecurityLabsManifest({
    version,
    formatVersion: LATEST_MANIFEST_FORMAT_VERSION,
  });
  const manifestFileContent = Buffer.from(JSON.stringify(manifest, undefined, 2), 'utf-8');

  const contentFileNames = (await Fs.readdir(buildFolder)).sort();
  const contentFiles = await Promise.all(
    contentFileNames.map(async (name) => ({
      name,
      content: await Fs.readFile(Path.join(buildFolder, name)),
    }))
  );

  const writeArtifact = (artifactName: string, encrypted: boolean) => {
    const zip = new AdmZip();
    zip.addFile('mappings.json', mappingFileContent);
    zip.addFile('manifest.json', manifestFileContent);
    contentFiles.forEach(({ name, content }) => {
      if (encrypted) {
        zip.addFile(`content/${name}.enc`, encryptContentFile(content));
      } else {
        zip.addFile(`content/${name}`, content);
      }
    });
    const artifactPath = Path.join(targetFolder, artifactName);
    zip.writeZip(artifactPath);
    log.info(`Finished creating artifact [${artifactName}]`);
    return artifactPath;
  };

  const encryptedArtifactPath = writeArtifact(
    getSecurityLabsArtifactName({ version, inferenceId, encrypted: true }),
    true
  );

  const artifactName = getSecurityLabsArtifactName({ version, inferenceId });
  const artifactPath = writeArtifact(artifactName, false);

  // ELSER-only legacy date aliases for Kibana 9.3-9.5 BWC (#246099), which only parse
  // date-only names. The encrypted alias is for 9.4/9.5 patches that read encrypted artifacts.
  // Same naming rules as getSecurityLabsArtifactName: default ELSER has no `--` suffix.
  const legacyDateVersion = getSecurityLabsLegacyDateVersion(version);
  const isDefaultElserArtifact = artifactName === getSecurityLabsArtifactName({ version });
  if (legacyDateVersion && isDefaultElserArtifact) {
    for (const [sourcePath, encrypted] of [
      [artifactPath, false],
      [encryptedArtifactPath, true],
    ] as const) {
      const legacyArtifactName = getSecurityLabsArtifactName({
        version: legacyDateVersion,
        encrypted,
      });
      await Fs.copyFile(sourcePath, Path.join(targetFolder, legacyArtifactName));
      log.info(
        `Also wrote legacy date-only ELSER alias [${legacyArtifactName}] for Kibana 9.3-9.5 BWC`
      );
    }
  }

  // Dev-friendly local repository index for `file://` testing.
  // List every zip currently in the target folder so multi-inference builds
  // (ELSER + Jina) share one index.xml.
  const zipFiles = (await Fs.readdir(targetFolder)).filter((name) => name.endsWith('.zip')).sort();
  const contentsXml = zipFiles
    .map((name) => `  <Contents>\n    <Key>${name}</Key>\n  </Contents>`)
    .join('\n');
  const indexXml =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">\n` +
    `  <Name>kibana-knowledge-base-artifacts</Name>\n` +
    `  <IsTruncated>false</IsTruncated>\n` +
    `${contentsXml}\n` +
    `</ListBucketResult>\n`;
  await Fs.writeFile(Path.join(targetFolder, 'index.xml'), indexXml, 'utf-8');
};
