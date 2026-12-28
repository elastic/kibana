/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Boom from '@hapi/boom';
import { cloneDeep } from 'lodash';
import type { Logger } from '@kbn/logging';
import type { SavedObjectsMigrationVersion } from '@kbn/core-saved-objects-common';
import type {
  SavedObjectUnsanitizedDoc,
  ISavedObjectTypeRegistry,
} from '@kbn/core-saved-objects-server';
import type {
  IDocumentMigrator,
  DocumentMigrateOptions,
  IsDowngradeRequiredOptions,
} from '@kbn/core-saved-objects-base-server-internal';
import { readAclFromRawSource } from '@kbn/core-saved-objects-base-server-internal';
import { modelVersionToVirtualVersion } from '@kbn/core-saved-objects-utils-server';
import type { ActiveMigrations } from './types';
import { maxVersion } from './pipelines/utils';
import { buildActiveMigrations } from './build_active_migrations';
import { DocumentUpgradePipeline, DocumentDowngradePipeline } from './pipelines';
import { downgradeRequired } from './utils';
import { TransformType } from './types';

/**
 * Puts the stored ACL back when a transform dropped it, set it to `null`, or set one with no values.
 * Transforms, such as migrations and encrypted saved object wrappers, often rebuild a document
 * without knowing about the ACL, so a rewrite would otherwise remove it. A model version can still
 * set a new ACL, but it cannot clear one. No model version may set one until the ACL it writes is
 * validated (https://github.com/elastic/kibana/issues/308416). The check uses the serializer's
 * reader, so an ACL counts as removed when a reread of the written document would find none.
 */
const keepAcl = <R extends { document: SavedObjectUnsanitizedDoc }>(
  storedAcl: SavedObjectUnsanitizedDoc['acl'],
  result: R
): R =>
  storedAcl != null && readAclFromRawSource({ acl: result.document.acl }) === undefined
    ? { ...result, document: { ...result.document, acl: storedAcl } }
    : result;

interface TransformOptions {
  convertNamespaceTypes?: boolean;
  allowDowngrade?: boolean;
  targetTypeVersion?: string;
  allowSkipClone?: boolean;
}

interface DocumentMigratorOptions {
  kibanaVersion: string;
  typeRegistry: ISavedObjectTypeRegistry;
  convertVersion?: string;
  log: Logger;
}

interface MigrationVersionParams {
  /**
   * Include deferred migrations in the migrationVersion.
   * @default true
   */
  includeDeferred?: boolean;

  /**
   * Migration type to use in the migrationVersion.
   * @default 'type'
   */
  migrationType?: 'core' | 'type';
}

/**
 * A concrete implementation of the {@link IDocumentMigrator} interface.
 */
export class DocumentMigrator implements IDocumentMigrator {
  private options: DocumentMigratorOptions;
  private migrations?: ActiveMigrations;

  /**
   * Creates an instance of DocumentMigrator.
   *
   * @param {DocumentMigratorOptions} options
   * @prop {string} kibanaVersion - The current version of Kibana
   * @prop {SavedObjectTypeRegistry} typeRegistry - The type registry to get type migrations from
   * @prop {string} convertVersion - The version of Kibana in which documents can be converted to multi-namespace types
   * @prop {Logger} log - The migration logger
   */
  constructor(options: DocumentMigratorOptions) {
    this.options = options;
    this.migrate = (...args) => this.constructor.prototype.migrate.apply(this, args);
    this.migrateAndConvert = (...args) =>
      this.constructor.prototype.migrateAndConvert.apply(this, args);
  }

  /**
   * Gets the latest pending version of each type.
   * Some migration objects won't have a latest migration version (they only contain reference transforms that are applied from other types).
   */
  public getMigrationVersion({
    includeDeferred = true,
    migrationType = 'type',
  }: MigrationVersionParams = {}): SavedObjectsMigrationVersion {
    if (!this.migrations) {
      throw new Error('Migrations are not ready. Make sure prepareMigrations is called first.');
    }

    return Object.entries(this.migrations).reduce<SavedObjectsMigrationVersion>(
      (acc, [type, { latestVersion, immediateVersion }]) => {
        const version = includeDeferred ? latestVersion : immediateVersion;
        const latestMigrationVersion =
          migrationType === 'core' ? version.core : maxVersion(version.migrate, version.convert);

        if (latestMigrationVersion) {
          acc[type] = latestMigrationVersion;
        }
        return acc;
      },
      {}
    );
  }

  /**
   * Prepares active migrations and document transformer function.
   */
  public prepareMigrations() {
    const { typeRegistry, kibanaVersion, log, convertVersion } = this.options;
    this.migrations = buildActiveMigrations({
      typeRegistry,
      kibanaVersion,
      log,
      convertVersion,
    });
  }

  /**
   * Migrates a document to the latest version.
   */
  public migrate(
    doc: SavedObjectUnsanitizedDoc,
    {
      allowDowngrade = false,
      targetTypeVersion,
      allowSkipClone = false,
    }: DocumentMigrateOptions = {}
  ): SavedObjectUnsanitizedDoc {
    const { document } = this.transform(doc, {
      allowDowngrade,
      targetTypeVersion,
      allowSkipClone,
    });
    return document;
  }

  /**
   * Migrates a document to the latest version and applies type conversions if applicable. Also returns any additional document(s) that may
   * have been created during the transformation process.
   */
  public migrateAndConvert(doc: SavedObjectUnsanitizedDoc): SavedObjectUnsanitizedDoc[] {
    const { document, additionalDocs } = this.transform(doc, {
      convertNamespaceTypes: true,
      allowDowngrade: false,
    });
    return [document, ...additionalDocs];
  }

  /**
   * Returns true if the provided document has a higher version that the `targetTypeVersion`
   * (defaulting to the last known version), false otherwise.
   */
  public isDowngradeRequired(
    doc: SavedObjectUnsanitizedDoc,
    { targetTypeVersion }: IsDowngradeRequiredOptions = {}
  ): boolean {
    if (!this.migrations) {
      throw new Error('Migrations are not ready. Make sure prepareMigrations is called first.');
    }
    const typeMigrations = this.migrations[doc.type];
    return downgradeRequired(doc, typeMigrations?.latestVersion ?? {}, targetTypeVersion);
  }

  private transform(
    doc: SavedObjectUnsanitizedDoc,
    {
      convertNamespaceTypes = false,
      allowDowngrade = false,
      targetTypeVersion,
      allowSkipClone = false,
    }: TransformOptions = {}
  ) {
    if (!this.migrations) {
      throw new Error('Migrations are not ready. Make sure prepareMigrations is called first.');
    }
    const typeMigrations = this.migrations[doc.type];
    // Copied before the pipeline runs, because a pipeline that skips cloning lets a transform change
    // `doc.acl` in place.
    const storedAcl = doc.acl == null ? doc.acl : cloneDeep(doc.acl);

    // When the document has no typeMigrationVersion (e.g. created via the deprecated SO HTTP API),
    // use the type's version guesser—if one was registered—to synthesize a starting version so
    // that the appropriate migrations are applied rather than skipping all of them.
    // The guesser may return either a model version number (converted to a virtual semver) or a
    // semver string directly (required when the type has legacy migrations in its history).
    const effectiveDoc = (() => {
      if (doc.typeMigrationVersion != null || !typeMigrations?.typeVersionGuesser) {
        return doc;
      }
      const guessed = typeMigrations.typeVersionGuesser(doc);
      const typeMigrationVersion =
        typeof guessed === 'number' ? modelVersionToVirtualVersion(guessed) : guessed;
      return { ...doc, typeMigrationVersion };
    })();

    if (downgradeRequired(effectiveDoc, typeMigrations?.latestVersion ?? {}, targetTypeVersion)) {
      const currentVersion =
        effectiveDoc.typeMigrationVersion ?? effectiveDoc.migrationVersion?.[effectiveDoc.type];
      const latestVersion =
        targetTypeVersion ??
        this.migrations[effectiveDoc.type].latestVersion[TransformType.Migrate];
      if (!allowDowngrade) {
        throw Boom.badData(
          `Document "${effectiveDoc.id}" belongs to a more recent version of Kibana [${currentVersion}] when the last known version is [${latestVersion}].`
        );
      }
      return keepAcl(
        storedAcl,
        this.transformDown(effectiveDoc, {
          targetTypeVersion: latestVersion!,
          allowSkipClone,
        })
      );
    } else {
      return keepAcl(
        storedAcl,
        this.transformUp(effectiveDoc, {
          convertNamespaceTypes,
          targetTypeVersion,
          allowSkipClone,
        })
      );
    }
  }

  private transformUp(
    doc: SavedObjectUnsanitizedDoc,
    {
      convertNamespaceTypes,
      targetTypeVersion,
      allowSkipClone,
    }: { convertNamespaceTypes: boolean; targetTypeVersion?: string; allowSkipClone?: boolean }
  ) {
    if (!this.migrations) {
      throw new Error('Migrations are not ready. Make sure prepareMigrations is called first.');
    }

    const pipeline = new DocumentUpgradePipeline({
      document: doc,
      targetTypeVersion,
      migrations: this.migrations,
      kibanaVersion: this.options.kibanaVersion,
      convertNamespaceTypes,
      allowSkipClone,
    });
    const { document, additionalDocs } = pipeline.run();

    return { document, additionalDocs };
  }

  private transformDown = (
    doc: SavedObjectUnsanitizedDoc,
    { targetTypeVersion, allowSkipClone }: { targetTypeVersion: string; allowSkipClone?: boolean }
  ) => {
    if (!this.migrations) {
      throw new Error('Migrations are not ready. Make sure prepareMigrations is called first.');
    }

    const pipeline = new DocumentDowngradePipeline({
      document: doc,
      targetTypeVersion,
      typeTransforms: this.migrations[doc.type],
      allowSkipClone,
      kibanaVersion: this.options.kibanaVersion,
    });
    const { document } = pipeline.run();
    const additionalDocs: SavedObjectUnsanitizedDoc[] = [];
    return { document, additionalDocs };
  };
}
