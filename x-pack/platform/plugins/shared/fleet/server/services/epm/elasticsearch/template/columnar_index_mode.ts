/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  LOGSDB_COLUMNAR_INDEX_MODE,
  getLogsdbColumnarNotReadyDataStreams,
  getLogsdbColumnarReadiness,
  getRegistryDataStreamAssetBaseName,
  isLogsdbColumnarDefault,
  isLogsdbColumnarReady,
  isLogsdbDataStream,
} from '../../../../../common/services';
import type { ColumnarPackageInfo } from '../../../../../common/services/columnar_index_mode';
import type { Installation, RegistryDataStream } from '../../../../types';

type ColumnarPackage = ColumnarPackageInfo & { data_streams?: RegistryDataStream[] };

function allLogsReady(packageInfo: ColumnarPackage, fallback: RegistryDataStream[] = []): boolean {
  const logs = (packageInfo.data_streams ?? fallback).filter(isLogsdbDataStream);
  return logs.length > 0 && getLogsdbColumnarNotReadyDataStreams(packageInfo, logs).length === 0;
}

/**
 * The index mode of each logs data stream of a package, keyed by its index template name:
 * `logsdb_columnar` when the installation is on it and every toggleable logs data stream of the
 * package is ready for it.
 *
 * An existing installation follows the choice stored on it unless an upgrade or downgrade leaves a
 * logs data stream not ready, in which case all streams fall back together to LogsDB.
 */
export function resolveColumnarIndexModes({
  packageInfo,
  installedPackageInfo,
  dataStreams,
  installedPkg,
}: {
  packageInfo: ColumnarPackage;
  installedPackageInfo?: ColumnarPackage;
  dataStreams: RegistryDataStream[];
  installedPkg?: Installation;
}): Map<string, string | undefined> {
  // A custom dataset can use an older policy archive. Its mappings must be ready
  // and the currently installed package must still allow the saved choice.
  const enabled = installedPkg
    ? installedPkg.logsdb_columnar_enabled === true &&
      allLogsReady(packageInfo, dataStreams) &&
      (!installedPackageInfo || allLogsReady(installedPackageInfo))
    : isLogsdbColumnarDefault(packageInfo);

  return new Map(
    dataStreams
      .filter(isLogsdbDataStream)
      .map((dataStream) => [
        getRegistryDataStreamAssetBaseName(dataStream),
        enabled && isLogsdbColumnarReady(getLogsdbColumnarReadiness(packageInfo, dataStream))
          ? LOGSDB_COLUMNAR_INDEX_MODE
          : undefined,
      ])
  );
}
