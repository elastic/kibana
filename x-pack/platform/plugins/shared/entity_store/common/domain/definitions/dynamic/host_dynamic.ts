/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * The `dynamic` block of the built-in `host`: how the inventory lists hosts live from telemetry.
 * Each source is host telemetry and reads its own fields into shared columns: OTel hostmetrics and
 * the ECS system integration supply the attributes and the golden-signal metrics, and the
 * kubernetes integration supplies the cluster. Column names follow the OpenTelemetry semantic
 * conventions where one exists; ECS-only fields keep their ECS name. A starting point, expected to
 * grow source by source as the inventory is built out.
 */

import type { DynamicBlock } from './dynamic_block_schema';

export const hostDynamicBlock: DynamicBlock = {
  sources: [
    // Fields a pipeline only emits when configured (the system resource detector, cloud detectors,
    // cluster name injection) are declared anyway: absent means a null column, present means the
    // column fills in.
    {
      indexPattern: 'metrics-hostmetricsreceiver.otel-*',
      attributes: [
        { name: 'os.type', field: 'os.type' },
        { name: 'os.version', field: 'os.version' },
        { name: 'host.arch', field: 'host.arch' },
        { name: 'host.ip', field: 'host.ip' },
        { name: 'k8s.cluster.name', field: 'k8s.cluster.name' },
        { name: 'cloud.provider', field: 'cloud.provider' },
        { name: 'cloud.platform', field: 'cloud.platform' },
        { name: 'cloud.region', field: 'cloud.region' },
        { name: 'cloud.availability_zone', field: 'cloud.availability_zone' },
        { name: 'cloud.account.id', field: 'cloud.account.id' },
      ],
      // No CPU utilisation: hostmetrics reports it per state and core, which needs a derived
      // computation. Memory and network split by a dimension, each value its own query plan.
      metrics: [
        {
          name: 'system.memory.utilization',
          field: 'system.memory.utilization',
          agg: 'avg',
          filter: 'state == "used"',
          unit: 'percent',
        },
        { name: 'system.cpu.load_average.1m', field: 'system.cpu.load_average.1m', agg: 'avg' },
        {
          name: 'system.network.io.receive',
          field: 'system.network.io',
          agg: 'sum_rate',
          filter: 'direction == "receive"',
          unit: 'bytes',
        },
        {
          name: 'system.network.io.transmit',
          field: 'system.network.io',
          agg: 'sum_rate',
          filter: 'direction == "transmit"',
          unit: 'bytes',
        },
      ],
    },
    {
      indexPattern: 'metrics-system.*-*',
      attributes: [
        { name: 'os.type', field: 'host.os.type' },
        { name: 'os.name', field: 'host.os.name' },
        { name: 'os.version', field: 'host.os.version' },
        { name: 'host.os.kernel', field: 'host.os.kernel' },
        { name: 'host.arch', field: 'host.architecture', valueLabels: { aarch64: 'arm64' } },
        { name: 'host.ip', field: 'host.ip' },
        { name: 'cloud.provider', field: 'cloud.provider' },
        { name: 'cloud.platform', field: 'cloud.platform' },
        { name: 'cloud.region', field: 'cloud.region' },
        { name: 'cloud.availability_zone', field: 'cloud.availability_zone' },
        { name: 'cloud.account.id', field: 'cloud.account.id' },
      ],
      // Network rates sum every interface the integration reports, loopback included.
      metrics: [
        {
          name: 'system.cpu.utilization',
          field: 'system.cpu.total.norm.pct',
          agg: 'avg',
          unit: 'percent',
        },
        {
          name: 'system.memory.utilization',
          field: 'system.memory.actual.used.pct',
          agg: 'avg',
          unit: 'percent',
        },
        { name: 'system.cpu.load_average.1m', field: 'system.load.1', agg: 'avg' },
        {
          name: 'system.network.io.receive',
          field: 'system.network.in.bytes',
          agg: 'sum_rate',
          unit: 'bytes',
        },
        {
          name: 'system.network.io.transmit',
          field: 'system.network.out.bytes',
          agg: 'sum_rate',
          unit: 'bytes',
        },
      ],
    },
    // The system integration has no cluster concept; the kubernetes integration stamps the
    // cluster on its node metrics, whose host.name is the node.
    {
      indexPattern: 'metrics-kubernetes.node-*',
      attributes: [{ name: 'k8s.cluster.name', field: 'orchestrator.cluster.name' }],
    },
  ],
  displayLabels: [
    { name: 'host.id', label: 'Host ID' },
    { name: 'host.name', label: 'Host name' },
    { name: 'host.hostname', label: 'Hostname' },
    { name: 'os.type', label: 'Operating system' },
    { name: 'os.name', label: 'OS name' },
    { name: 'os.version', label: 'OS version' },
    { name: 'host.os.kernel', label: 'Kernel' },
    { name: 'host.arch', label: 'Architecture' },
    { name: 'host.ip', label: 'IP addresses' },
    { name: 'k8s.cluster.name', label: 'Kubernetes cluster' },
    { name: 'cloud.provider', label: 'Cloud provider' },
    { name: 'cloud.platform', label: 'Cloud platform' },
    { name: 'cloud.region', label: 'Cloud region' },
    { name: 'cloud.availability_zone', label: 'Availability zone' },
    { name: 'cloud.account.id', label: 'Cloud account' },
  ],
  // The first column leads the row and names the host. The identity ranks host.id first, so the
  // identity order would name a host by a machine id. Load average is left out: it reads only
  // against the host's core count.
  defaultColumns: [
    'host.name',
    'cloud.account.id',
    'system.cpu.utilization',
    'system.memory.utilization',
    'system.network.io.receive',
    'system.network.io.transmit',
    'last_seen',
  ],
  category: 'hosts',
};
