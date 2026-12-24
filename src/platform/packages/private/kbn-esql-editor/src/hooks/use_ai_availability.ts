/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useEffect, useState } from 'react';
import { AI_AVAILABILITY_ROUTE } from '@kbn/esql-types';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { ESQLEditorDeps } from '../types';

type GetLicense = NonNullable<ESQLEditorDeps['esql']>['getLicense'];
type Http = ESQLEditorDeps['core']['http'];

let aiAvailable: boolean | undefined;
let aiAvailabilityRequest: Promise<boolean> | undefined;

const hasEnterpriseLicense = async (getLicense: GetLicense): Promise<boolean> => {
  try {
    const license = await getLicense();
    return Boolean(license && license.status === 'active' && license.hasAtLeast('enterprise'));
  } catch {
    return false;
  }
};

const isAiAvailableToUser = async (http: Http): Promise<boolean> => {
  const { available } = await http.get<{ available?: boolean }>(AI_AVAILABILITY_ROUTE);
  return available === true;
};

// Asked once per page load: the license first, then whether this user can call the model.
const loadAiAvailability = (getLicense: GetLicense, http: Http): Promise<boolean> => {
  aiAvailabilityRequest ??= (async () => {
    try {
      const available =
        (await hasEnterpriseLicense(getLicense)) && (await isAiAvailableToUser(http));
      aiAvailable = available;
      return available;
    } catch {
      // A failed request hides AI for now, and the next editor asks again.
      aiAvailabilityRequest = undefined;
      return false;
    }
  })();
  return aiAvailabilityRequest;
};

/** Drops the cached license and AI availability so tests can change the result. */
export const clearAiAvailabilityCache = (): void => {
  aiAvailable = undefined;
  aiAvailabilityRequest = undefined;
};

/** Whether the editor offers AI: the inference plugin, an Enterprise license, and a model the user can call. */
export const useAiAvailability = (): boolean => {
  const { esql, core } = useKibana<ESQLEditorDeps>().services;
  const getLicense = esql?.getLicense;
  const isInferenceAvailable = esql?.isInferenceAvailable ?? false;
  const { http } = core;
  const [isAvailable, setIsAvailable] = useState(aiAvailable ?? false);

  useEffect(() => {
    if (!getLicense || !isInferenceAvailable) {
      return;
    }
    let cancelled = false;
    loadAiAvailability(getLicense, http).then((available) => {
      if (!cancelled) {
        setIsAvailable(available);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [getLicense, isInferenceAvailable, http]);

  return isInferenceAvailable && isAvailable;
};
