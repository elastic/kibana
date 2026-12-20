/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '@kbn/connector-specs';
import type { ActionDrift, ActionFieldChange } from '../drift_types';
import { preferredOperationsOf } from '../../shared/common/manifest';
import { readFixtures } from '../../shared/common/fixtures';
import { offlineFetch, SILENT_LOG } from '../../shared/common/vendor_api_files';
import { loadVendorSpecs } from '../../shared/spec/load_vendor_specs';
import { visitActions } from '../../record_connectors/response_checks/check_response_handling';
import type { EnumValueTarget } from '../../record_connectors/response_checks/check_enum_values';
import {
  checkEnumValues,
  enumValueKey,
} from '../../record_connectors/response_checks/check_enum_values';

const NEW_VALUES = 'new values: ';

const isEnumAddition = ({ newValues }: ActionFieldChange): boolean =>
  newValues !== undefined && newValues.length > 0;

// `METHOD /path` of the operation in the committed snapshot, and where the latest spec moved it.
const operationsOf = (
  { operations }: ActionDrift,
  { operation }: ActionFieldChange
): readonly string[] => {
  const moved = operations.find((entry) => entry.operation === operation)?.latest;
  const [method = ''] = operation.split(' ');
  return moved?.status === 'moved' ? [operation, `${method} ${moved.path}`] : [operation];
};

// The change without the values that were verified, and none when nothing else changed.
const withoutVerified = (
  change: ActionFieldChange,
  verified: ReadonlySet<string>
): ActionFieldChange | undefined => {
  const remaining = (change.newValues ?? []).filter(
    (value) => !verified.has(enumValueKey(change.operation, change.field, value))
  );
  if (remaining.length === (change.newValues ?? []).length) {
    return change;
  }
  const changes = change.changes.flatMap((text) =>
    !text.startsWith(NEW_VALUES)
      ? [text]
      : remaining.length > 0
        ? [`${NEW_VALUES}${remaining.join(', ')}`]
        : []
  );
  if (changes.length === 0) {
    return undefined;
  }
  const { newValues: _verified, ...rest } = change;
  return { ...rest, changes, ...(remaining.length > 0 ? { newValues: remaining } : {}) };
};

/**
 * Drops the new values of a response enum that an action handles from the field changes it
 * reports, when the action runs without failing against responses holding each of them. Whether
 * it reads the field to branch on it or only passes it along isn't something the recording can
 * tell apart, so the handler is run on the values instead. Values it doesn't reach, or can't be
 * checked, stay reported.
 *
 * @param directory The connector's `vendor_api` folder regenerated from the specs the changes
 * are to, which the actions run against.
 */
export const verifyEnumValues = async ({
  connector,
  directory,
  actions,
}: {
  readonly connector: ConnectorSpec;
  readonly directory: string;
  readonly actions: readonly ActionDrift[];
}): Promise<readonly ActionDrift[]> => {
  const targetsOf = new Map<string, EnumValueTarget[]>(
    actions.flatMap((action) => {
      const targets = (action.fieldChanges ?? []).filter(isEnumAddition).map((change) => ({
        operation: change.operation,
        operations: operationsOf(action, change),
        field: change.field,
        values: change.newValues ?? [],
        ...(change.newValueType ? { valueType: change.newValueType } : {}),
      }));
      return targets.length > 0 ? [[action.action, targets] as const] : [];
    })
  );
  if (targetsOf.size === 0) {
    return actions;
  }
  const verifiedBy = new Map<string, Set<string>>();
  try {
    const { manifest, specs, pagination } = await loadVendorSpecs({
      directory,
      fetchText: offlineFetch('verifying enum values runs offline from the regenerated artifacts'),
      log: SILENT_LOG,
    });
    await visitActions(
      {
        connector,
        specs,
        fixtures: await readFixtures(directory),
        pagination,
        preferredOperations: preferredOperationsOf(manifest),
      },
      [...targetsOf.keys()],
      async (action, underCheck) => {
        verifiedBy.set(action, await checkEnumValues(underCheck, targetsOf.get(action) ?? []));
      }
    );
  } catch {
    // The changes stay reported, as for a value the action never reached.
    return actions;
  }
  return actions.map((action) => {
    const verified = verifiedBy.get(action.action);
    if (!verified || !action.fieldChanges) {
      return action;
    }
    return {
      ...action,
      fieldChanges: action.fieldChanges.flatMap((change) => {
        const kept = withoutVerified(change, verified);
        return kept ? [kept] : [];
      }),
    };
  });
};
