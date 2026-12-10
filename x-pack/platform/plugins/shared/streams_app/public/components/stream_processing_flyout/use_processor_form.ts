/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo, useState } from 'react';
import { i18n } from '@kbn/i18n';
import { uniq } from 'lodash';
import type {
  CatalogueComponentDefinition,
  CatalogueComponentSummary,
  ComponentCatalogue,
} from '@kbn/streams-schema';
import { getDefinition, listComponents } from '../../services/component_catalogue';
import type { UnitSignal } from '../../services/unit_pipeline';
import type { DraftProcessor } from '../../services/unit_processing';
import {
  createInitialObject,
  fromConfigEntries,
  toConfigEntries,
  trimItemScopes,
  validateItemScopes,
  validateValues,
  type FieldErrors,
  type ObjectValue,
} from '../component_definition_form';
import type { ProcessingStep } from './state_management/processing_flyout_machine';

/** The signals flowing through the slot that the processor type can carry. */
const flowingSignals = (
  definition: CatalogueComponentDefinition | undefined,
  targetTelemetry: readonly UnitSignal[]
): UnitSignal[] =>
  definition
    ? targetTelemetry.filter((signal) => definition.supported_telemetry.includes(signal))
    : [...targetTelemetry];

/** The signals a new processor of this type starts with. */
const defaultSignals = (
  definition: CatalogueComponentDefinition | undefined,
  targetTelemetry: readonly UnitSignal[]
): UnitSignal[] => {
  const flowing = flowingSignals(definition, targetTelemetry);
  if (!definition || flowing.length === 0) {
    return flowing;
  }
  // An instance of a `fixed` component must enable every signal the component supports.
  if (definition.telemetry_selection === 'fixed') {
    return [...definition.supported_telemetry];
  }
  const limit = definition.max_selected_telemetry;
  // Over the limit the user chooses, rather than Kibana dropping signals for them.
  return limit !== undefined && flowing.length > limit ? [] : flowing;
};

const signalsError = (
  definition: CatalogueComponentDefinition,
  signals: readonly UnitSignal[]
): string | undefined => {
  if (signals.length === 0) {
    return i18n.translate('xpack.streams.processingFlyout.editor.signalsRequired', {
      defaultMessage: 'Choose at least one signal',
    });
  }
  const limit = definition.max_selected_telemetry;
  return definition.telemetry_selection === 'configurable' &&
    limit !== undefined &&
    signals.length > limit
    ? i18n.translate('xpack.streams.processingFlyout.editor.signalsTooMany', {
        defaultMessage: 'Choose at most {limit, plural, one {# signal} other {# signals}}',
        values: { limit },
      })
    : undefined;
};

/**
 * The processor a form holds, with what is wrong with its values. There is no processor while a
 * value or the choice of signals is not acceptable. Nothing is shown or stored by this.
 */
export const buildProcessor = ({
  definition,
  opened,
  signals,
  values,
  scoped,
  context,
}: {
  definition: CatalogueComponentDefinition;
  /** The processor the form was opened with, which keeps what the form has no field for. */
  opened?: DraftProcessor;
  signals: UnitSignal[];
  values: ObjectValue;
  /** The config entries of `opened` that are scoped to a signal, which the form passes through. */
  scoped: ReturnType<typeof fromConfigEntries>['scoped'];
  context: Parameters<typeof validateValues>[2];
}): { processor?: DraftProcessor; errors: FieldErrors } => {
  const errors = validateValues(
    definition.fields,
    values,
    context,
    new Set(scoped.map(({ name }) => name))
  );
  if (Object.keys(errors).length > 0 || signalsError(definition, signals)) {
    return { errors };
  }
  return {
    errors,
    processor: {
      ...(opened ?? {}),
      type: definition.type,
      supported_telemetry: signals,
      config: toConfigEntries(definition.fields, values, scoped, signals),
    },
  };
};

export interface ProcessorForm {
  /** Processor types the catalogue offers. */
  processors: CatalogueComponentSummary[];
  type?: string;
  component?: CatalogueComponentSummary;
  definition?: CatalogueComponentDefinition;
  signals: UnitSignal[];
  /** Signals the user may pick from: those flowing here plus any the processor already enables. */
  signalOptions: UnitSignal[];
  /** The type supports none of the signals flowing here. */
  doesNotFit: boolean;
  canChooseSignals: boolean;
  /** Why the chosen signals are not acceptable, once the user has touched them or submitted. */
  signalsError?: string;
  values: ObjectValue;
  errors: FieldErrors;
  isDirty: boolean;
  /** Everything a commit needs is in place; the check may still reject it. */
  canSubmit: boolean;
  /**
   * The processor as the form has it now, for the preview. `undefined` while the form is not
   * complete or not valid. Reading it shows no errors and does not count as a submit.
   */
  draft?: DraftProcessor;
  changeType: (type: string) => void;
  setSignals: (signals: UnitSignal[]) => void;
  setValues: (values: ObjectValue) => void;
  setHasUnparsedInput: (hasUnparsedInput: boolean) => void;
  /** Shows errors the configuration service reported on fields, next to any client errors. */
  addErrors: (errors: FieldErrors) => void;
  /** Validates everything and shows what is wrong; returns the processor when nothing is. */
  validate: () => DraftProcessor | undefined;
}

/** The state of a processor being created or edited: its type, signals and configuration. */
export const useProcessorForm = ({
  catalogue,
  step,
  telemetry,
}: {
  catalogue: ComponentCatalogue;
  step?: ProcessingStep;
  telemetry: readonly UnitSignal[];
}): ProcessorForm => {
  const processors = useMemo(() => listComponents(catalogue, 'processor'), [catalogue]);
  const [type, setType] = useState<string | undefined>(
    () => step?.processor.type ?? (processors.length === 1 ? processors[0].type : undefined)
  );
  const component = processors.find((candidate) => candidate.type === type);
  const definition = type ? getDefinition(catalogue, 'processor', type) : undefined;
  const [signals, setSignalsState] = useState<UnitSignal[]>(
    () => step?.processor.supported_telemetry ?? defaultSignals(definition, telemetry)
  );
  const [signalsTouched, setSignalsTouched] = useState(false);
  // Signals an existing processor enables stay listed even when they no longer flow here. They
  // come from the processor as opened, not the current choice, so clearing the choice keeps them.
  const openedSignals = step?.processor.supported_telemetry;
  const signalOptions = useMemo(
    () => uniq([...flowingSignals(definition, telemetry), ...(openedSignals ?? [])]),
    [definition, openedSignals, telemetry]
  );
  const doesNotFit = definition !== undefined && signalOptions.length === 0;
  const canChooseSignals =
    definition?.telemetry_selection === 'configurable' && signalOptions.length > 1;
  const signalsProblem = definition && !doesNotFit ? signalsError(definition, signals) : undefined;
  const context = useMemo(
    () => ({ metadata: catalogue.metadata, telemetry: signals }),
    [catalogue.metadata, signals]
  );

  const initial = useMemo(() => fromConfigEntries(step?.processor.config), [step]);
  const scopedNames = useMemo(() => new Set(initial.scoped.map(({ name }) => name)), [initial]);
  const [values, setValuesState] = useState<ObjectValue>(() =>
    step || !definition
      ? initial.values
      : createInitialObject(definition.fields, undefined, context)
  );
  const [errors, setErrors] = useState<FieldErrors>({});
  const [submitted, setSubmitted] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [hasUnparsedInput, setHasUnparsedInput] = useState(false);

  /** Client-side errors for the form as it is now. */
  const validateForm = (
    nextValues: ObjectValue,
    nextSignals: readonly UnitSignal[]
  ): FieldErrors => {
    if (!definition) {
      return {};
    }
    const nextContext = { metadata: catalogue.metadata, telemetry: nextSignals };
    // Before the first submit, only item scopes the processor's signals no longer cover are shown.
    return submitted
      ? validateValues(definition.fields, nextValues, nextContext, scopedNames)
      : validateItemScopes(definition.fields, nextValues, nextContext);
  };

  const changeType = (nextType: string) => {
    const nextDefinition = getDefinition(catalogue, 'processor', nextType);
    const nextSignals = defaultSignals(nextDefinition, telemetry);
    setType(nextType);
    setSignalsState(nextSignals);
    setSignalsTouched(false);
    setErrors({});
    setSubmitted(false);
    setIsDirty(true);
    setValuesState(
      nextDefinition
        ? createInitialObject(nextDefinition.fields, undefined, {
            metadata: catalogue.metadata,
            telemetry: nextSignals,
          })
        : {}
    );
  };

  const setValues = (next: ObjectValue) => {
    setValuesState(next);
    setIsDirty(true);
    setErrors(validateForm(next, signals));
  };

  const setSignals = (next: UnitSignal[]) => {
    setSignalsState(next);
    setSignalsTouched(true);
    setIsDirty(true);
    if (!definition) {
      return;
    }
    const nextValues = next.length > 0 ? trimItemScopes(definition.fields, values, next) : values;
    setValuesState(nextValues);
    setErrors(validateForm(nextValues, next));
  };

  const canSubmit =
    definition !== undefined && !doesNotFit && signals.length > 0 && !hasUnparsedInput;
  const opened = step?.processor;
  const built = useMemo(
    () =>
      definition && canSubmit
        ? buildProcessor({ definition, opened, signals, values, scoped: initial.scoped, context })
        : undefined,
    [definition, canSubmit, opened, signals, values, initial, context]
  );

  const validate = (): DraftProcessor | undefined => {
    if (!definition || !type || hasUnparsedInput) {
      return undefined;
    }
    const { processor, errors: nextErrors } =
      built ??
      buildProcessor({ definition, opened, signals, values, scoped: initial.scoped, context });
    setSubmitted(true);
    setSignalsTouched(true);
    setErrors(nextErrors);
    return processor;
  };

  return {
    processors,
    type,
    component,
    definition,
    signals,
    signalOptions,
    doesNotFit,
    canChooseSignals,
    signalsError: signalsTouched ? signalsProblem : undefined,
    values,
    errors,
    isDirty: isDirty || hasUnparsedInput,
    canSubmit,
    draft: built?.processor,
    changeType,
    setSignals,
    setValues,
    setHasUnparsedInput,
    addErrors: (fieldErrors) => setErrors((current) => ({ ...current, ...fieldErrors })),
    validate,
  };
};
