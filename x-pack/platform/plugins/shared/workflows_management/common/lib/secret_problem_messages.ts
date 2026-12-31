/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { SECRET_NAME_MAX_LENGTH } from '@kbn/secrets';
import { assertNever } from '@kbn/std';
import type { SecretUsePlace, SecretUseProblem } from '@kbn/workflows-yaml';
import { STEP_TYPES_THAT_CAN_USE_SECRETS } from '@kbn/workflows-yaml';

/** What a problem means, for a message shown at the use itself. */
const getSecretUseProblemMessage = (problem: SecretUseProblem): string => {
  switch (problem) {
    case 'misplaced':
      return i18n.translate('workflows.secrets.misplacedErrorMessage', {
        defaultMessage: 'Secrets can only be used in the inputs of {stepTypes} steps.',
        values: {
          stepTypes: new Intl.ListFormat(i18n.getLocale()).format(STEP_TYPES_THAT_CAN_USE_SECRETS),
        },
      });
    case 'anchored':
      return i18n.translate('workflows.secrets.anchoredErrorMessage', {
        defaultMessage:
          'Secrets cannot be used in a value marked with a YAML anchor (&name), which an alias can repeat anywhere.',
      });
    case 'transformed':
      return i18n.translate('workflows.secrets.transformedErrorMessage', {
        defaultMessage:
          'Secrets can only be used as they are, without filters or other expressions, in a text with no {tag} tag.',
        values: { tag: '{% %}' },
      });
    default:
      return assertNever(problem);
  }
};

const getFoundInMessage = (place: SecretUsePlace): string => {
  switch (place.kind) {
    case 'step-input':
      return i18n.translate('workflows.secrets.foundInStepInputErrorMessage', {
        defaultMessage: 'Found in step "{stepName}" ({stepType}).',
        values: { stepName: place.stepName, stepType: place.stepType },
      });
    case 'step-field':
      return i18n.translate('workflows.secrets.foundInStepFieldErrorMessage', {
        defaultMessage: 'Found in step "{stepName}", outside its inputs.',
        values: { stepName: place.stepName },
      });
    case 'section':
      return i18n.translate('workflows.secrets.foundInSectionErrorMessage', {
        defaultMessage: 'Found in "{section}".',
        values: { section: place.section },
      });
    default:
      return assertNever(place);
  }
};

/** A problem and where it is, for a message that is not shown at the use itself. */
export const describeSecretUseProblem = ({
  problem,
  place,
}: {
  problem: SecretUseProblem;
  place: SecretUsePlace;
}): string => `${getSecretUseProblemMessage(problem)} ${getFoundInMessage(place)}`;

// A name comes from the workflow as written, so it can be of any length until it is validated.
const shorten = (name: string): string =>
  name.length > SECRET_NAME_MAX_LENGTH ? `${name.slice(0, SECRET_NAME_MAX_LENGTH)}…` : name;

export const describeInvalidSecretName = (name: string): string =>
  i18n.translate('workflows.secrets.invalidNameErrorMessage', {
    defaultMessage:
      '"{name}" is not a valid secret name. A secret name has at most {maxLength} characters, starts with a lowercase letter or an underscore and contains only lowercase letters, digits and underscores.',
    values: { name: shorten(name), maxLength: SECRET_NAME_MAX_LENGTH },
  });

export const describeTooManySecrets = ({ count, max }: { count: number; max: number }): string =>
  i18n.translate('workflows.secrets.tooManyErrorMessage', {
    defaultMessage: 'This workflow uses {count} secrets. A workflow can use at most {max}.',
    values: { count, max },
  });

export const describeUnknownSecret = (name: string): string =>
  i18n.translate('workflows.secrets.unknownWarningMessage', {
    defaultMessage:
      'No secret named "{name}" exists in this space. The run fails unless it is created.',
    values: { name: shorten(name) },
  });
