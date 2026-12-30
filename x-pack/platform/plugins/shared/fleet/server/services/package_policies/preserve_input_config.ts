/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { cloneDeep } from 'lodash';

import type { NewPackagePolicyInput, NewPackagePolicyInputStream } from '../../../common/types';
import { getInputEffectiveName } from '../../../common/services';

const getExactInputKey = (input: NewPackagePolicyInput): string =>
  JSON.stringify([input.policy_template ?? '', input.type, getInputEffectiveName(input)]);

const getLegacyInputKey = (input: NewPackagePolicyInput): string =>
  JSON.stringify([input.type, getInputEffectiveName(input)]);

const getStreamKey = (stream: NewPackagePolicyInputStream): string | undefined => {
  const dataset = stream.data_stream?.dataset;
  if (!dataset) {
    return undefined;
  }
  return JSON.stringify([stream.data_stream.type ?? '', dataset]);
};

const indexUnique = <T>(
  items: ReadonlyArray<T>,
  getKey: (item: T) => string | undefined
): { byKey: Map<string, T>; duplicateKeys: Set<string> } => {
  const byKey = new Map<string, T>();
  const duplicateKeys = new Set<string>();

  for (const item of items) {
    const key = getKey(item);
    if (key === undefined || duplicateKeys.has(key)) {
      continue;
    }
    if (byKey.has(key)) {
      byKey.delete(key);
      duplicateKeys.add(key);
      continue;
    }
    byKey.set(key, item);
  }

  return { byKey, duplicateKeys };
};

const preserveStreamConfig = (
  newStreams: NewPackagePolicyInputStream[],
  existingStreams?: ReadonlyArray<NewPackagePolicyInputStream>
): NewPackagePolicyInputStream[] => {
  if (!newStreams.length || !existingStreams?.length) {
    return newStreams;
  }

  const existingByKey = indexUnique(existingStreams, getStreamKey).byKey;
  const newByKey = indexUnique(newStreams, getStreamKey).byKey;

  let changed = false;
  const updatedStreams = newStreams.map((newStream) => {
    const key = getStreamKey(newStream);
    if (!key || newStream.config !== undefined || !newByKey.has(key)) {
      return newStream;
    }

    const matchedStream = existingByKey.get(key);
    if (matchedStream?.config == null) {
      return newStream;
    }

    changed = true;
    return {
      ...newStream,
      config: cloneDeep(matchedStream.config),
    };
  });

  return changed ? updatedStreams : newStreams;
};

/**
 * Carries over input- and stream-level `config` from existing policy inputs onto rebuilt simplified inputs when identities match unambiguously.
 */
export const preserveInputConfig = (
  newInputs: NewPackagePolicyInput[],
  existingInputs?: ReadonlyArray<NewPackagePolicyInput>
): NewPackagePolicyInput[] => {
  if (!newInputs.length || !existingInputs?.length) {
    return newInputs;
  }

  const existingExact = indexUnique(existingInputs, getExactInputKey);
  const newExact = indexUnique(newInputs, getExactInputKey);
  const existingLegacy = indexUnique(existingInputs, getLegacyInputKey);
  const newLegacy = indexUnique(newInputs, getLegacyInputKey);

  let changed = false;
  const updatedInputs = newInputs.map((newInput) => {
    const exactKey = getExactInputKey(newInput);
    let matchedExisting = newExact.byKey.has(exactKey)
      ? existingExact.byKey.get(exactKey)
      : undefined;

    if (
      !matchedExisting &&
      newInput.policy_template &&
      !existingExact.duplicateKeys.has(exactKey)
    ) {
      const legacyKey = getLegacyInputKey(newInput);
      const legacyCandidate = newLegacy.byKey.has(legacyKey)
        ? existingLegacy.byKey.get(legacyKey)
        : undefined;
      if (legacyCandidate && !legacyCandidate.policy_template) {
        matchedExisting = legacyCandidate;
      }
    }

    if (!matchedExisting) {
      return newInput;
    }

    const updatedStreams = preserveStreamConfig(newInput.streams, matchedExisting.streams);
    const preservedConfig =
      newInput.config === undefined && matchedExisting.config != null
        ? cloneDeep(matchedExisting.config)
        : undefined;

    if (preservedConfig === undefined && updatedStreams === newInput.streams) {
      return newInput;
    }

    changed = true;
    return {
      ...newInput,
      ...(preservedConfig !== undefined ? { config: preservedConfig } : {}),
      streams: updatedStreams,
    };
  });

  return changed ? updatedInputs : newInputs;
};
