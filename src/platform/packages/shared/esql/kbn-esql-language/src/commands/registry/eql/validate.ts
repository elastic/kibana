/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import { i18n } from '@kbn/i18n';
import { isMap, isSource, isStringLiteral } from '@elastic/esql';
import type {
  ESQLAst,
  ESQLAstAllCommands,
  ESQLAstEqlCommand,
  ESQLMap,
  ESQLSource,
} from '@elastic/esql/types';
import type { ESQLMessage } from '../../definitions/types';
import { errors, getMessageFromId } from '../../definitions/utils/errors';
import { validateMap } from '../../definitions/utils/validation/map';
import { validateSources } from '../../definitions/utils/validation/sources';
import type { ICommandCallbacks, ICommandContext } from '../types';
import { EQL_INDICES_OPTION, EQL_MAP_DEFINITION, EQL_METADATA_FIELDS } from './options';

const REMOTE_ENRICH_MODE = '_remote';

// Views, datasets and LET bindings are resolved by ES|QL, so the EQL engine cannot search them.
const getNonIndexTargetNames = (context?: ICommandContext): Set<string> =>
  new Set([
    ...(context?.views ?? []).map(({ name }) => name),
    ...(context?.datasets ?? []).map(({ name }) => name),
    ...(context?.namedSubqueries ?? []).map(({ name }) => name),
  ]);

const validateTargets = (sources: ESQLSource[], context?: ICommandContext): ESQLMessage[] => {
  const nonIndexTargetNames = getNonIndexTargetNames(context);
  const isNonIndexTarget = ({ prefix, index }: ESQLSource) =>
    !prefix && Boolean(index && nonIndexTargetNames.has(index.valueUnquoted));

  const nonIndexTargetMessages = sources.filter(isNonIndexTarget).map((source) =>
    errors.unexpected(
      source.location,
      i18n.translate('esqlLanguage.commands.eql.validation.nonIndexTarget', {
        defaultMessage:
          'EQL can only query indices, data streams and aliases, not ["{name}"]. Use FROM {name} instead.',
        values: { name: source.name },
      })
    )
  );

  // The other sources must be indices: views and datasets do not make a source known.
  const indexSources = sources.filter((source) => !isNonIndexTarget(source));
  const indexMessages = validateSources(
    indexSources,
    context && { ...context, views: [], datasets: [] }
  );

  return [...nonIndexTargetMessages, ...indexMessages];
};

const validateMetadata = ({ metadataFields = [] }: ESQLAstEqlCommand): ESQLMessage[] =>
  metadataFields
    .filter(({ name }) => name && !EQL_METADATA_FIELDS.includes(name))
    .map((field) =>
      getMessageFromId({
        messageId: 'unknownMetadataField',
        values: { value: field.name, availableFields: EQL_METADATA_FIELDS.join(', ') },
        locations: field.location,
      })
    );

const validateOptions = (namedParameters: ESQLMap): ESQLMessage[] => {
  const indicesEntry = namedParameters.entries.find(
    ({ key }) => isStringLiteral(key) && key.valueUnquoted.toLowerCase() === EQL_INDICES_OPTION
  );

  if (indicesEntry) {
    return [
      errors.unexpected(
        indicesEntry.key.location,
        i18n.translate('esqlLanguage.commands.eql.validation.indicesOption', {
          defaultMessage:
            'EQL does not accept the "indices" option. Put the indices before the EQL query instead.',
        })
      ),
    ];
  }

  // Option names are case-insensitive in Elasticsearch.
  const optionError = validateMap(namedParameters, EQL_MAP_DEFINITION, {
    caseInsensitiveNames: true,
  });

  return optionError ? [optionError] : [];
};

// The events reach the coordinating node, so a remote ENRICH after the command is rejected.
const validateRemoteEnrich = (command: ESQLAstEqlCommand, ast: ESQLAst): ESQLMessage[] =>
  ast
    .filter(({ name, location }) => name === 'enrich' && location.min > command.location.max)
    .flatMap(({ args: [policy] }) =>
      isSource(policy) && policy.prefix?.valueUnquoted.toLowerCase() === REMOTE_ENRICH_MODE
        ? [
            errors.unexpected(
              policy.location,
              i18n.translate('esqlLanguage.commands.eql.validation.remoteEnrich', {
                defaultMessage: 'ENRICH with the {mode} mode cannot follow an EQL command',
                values: { mode: REMOTE_ENRICH_MODE },
              })
            ),
          ]
        : []
    );

export const validate = (
  command: ESQLAstAllCommands,
  ast: ESQLAst,
  context?: ICommandContext,
  _callbacks?: ICommandCallbacks
): ESQLMessage[] => {
  const eqlCommand = command as ESQLAstEqlCommand;
  const { sources, namedParameters } = eqlCommand;

  return [
    ...validateTargets(sources, context),
    ...validateMetadata(eqlCommand),
    ...(namedParameters && isMap(namedParameters) ? validateOptions(namedParameters) : []),
    ...validateRemoteEnrich(eqlCommand, ast),
  ];
};
