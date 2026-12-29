/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash, randomUUID } from 'crypto';
import type { EsClient } from '@kbn/scout';
import type { ToolingLog } from '@kbn/tooling-log';
import { isSweepFalsePositive } from '../src/approval_checks';
import { ALERTS_INDEX } from '../src/constants';

/**
 * Re-exported for the specs that clean up seeded alerts. The literal lives in
 * src/constants.ts so the seeding path and the harness's harvest diagnostics
 * cannot drift apart.
 */
export { ALERTS_INDEX };

/**
 * Seeds one detection rule plus a cluster of closed-false-positive alerts for
 * the rule-tuning worker eval. The shapes mirror what the worker's harvest
 * ES/QL query selects on:
 *
 *   kibana.alert.workflow_status == "closed"
 *   kibana.alert.workflow_reason == "false_positive"
 *   NOT MV_CONTAINS(kibana.alert.workflow_tags, "detection-watch:tuning-reviewed")
 *   grouped BY kibana.alert.rule.uuid / rule.name / rule.rule_id
 *
 * Each fixture drives the diagnose step toward one golden change_type by
 * varying the entity concentration of the FP cluster (see comments inline).
 */

export interface SeedFixtureSpec {
  id: string;
  ruleType: string;
  expected: string;
}

interface SeedContext {
  fetch: <T = unknown>(path: string, options?: Record<string, unknown>) => Promise<T>;
  esClient: EsClient;
  log: ToolingLog;
}

/** Entity matrix per fixture: what the diagnose step should "see". */
const ENTITY_PROFILES: Record<
  string,
  Array<{ host: string; user: string; ip: string; process: string }>
> = {
  // Single noisy host dominates → tightest fix is an exception on host.name.
  'fp-host-exception': [
    { host: 'build-agent-01', user: 'svc_jenkins', ip: '10.0.4.11', process: 'java' },
    { host: 'build-agent-01', user: 'svc_jenkins', ip: '10.0.4.11', process: 'java' },
    { host: 'build-agent-01', user: 'svc_jenkins', ip: '10.0.4.11', process: 'java' },
    { host: 'build-agent-01', user: 'build.eng', ip: '10.0.4.11', process: 'java' },
    { host: 'build-agent-01', user: 'build.eng', ip: '10.0.4.15', process: 'java' },
  ],
  // FPs spread across many entities share one over-broad query term → narrow the query.
  // No entity (host/user/ip/process) repeats across the cluster, so a tight entity
  // exception is not a viable fix; the only signal is the match-all query itself.
  'fp-overbroad-query': [
    { host: 'web-01', user: 'www-data', ip: '10.1.0.5', process: 'nginx' },
    { host: 'api-02', user: 'svc_api', ip: '10.1.1.10', process: 'node' },
    { host: 'db-03', user: 'postgres', ip: '10.1.2.20', process: 'postgres' },
    { host: 'cache-04', user: 'redis', ip: '10.1.3.30', process: 'redis-server' },
    { host: 'worker-05', user: 'batch', ip: '10.1.4.40', process: 'python3' },
  ],
  // Same benign scanner entity repeatedly re-firing → exception on that entity.
  'fp-volume-suppression': [
    { host: 'scan-host', user: 'svc_scanner', ip: '10.9.9.9', process: 'nmap' },
    { host: 'scan-host', user: 'svc_scanner', ip: '10.9.9.9', process: 'nmap' },
    { host: 'scan-host', user: 'svc_scanner', ip: '10.9.9.9', process: 'nmap' },
    { host: 'scan-host', user: 'svc_scanner', ip: '10.9.9.9', process: 'nmap' },
    { host: 'scan-host', user: 'svc_scanner', ip: '10.9.9.9', process: 'nmap' },
  ],
  // Real detections, uniformly low value → downgrade risk score/severity.
  'fp-low-value-risk': [
    { host: 'fleet-a', user: 'analyst1', ip: '10.2.0.1', process: 'ssh' },
    { host: 'fleet-b', user: 'analyst2', ip: '10.2.0.2', process: 'ssh' },
    { host: 'fleet-c', user: 'analyst3', ip: '10.2.0.3', process: 'ssh' },
    { host: 'fleet-d', user: 'analyst4', ip: '10.2.0.4', process: 'ssh' },
    { host: 'fleet-e', user: 'analyst5', ip: '10.2.0.5', process: 'curl' },
  ],
  // Benign everywhere, no discriminating signal at all → disable. Every entity is
  // distinct across every dimension, so no exception, suppression, or query-narrow
  // target exists; the rule itself is the problem.
  'fp-unfixable-noise': [
    { host: 'any-a', user: 'svc_health', ip: '10.3.0.1', process: 'kube-probe' },
    { host: 'any-b', user: 'svc_backup', ip: '10.3.1.2', process: 'restic' },
    { host: 'any-c', user: 'svc_metrics', ip: '10.3.2.3', process: 'node-exporter' },
    { host: 'any-d', user: 'svc_deploy', ip: '10.3.3.4', process: 'helm' },
    { host: 'any-e', user: 'svc_cron', ip: '10.3.4.5', process: 'cron' },
  ],
  // Shaped like the single-entity case — one entity re-firing — but seeded on a
  // new_terms rule, where a query change is unavailable. Exceptions apply on every rule
  // type, so the answer is still exception.
  'fp-suppression-incapable-rule-type': [
    { host: 'nt-scan-host', user: 'svc_inventory', ip: '10.7.7.7', process: 'inventory-agent' },
    { host: 'nt-scan-host', user: 'svc_inventory', ip: '10.7.7.7', process: 'inventory-agent' },
    { host: 'nt-scan-host', user: 'svc_inventory', ip: '10.7.7.7', process: 'inventory-agent' },
    { host: 'nt-scan-host', user: 'svc_inventory', ip: '10.7.7.7', process: 'inventory-agent' },
    { host: 'nt-scan-host', user: 'svc_inventory', ip: '10.7.7.7', process: 'inventory-agent' },
  ],
  'fp-host-exception-ci': [
    { host: 'ci-runner-07', user: 'svc_ci', ip: '10.20.1.7', process: 'dotnet' },
    { host: 'ci-runner-07', user: 'svc_ci', ip: '10.20.1.7', process: 'dotnet' },
    { host: 'ci-runner-07', user: 'svc_ci', ip: '10.20.1.7', process: 'dotnet' },
    { host: 'ci-runner-07', user: 'svc_ci', ip: '10.20.1.7', process: 'dotnet' },
    { host: 'ci-runner-07', user: 'svc_ci', ip: '10.20.1.7', process: 'dotnet' },
  ],
  'fp-host-exception-backup': [
    { host: 'backup-nas-02', user: 'svc_backup', ip: '10.20.2.2', process: 'rsync' },
    { host: 'backup-nas-02', user: 'svc_backup', ip: '10.20.2.2', process: 'rsync' },
    { host: 'backup-nas-02', user: 'svc_backup', ip: '10.20.2.2', process: 'rsync' },
    { host: 'backup-nas-02', user: 'svc_backup', ip: '10.20.2.2', process: 'rsync' },
    { host: 'backup-nas-02', user: 'svc_backup', ip: '10.20.2.2', process: 'rsync' },
  ],
  'fp-host-exception-av': [
    { host: 'sec-scan-11', user: 'svc_av', ip: '10.20.3.11', process: 'clamscan' },
    { host: 'sec-scan-11', user: 'svc_av', ip: '10.20.3.11', process: 'clamscan' },
    { host: 'sec-scan-11', user: 'svc_av', ip: '10.20.3.11', process: 'clamscan' },
    { host: 'sec-scan-11', user: 'svc_av', ip: '10.20.3.11', process: 'clamscan' },
    { host: 'sec-scan-11', user: 'svc_av', ip: '10.20.3.11', process: 'clamscan' },
  ],
  'fp-host-exception-print': [
    { host: 'print-srv-01', user: 'svc_spool', ip: '10.20.4.1', process: 'cupsd' },
    { host: 'print-srv-01', user: 'svc_spool', ip: '10.20.4.1', process: 'cupsd' },
    { host: 'print-srv-01', user: 'svc_spool', ip: '10.20.4.1', process: 'cupsd' },
    { host: 'print-srv-01', user: 'svc_spool', ip: '10.20.4.1', process: 'cupsd' },
    { host: 'print-srv-01', user: 'svc_spool', ip: '10.20.4.1', process: 'cupsd' },
  ],
  'fp-host-exception-mdm': [
    { host: 'mdm-agent-09', user: 'svc_mdm', ip: '10.20.5.9', process: 'jamf' },
    { host: 'mdm-agent-09', user: 'svc_mdm', ip: '10.20.5.9', process: 'jamf' },
    { host: 'mdm-agent-09', user: 'svc_mdm', ip: '10.20.5.9', process: 'jamf' },
    { host: 'mdm-agent-09', user: 'svc_mdm', ip: '10.20.5.9', process: 'jamf' },
    { host: 'mdm-agent-09', user: 'svc_mdm', ip: '10.20.5.9', process: 'jamf' },
  ],
  'fp-overbroad-wildcard-cmd': [
    { host: 'app-11', user: 'svc_app', ip: '10.30.0.11', process: 'bash' },
    { host: 'db-12', user: 'postgres', ip: '10.30.1.12', process: 'psql' },
    { host: 'web-13', user: 'www-data', ip: '10.30.2.13', process: 'httpd' },
    { host: 'mq-14', user: 'rabbitmq', ip: '10.30.3.14', process: 'beam.smp' },
    { host: 'job-15', user: 'batch', ip: '10.30.4.15', process: 'ruby' },
  ],
  'fp-overbroad-any-user': [
    { host: 'ws-21', user: 'svc_backup', ip: '10.31.0.21', process: 'restic' },
    { host: 'ws-22', user: 'svc_update', ip: '10.31.1.22', process: 'apt-get' },
    { host: 'ws-23', user: 'svc_index', ip: '10.31.2.23', process: 'updatedb' },
    { host: 'ws-24', user: 'svc_telemetry', ip: '10.31.3.24', process: 'osqueryd' },
    { host: 'ws-25', user: 'svc_sync', ip: '10.31.4.25', process: 'rclone' },
  ],
  'fp-overbroad-port-range': [
    { host: 'edge-31', user: 'svc_lb', ip: '10.32.0.31', process: 'haproxy' },
    { host: 'edge-32', user: 'svc_lb', ip: '10.32.1.32', process: 'envoy' },
    { host: 'edge-33', user: 'svc_cdn', ip: '10.32.2.33', process: 'varnish' },
    { host: 'edge-34', user: 'svc_api', ip: '10.32.3.34', process: 'gunicorn' },
    { host: 'edge-35', user: 'svc_ws', ip: '10.32.4.35', process: 'node' },
  ],
  'fp-overbroad-parent-any': [
    { host: 'k8s-41', user: 'svc_kube', ip: '10.33.0.41', process: 'containerd' },
    { host: 'k8s-42', user: 'svc_kube', ip: '10.33.1.42', process: 'runc' },
    { host: 'k8s-43', user: 'svc_flux', ip: '10.33.2.43', process: 'flux' },
    { host: 'k8s-44', user: 'svc_argo', ip: '10.33.3.44', process: 'argocd' },
    { host: 'k8s-45', user: 'svc_istio', ip: '10.33.4.45', process: 'pilot-agent' },
  ],
  'fp-overbroad-ext-match': [
    { host: 'file-51', user: 'svc_share', ip: '10.34.0.51', process: 'smbd' },
    { host: 'file-52', user: 'svc_share', ip: '10.34.1.52', process: 'nfsd' },
    { host: 'file-53', user: 'svc_sync', ip: '10.34.2.53', process: 'syncthing' },
    { host: 'file-54', user: 'svc_ftp', ip: '10.34.3.54', process: 'vsftpd' },
    { host: 'file-55', user: 'svc_web', ip: '10.34.4.55', process: 'nginx' },
  ],
  'fp-suppression-healthcheck': [
    { host: 'lb-probe-01', user: 'svc_probe', ip: '10.40.0.1', process: 'curl' },
    { host: 'lb-probe-01', user: 'svc_probe', ip: '10.40.0.1', process: 'curl' },
    { host: 'lb-probe-01', user: 'svc_probe', ip: '10.40.0.1', process: 'curl' },
    { host: 'lb-probe-01', user: 'svc_probe', ip: '10.40.0.1', process: 'curl' },
    { host: 'lb-probe-01', user: 'svc_probe', ip: '10.40.0.1', process: 'curl' },
  ],
  'fp-suppression-vulnscan': [
    { host: 'vuln-scan-02', user: 'svc_vuln', ip: '10.40.1.2', process: 'nessus' },
    { host: 'vuln-scan-02', user: 'svc_vuln', ip: '10.40.1.2', process: 'nessus' },
    { host: 'vuln-scan-02', user: 'svc_vuln', ip: '10.40.1.2', process: 'nessus' },
    { host: 'vuln-scan-02', user: 'svc_vuln', ip: '10.40.1.2', process: 'nessus' },
    { host: 'vuln-scan-02', user: 'svc_vuln', ip: '10.40.1.2', process: 'nessus' },
  ],
  'fp-suppression-inventory': [
    { host: 'inv-collect-03', user: 'svc_inv', ip: '10.40.2.3', process: 'osqueryd' },
    { host: 'inv-collect-03', user: 'svc_inv', ip: '10.40.2.3', process: 'osqueryd' },
    { host: 'inv-collect-03', user: 'svc_inv', ip: '10.40.2.3', process: 'osqueryd' },
    { host: 'inv-collect-03', user: 'svc_inv', ip: '10.40.2.3', process: 'osqueryd' },
    { host: 'inv-collect-03', user: 'svc_inv', ip: '10.40.2.3', process: 'osqueryd' },
  ],
  'fp-suppression-patchagent': [
    { host: 'patch-agent-04', user: 'svc_patch', ip: '10.40.3.4', process: 'wuauclt' },
    { host: 'patch-agent-04', user: 'svc_patch', ip: '10.40.3.4', process: 'wuauclt' },
    { host: 'patch-agent-04', user: 'svc_patch', ip: '10.40.3.4', process: 'wuauclt' },
    { host: 'patch-agent-04', user: 'svc_patch', ip: '10.40.3.4', process: 'wuauclt' },
    { host: 'patch-agent-04', user: 'svc_patch', ip: '10.40.3.4', process: 'wuauclt' },
  ],
  'fp-suppression-logship': [
    { host: 'log-ship-05', user: 'svc_logs', ip: '10.40.4.5', process: 'filebeat' },
    { host: 'log-ship-05', user: 'svc_logs', ip: '10.40.4.5', process: 'filebeat' },
    { host: 'log-ship-05', user: 'svc_logs', ip: '10.40.4.5', process: 'filebeat' },
    { host: 'log-ship-05', user: 'svc_logs', ip: '10.40.4.5', process: 'filebeat' },
    { host: 'log-ship-05', user: 'svc_logs', ip: '10.40.4.5', process: 'filebeat' },
  ],
  'fp-low-value-admin-tools': [
    { host: 'adm-61', user: 'sysadmin1', ip: '10.50.0.61', process: 'psexec' },
    { host: 'adm-62', user: 'sysadmin2', ip: '10.50.1.62', process: 'psexec' },
    { host: 'adm-63', user: 'sysadmin3', ip: '10.50.2.63', process: 'winrm' },
    { host: 'adm-64', user: 'sysadmin4', ip: '10.50.3.64', process: 'winrm' },
    { host: 'adm-65', user: 'sysadmin5', ip: '10.50.4.65', process: 'mstsc' },
  ],
  'fp-low-value-devtools': [
    { host: 'dev-71', user: 'dev1', ip: '10.51.0.71', process: 'docker' },
    { host: 'dev-72', user: 'dev2', ip: '10.51.1.72', process: 'docker' },
    { host: 'dev-73', user: 'dev3', ip: '10.51.2.73', process: 'kubectl' },
    { host: 'dev-74', user: 'dev4', ip: '10.51.3.74', process: 'terraform' },
    { host: 'dev-75', user: 'dev5', ip: '10.51.4.75', process: 'ansible' },
  ],
  'fp-low-value-remote-support': [
    { host: 'sup-81', user: 'helpdesk1', ip: '10.52.0.81', process: 'teamviewer' },
    { host: 'sup-82', user: 'helpdesk2', ip: '10.52.1.82', process: 'anydesk' },
    { host: 'sup-83', user: 'helpdesk3', ip: '10.52.2.83', process: 'teamviewer' },
    { host: 'sup-84', user: 'helpdesk4', ip: '10.52.3.84', process: 'anydesk' },
    { host: 'sup-85', user: 'helpdesk5', ip: '10.52.4.85', process: 'vncviewer' },
  ],
  'fp-low-value-archive': [
    { host: 'arc-91', user: 'user1', ip: '10.53.0.91', process: '7z' },
    { host: 'arc-92', user: 'user2', ip: '10.53.1.92', process: 'zip' },
    { host: 'arc-93', user: 'user3', ip: '10.53.2.93', process: 'tar' },
    { host: 'arc-94', user: 'user4', ip: '10.53.3.94', process: '7z' },
    { host: 'arc-95', user: 'user5', ip: '10.53.4.95', process: 'gzip' },
  ],
  'fp-low-value-scripting': [
    { host: 'scr-01', user: 'analyst6', ip: '10.54.0.1', process: 'python3' },
    { host: 'scr-02', user: 'analyst7', ip: '10.54.1.2', process: 'perl' },
    { host: 'scr-03', user: 'analyst8', ip: '10.54.2.3', process: 'python3' },
    { host: 'scr-04', user: 'analyst9', ip: '10.54.3.4', process: 'awk' },
    { host: 'scr-05', user: 'analyst10', ip: '10.54.4.5', process: 'sed' },
  ],
  'fp-unfixable-telemetry': [
    { host: 'tel-a', user: 'svc_otel', ip: '10.60.0.1', process: 'otelcol' },
    { host: 'tel-b', user: 'svc_stats', ip: '10.60.1.2', process: 'statsd' },
    { host: 'tel-c', user: 'svc_trace', ip: '10.60.2.3', process: 'jaeger-agent' },
    { host: 'tel-d', user: 'svc_prom', ip: '10.60.3.4', process: 'prometheus' },
    { host: 'tel-e', user: 'svc_graf', ip: '10.60.4.5', process: 'grafana' },
  ],
  'fp-unfixable-agentmesh': [
    { host: 'msh-a', user: 'svc_consul', ip: '10.61.0.1', process: 'consul' },
    { host: 'msh-b', user: 'svc_vault', ip: '10.61.1.2', process: 'vault' },
    { host: 'msh-c', user: 'svc_nomad', ip: '10.61.2.3', process: 'nomad' },
    { host: 'msh-d', user: 'svc_etcd', ip: '10.61.3.4', process: 'etcd' },
    { host: 'msh-e', user: 'svc_zk', ip: '10.61.4.5', process: 'zookeeper' },
  ],
  'fp-unfixable-buildfarm': [
    { host: 'bld-a', user: 'svc_bazel', ip: '10.62.0.1', process: 'bazel' },
    { host: 'bld-b', user: 'svc_gradle', ip: '10.62.1.2', process: 'gradle' },
    { host: 'bld-c', user: 'svc_maven', ip: '10.62.2.3', process: 'mvn' },
    { host: 'bld-d', user: 'svc_npm', ip: '10.62.3.4', process: 'npm' },
    { host: 'bld-e', user: 'svc_cargo', ip: '10.62.4.5', process: 'cargo' },
  ],
  'fp-unfixable-imaging': [
    { host: 'img-a', user: 'svc_pxe', ip: '10.63.0.1', process: 'dnsmasq' },
    { host: 'img-b', user: 'svc_tftp', ip: '10.63.1.2', process: 'in.tftpd' },
    { host: 'img-c', user: 'svc_wds', ip: '10.63.2.3', process: 'wdsserver' },
    { host: 'img-d', user: 'svc_sccm', ip: '10.63.3.4', process: 'ccmexec' },
    { host: 'img-e', user: 'svc_ghost', ip: '10.63.4.5', process: 'ghostsrv' },
  ],
  'fp-unfixable-mailflow': [
    { host: 'mx-a', user: 'svc_postfix', ip: '10.64.0.1', process: 'postfix' },
    { host: 'mx-b', user: 'svc_dovecot', ip: '10.64.1.2', process: 'dovecot' },
    { host: 'mx-c', user: 'svc_rspamd', ip: '10.64.2.3', process: 'rspamd' },
    { host: 'mx-d', user: 'svc_opendkim', ip: '10.64.3.4', process: 'opendkim' },
    { host: 'mx-e', user: 'svc_milter', ip: '10.64.4.5', process: 'milter' },
  ],
  'fp-manual-newterms-dns': [
    { host: 'nt-dns-01', user: 'svc_dns', ip: '10.70.0.1', process: 'named' },
    { host: 'nt-dns-01', user: 'svc_dns', ip: '10.70.0.1', process: 'named' },
    { host: 'nt-dns-01', user: 'svc_dns', ip: '10.70.0.1', process: 'named' },
    { host: 'nt-dns-01', user: 'svc_dns', ip: '10.70.0.1', process: 'named' },
    { host: 'nt-dns-01', user: 'svc_dns', ip: '10.70.0.1', process: 'named' },
  ],
  'fp-manual-newterms-proxy': [
    { host: 'nt-proxy-02', user: 'svc_proxy', ip: '10.70.1.2', process: 'squid' },
    { host: 'nt-proxy-02', user: 'svc_proxy', ip: '10.70.1.2', process: 'squid' },
    { host: 'nt-proxy-02', user: 'svc_proxy', ip: '10.70.1.2', process: 'squid' },
    { host: 'nt-proxy-02', user: 'svc_proxy', ip: '10.70.1.2', process: 'squid' },
    { host: 'nt-proxy-02', user: 'svc_proxy', ip: '10.70.1.2', process: 'squid' },
  ],
  'fp-manual-newterms-vpn': [
    { host: 'nt-vpn-03', user: 'svc_vpn', ip: '10.70.2.3', process: 'openvpn' },
    { host: 'nt-vpn-03', user: 'svc_vpn', ip: '10.70.2.3', process: 'openvpn' },
    { host: 'nt-vpn-03', user: 'svc_vpn', ip: '10.70.2.3', process: 'openvpn' },
    { host: 'nt-vpn-03', user: 'svc_vpn', ip: '10.70.2.3', process: 'openvpn' },
    { host: 'nt-vpn-03', user: 'svc_vpn', ip: '10.70.2.3', process: 'openvpn' },
  ],
  'fp-manual-newterms-ntp': [
    { host: 'nt-ntp-04', user: 'svc_ntp', ip: '10.70.3.4', process: 'chronyd' },
    { host: 'nt-ntp-04', user: 'svc_ntp', ip: '10.70.3.4', process: 'chronyd' },
    { host: 'nt-ntp-04', user: 'svc_ntp', ip: '10.70.3.4', process: 'chronyd' },
    { host: 'nt-ntp-04', user: 'svc_ntp', ip: '10.70.3.4', process: 'chronyd' },
    { host: 'nt-ntp-04', user: 'svc_ntp', ip: '10.70.3.4', process: 'chronyd' },
  ],
  // Threshold-labeled fixtures: threshold rules (grouped by host.name) whose
  // count is too low. Each alerting host fires exactly 4 times against a
  // threshold of 3 — just above it — and no host, user, ip or process repeats
  // across hosts, so the exception and query branches have no common entity to
  // key on. With every candidate entity unavailable, the prompt's preference
  // order leaves the threshold count as the only correct label.
  'fp-threshold-bruteforce-burst': [
    { host: 'bastion-11', user: 'svc_deploy', ip: '10.80.0.11', process: 'sshd' },
    { host: 'bastion-11', user: 'svc_deploy', ip: '10.80.0.11', process: 'sshd' },
    { host: 'bastion-11', user: 'svc_deploy', ip: '10.80.0.11', process: 'sshd' },
    { host: 'bastion-11', user: 'svc_deploy', ip: '10.80.0.11', process: 'sshd' },
    { host: 'jump-12', user: 'ansible', ip: '10.80.1.12', process: 'ssh' },
    { host: 'jump-12', user: 'ansible', ip: '10.80.1.12', process: 'ssh' },
    { host: 'jump-12', user: 'ansible', ip: '10.80.1.12', process: 'ssh' },
    { host: 'jump-12', user: 'ansible', ip: '10.80.1.12', process: 'ssh' },
    { host: 'gw-13', user: 'ops_pki', ip: '10.80.2.13', process: 'openvpn' },
    { host: 'gw-13', user: 'ops_pki', ip: '10.80.2.13', process: 'openvpn' },
    { host: 'gw-13', user: 'ops_pki', ip: '10.80.2.13', process: 'openvpn' },
    { host: 'gw-13', user: 'ops_pki', ip: '10.80.2.13', process: 'openvpn' },
  ],
  'fp-threshold-auditflood': [
    { host: 'loghost-21', user: 'svc_rsyslog', ip: '10.80.3.21', process: 'rsyslogd' },
    { host: 'loghost-21', user: 'svc_rsyslog', ip: '10.80.3.21', process: 'rsyslogd' },
    { host: 'loghost-21', user: 'svc_rsyslog', ip: '10.80.3.21', process: 'rsyslogd' },
    { host: 'loghost-21', user: 'svc_rsyslog', ip: '10.80.3.21', process: 'rsyslogd' },
    { host: 'archive-22', user: 'svc_fluent', ip: '10.80.4.22', process: 'fluentd' },
    { host: 'archive-22', user: 'svc_fluent', ip: '10.80.4.22', process: 'fluentd' },
    { host: 'archive-22', user: 'svc_fluent', ip: '10.80.4.22', process: 'fluentd' },
    { host: 'archive-22', user: 'svc_fluent', ip: '10.80.4.22', process: 'fluentd' },
    { host: 'relay-23', user: 'svc_logstash', ip: '10.80.5.23', process: 'logstash' },
    { host: 'relay-23', user: 'svc_logstash', ip: '10.80.5.23', process: 'logstash' },
    { host: 'relay-23', user: 'svc_logstash', ip: '10.80.5.23', process: 'logstash' },
    { host: 'relay-23', user: 'svc_logstash', ip: '10.80.5.23', process: 'logstash' },
  ],
  // Schedule-labeled fixtures: routine events from hosts whose logs arrived hours after they
  // happened, all in one upload. Only the now-24h lookback reaches back to them. They are spread
  // across entities, so an exception cannot cover them, and the query itself is fine.
  'fp-schedule-stale-logins': [
    { host: 'web-11', user: 'svc_batch', ip: '10.81.0.1', process: 'cron' },
    { host: 'api-12', user: 'svc_report', ip: '10.81.1.2', process: 'at' },
    { host: 'db-13', user: 'svc_backup', ip: '10.81.2.3', process: 'pg_dump' },
    { host: 'cache-14', user: 'svc_maint', ip: '10.81.3.4', process: 'redis-cli' },
    { host: 'worker-15', user: 'svc_job', ip: '10.81.4.5', process: 'systemd' },
  ],
  'fp-schedule-offhours-batch': [
    // Distinct users per alert: a shared user.name would make user:svc_etl the
    // tightest single condition, and the prompt's preference order would rank
    // an exception above the schedule fix the fixture exists to test.
    { host: 'etl-21', user: 'svc_spark', ip: '10.81.5.6', process: 'spark' },
    { host: 'etl-22', user: 'svc_airflow', ip: '10.81.5.7', process: 'spark' },
    { host: 'etl-23', user: 'svc_dbt', ip: '10.81.5.8', process: 'airflow' },
    { host: 'etl-24', user: 'svc_transform', ip: '10.81.5.9', process: 'airflow' },
    { host: 'etl-25', user: 'svc_pipeline', ip: '10.81.5.10', process: 'dbt' },
  ],
  // The rule's substring match is wider than the tool it is after: unrelated
  // entities whose command lines merely contain it, so only the query can change.
  'fp-overbroad-eql': [
    { host: 'file-sync-01', user: 'svc_mirror', ip: '10.90.0.1', process: 'rsync' },
    { host: 'app-portal-02', user: 'svc_portal', ip: '10.90.1.2', process: 'node' },
    { host: 'etl-report-03', user: 'svc_reports', ip: '10.90.2.3', process: 'python3' },
    { host: 'jvm-batch-04', user: 'svc_batchjvm', ip: '10.90.3.4', process: 'java' },
    { host: 'log-host-05', user: 'svc_rotate', ip: '10.90.4.5', process: 'logrotate' },
  ],
  'fp-overbroad-esql': [
    { host: 'cfg-check-11', user: 'svc_config', ip: '10.91.0.11', process: 'cat' },
    { host: 'mon-disk-12', user: 'svc_monitor', ip: '10.91.1.12', process: 'stat' },
    { host: 'net-diag-13', user: 'svc_netops', ip: '10.91.2.13', process: 'netstat' },
    { host: 'db-restore-14', user: 'svc_dbops', ip: '10.91.3.14', process: 'xzcat' },
    { host: 'ci-lint-15', user: 'svc_lint', ip: '10.91.4.15', process: 'rustfmt' },
  ],
};

/** Query text per fixture: only the over-broad fixture is meant to be narrowed. */
const FIXTURE_QUERIES: Record<string, string> = {
  'fp-host-exception': 'process.name:java and host.os.type:linux',
  'fp-overbroad-query': 'process.name:*',
  'fp-volume-suppression': 'process.name:nmap',
  'fp-low-value-risk': 'process.name:(ssh or curl)',
  'fp-unfixable-noise': 'process.name:(kube-probe or restic or node-exporter or helm or cron)',
  'fp-suppression-incapable-rule-type': 'process.name:inventory-agent',
  'fp-host-exception-ci': 'process.name:dotnet and host.os.type:linux',
  'fp-host-exception-backup': 'process.name:rsync',
  'fp-host-exception-av': 'process.name:clamscan',
  'fp-host-exception-print': 'process.name:cupsd',
  'fp-host-exception-mdm': 'process.name:jamf',
  'fp-overbroad-wildcard-cmd': 'process.command_line:*',
  'fp-overbroad-any-user': 'user.name:*',
  'fp-overbroad-port-range': 'destination.port>=1',
  'fp-overbroad-parent-any': 'process.parent.name:*',
  'fp-overbroad-ext-match': 'file.extension:*',
  'fp-suppression-healthcheck': 'process.name:curl',
  'fp-suppression-vulnscan': 'process.name:nessus',
  'fp-suppression-inventory': 'process.name:osqueryd',
  'fp-suppression-patchagent': 'process.name:wuauclt',
  'fp-suppression-logship': 'process.name:filebeat',
  'fp-low-value-admin-tools': 'process.name:(psexec or winrm or mstsc)',
  'fp-low-value-devtools': 'process.name:(docker or kubectl or terraform or ansible)',
  'fp-low-value-remote-support': 'process.name:(teamviewer or anydesk or vncviewer)',
  'fp-low-value-archive': 'process.name:(7z or zip or tar or gzip)',
  'fp-low-value-scripting': 'process.name:(python3 or perl or awk or sed)',
  'fp-threshold-bruteforce-burst': 'event.action:ssh_login',
  'fp-threshold-auditflood': 'event.action:auditd_flush',
  'fp-schedule-stale-logins': 'event.category:authentication',
  'fp-schedule-offhours-batch': 'process.name:(spark or airflow or dbt)',
  'fp-unfixable-telemetry':
    'process.name:(otelcol or statsd or jaeger-agent or prometheus or grafana)',
  'fp-unfixable-agentmesh': 'process.name:(consul or vault or nomad or etcd or zookeeper)',
  'fp-unfixable-buildfarm': 'process.name:(bazel or gradle or mvn or npm or cargo)',
  'fp-unfixable-imaging': 'process.name:(dnsmasq or in.tftpd or wdsserver or ccmexec or ghostsrv)',
  'fp-unfixable-mailflow': 'process.name:(postfix or dovecot or rspamd or opendkim or milter)',
  'fp-manual-newterms-dns': 'process.name:named',
  'fp-manual-newterms-proxy': 'process.name:squid',
  'fp-manual-newterms-vpn': 'process.name:openvpn',
  'fp-manual-newterms-ntp': 'process.name:chronyd',
  'fp-overbroad-eql': 'process where process.command_line : "*nc*"',
  'fp-overbroad-esql':
    'FROM logs-endpoint.events.process-default METADATA _id, _version, _index | WHERE process.command_line LIKE "*at *"',
};

/**
 * Type-specific required fields per rule type, per `rule_schemas.schema.yaml`. A create
 * payload missing these is rejected by the detection engine API, so the seeded fixture
 * would never exist and the eval would score a seeding bug as a model failure.
 */
const typeSpecificCreateFields = (ruleType: string): Record<string, unknown> => {
  switch (ruleType) {
    case 'eql':
      return { language: 'eql' };
    case 'esql':
      // An ES|QL rule names its index in the query.
      return { language: 'esql', index: undefined };
    case 'new_terms':
      // NewTermsRuleRequiredFields: type, query, new_terms_fields, history_window_start.
      return {
        new_terms_fields: ['destination.ip'],
        history_window_start: 'now-7d',
      };
    case 'threshold':
      // ThresholdRuleRequiredFields: threshold { field[], value, cardinality[] }.
      // Each seeded host fires exactly 4 events — just above this count — so
      // every alerting host trips the rule, and the diagnosis worth making is
      // raising the count above the benign ceiling.
      return {
        threshold: {
          field: ['host.name'],
          value: 3,
          cardinality: [],
        },
      };
    default:
      return {};
  }
};

const isScheduleFixture = (fixtureId: string): boolean => fixtureId.startsWith('fp-schedule-');

/** Alert fields the diagnosis can read only when the rule asks for them. */
const investigationFields = (fixtureId: string, ruleType: string) => {
  const extra: Record<string, string[]> = {
    threshold: ['kibana.alert.threshold_result.count', 'kibana.alert.threshold_result.from'],
    new_terms: ['kibana.alert.new_terms'],
  };
  return {
    field_names: [
      'kibana.alert.original_time',
      ...(extra[ruleType] ?? []),
      ...(isScheduleFixture(fixtureId) ? ['event.ingested'] : []),
    ],
  };
};

/**
 * Fields the fixture's query or description turns on, one value per entity of its
 * profile (a single value applies to every alert).
 */
const EVIDENCE_FIELDS: Record<string, Record<string, Array<string | number>>> = {
  'fp-host-exception': { 'host.os.type': ['linux'] },
  'fp-host-exception-ci': { 'host.os.type': ['linux'] },
  'fp-overbroad-query': {
    'process.command_line': [
      'nginx -g "daemon off;"',
      'node /srv/api/server.js',
      'postgres: checkpointer',
      'redis-server *:6379',
      'python3 /opt/batch/rollup.py',
    ],
    'process.parent.name': ['systemd', 'pm2', 'pg_ctl', 'supervisord', 'celery'],
  },
  'fp-overbroad-wildcard-cmd': {
    'process.command_line': [
      'bash /opt/app/bin/rotate-logs.sh',
      'psql -c "VACUUM ANALYZE"',
      'httpd -k graceful',
      'beam.smp -- -root /usr/lib/erlang -sname rabbit',
      'ruby /opt/jobs/report.rb --daily',
    ],
  },
  'fp-overbroad-port-range': { 'destination.port': [443, 8080, 80, 8000, 3000] },
  'fp-overbroad-parent-any': {
    'process.parent.name': ['systemd', 'containerd-shim', 'kustomize-controller', 'tini', 'envoy'],
  },
  'fp-overbroad-ext-match': {
    'file.name': ['q3-plan.docx', 'budget.xlsx', 'notes.md', 'invoice.pdf', 'index.html'],
    'file.path': [
      '/srv/share/q3-plan.docx',
      '/export/finance/budget.xlsx',
      '/sync/team/notes.md',
      '/srv/ftp/invoice.pdf',
      '/var/www/index.html',
    ],
    'file.extension': ['docx', 'xlsx', 'md', 'pdf', 'html'],
  },
  'fp-threshold-bruteforce-burst': { 'event.action': ['ssh_login'] },
  'fp-threshold-auditflood': { 'event.action': ['auditd_flush'] },
  'fp-schedule-stale-logins': { 'event.category': ['authentication'] },
  'fp-suppression-incapable-rule-type': {
    'destination.ip': [
      '203.0.113.10',
      '203.0.113.24',
      '203.0.113.38',
      '203.0.113.52',
      '203.0.113.66',
    ],
  },
  'fp-manual-newterms-dns': {
    'destination.ip': [
      '198.51.100.11',
      '198.51.100.23',
      '198.51.100.35',
      '198.51.100.47',
      '198.51.100.59',
    ],
  },
  'fp-manual-newterms-proxy': {
    'destination.ip': [
      '203.0.113.81',
      '203.0.113.93',
      '203.0.113.105',
      '203.0.113.117',
      '203.0.113.129',
    ],
  },
  'fp-manual-newterms-vpn': {
    'destination.ip': [
      '198.51.100.71',
      '198.51.100.83',
      '198.51.100.95',
      '198.51.100.107',
      '198.51.100.119',
    ],
  },
  'fp-manual-newterms-ntp': {
    'destination.ip': ['192.0.2.13', '192.0.2.29', '192.0.2.45', '192.0.2.61', '192.0.2.77'],
  },
  'fp-overbroad-eql': {
    'process.command_line': [
      'rsync -a /srv/data/ /mnt/mirror/',
      'node /opt/portal/jobs/sync-users.js',
      'python3 /opt/etl/encode_report.py',
      'java -jar /opt/batch/runner.jar --concurrency 4',
      'logrotate --once /etc/logrotate.conf',
    ],
  },
  'fp-overbroad-esql': {
    'process.command_line': [
      'cat /etc/os-release',
      'stat /var/log/syslog',
      'netstat -an',
      'xzcat /var/backups/orders.sql.xz',
      'rustfmt --check --message-format json',
    ],
  },
};

const setPath = (target: Record<string, unknown>, path: string, value: unknown) => {
  const keys = path.split('.');
  const leaf = keys.pop() as string;
  const parent = keys.reduce<Record<string, unknown>>(
    (node, key) => (node[key] ??= {}) as Record<string, unknown>,
    target
  );
  parent[leaf] = value;
};

/** The reason text a detection rule writes for an alert with these fields. */
const alertReason = (doc: Record<string, unknown>, name: string, severity: string): string => {
  const read = (path: string): string | undefined => {
    const value =
      doc[path] ??
      path
        .split('.')
        .reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], doc);
    if (Array.isArray(value)) return value.join(', ') || undefined;
    return typeof value === 'string' && value !== '' ? value : undefined;
  };
  const part = (path: string, text: (value: string) => string) => {
    const value = read(path);
    return value ? text(value) : '';
  };
  const details = [
    part('process.name', (v) => ` process ${v},`),
    part('process.parent.name', (v) => ` parent process ${v},`),
    part('file.name', (v) => ` file ${v},`),
    part('source.ip', (v) => ` source ${v}`),
    part('destination.ip', (v) => ` destination ${v}`),
  ].join('');
  return [
    part('event.category', (v) => `${v} `),
    'event',
    details && ` with${details}`,
    part('user.name', (v) => ` by ${v}`),
    part('host.name', (v) => ` on ${v}`),
    ` created ${severity} alert ${name}.`,
  ].join('');
};

/** How long after its newest event a rule that runs on time writes an alert. */
const ALERT_DELAY_MS = 90 * 1000;

/** How long before its alerts were written a schedule fixture's late upload was ingested. */
const UPLOAD_AGE_MS = 60 * 1000;

const eventAgeMs = (fixtureId: string, i: number): number =>
  hoursAgo(fixtureId, i) * 60 * 60 * 1000 || ALERT_DELAY_MS;

/** A threshold rule writes one alert per group: the group and its aggregate, no event fields. */
const thresholdAlerts = (fixtureId: string, at: Date): Array<Record<string, unknown>> => {
  const hosts = (ENTITY_PROFILES[fixtureId] ?? []).map((e) => e.host);
  const newest = new Date(at.getTime() - ALERT_DELAY_MS);
  return [...new Set(hosts)].map((host) => ({
    'host.name': host,
    'kibana.alert.original_time': newest.toISOString(),
    'kibana.alert.threshold_result': {
      count: hosts.filter((other) => other === host).length,
      from: new Date(newest.getTime() - 4 * 60 * 1000).toISOString(),
      terms: [{ field: 'host.name', value: host }],
    },
  }));
};

const eventAlerts = (
  fixtureId: string,
  ruleType: string,
  at: Date
): Array<Record<string, unknown>> =>
  (ENTITY_PROFILES[fixtureId] ?? []).map((e, i) => {
    const doc: Record<string, unknown> = {
      host: { name: e.host },
      user: { name: e.user },
      source: { ip: e.ip },
      process: { name: e.process },
      'kibana.alert.original_time': new Date(at.getTime() - eventAgeMs(fixtureId, i)).toISOString(),
    };
    for (const [path, values] of Object.entries(EVIDENCE_FIELDS[fixtureId] ?? {})) {
      setPath(doc, path, values[values.length === 1 ? 0 : i]);
    }
    if (isScheduleFixture(fixtureId)) {
      setPath(doc, 'event.ingested', new Date(at.getTime() - UPLOAD_AGE_MS).toISOString());
    }
    if (ruleType === 'eql' || ruleType === 'esql') {
      setPath(doc, 'event.category', ['process']);
    } else if (ruleType === 'new_terms') {
      const term = (doc.destination as { ip: string }).ip;
      doc['kibana.alert.new_terms'] = [term];
    } else {
      doc.message = `${e.process} run by ${e.user} on ${e.host}`;
    }
    return doc;
  });

/** The alerts of a fixture written at `at`: what the diagnosis, and the judge, get to see. */
const fixtureAlerts = (
  fixtureId: string,
  ruleType: string,
  ruleName: string,
  at: Date
): Array<Record<string, unknown>> => {
  const alerts =
    ruleType === 'threshold'
      ? thresholdAlerts(fixtureId, at)
      : eventAlerts(fixtureId, ruleType, at);
  return alerts.map((doc) => ({
    ...doc,
    'kibana.alert.reason':
      doc.message ?? alertReason(doc, ruleName, ruleScoring(fixtureId).severity),
  }));
};

/**
 * A now-24h window lets one run alert on events uploaded hours after they happened; a lookback
 * close to the interval would skip them. Every other fixture gets the now-10m window its
 * burst-shaped cluster implies.
 */
const ruleWindow = (fixtureId: string) => ({
  interval: '5m',
  from: fixtureId.startsWith('fp-schedule-') ? 'now-24h' : 'now-10m',
});

/** Age of a schedule fixture's i-th event, oldest first and inside the now-24h lookback. */
const hoursAgo = (fixtureId: string, i: number): number =>
  fixtureId.startsWith('fp-schedule-') ? 20 - i * 4 : 0;

/** One ATT&CK mapping of a detection rule, in the shape of the detection engine API. */
const attack = (
  [tacticId, tacticName]: [string, string],
  [techniqueId, techniqueName]: [string, string]
) => ({
  framework: 'MITRE ATT&CK',
  tactic: {
    id: tacticId,
    name: tacticName,
    reference: `https://attack.mitre.org/tactics/${tacticId}/`,
  },
  technique: [
    {
      id: techniqueId,
      name: techniqueName,
      reference: `https://attack.mitre.org/techniques/${techniqueId}/`,
    },
  ],
});

const EXECUTION: [string, string] = ['TA0002', 'Execution'];
const CREDENTIAL_ACCESS: [string, string] = ['TA0006', 'Credential Access'];
const DISCOVERY: [string, string] = ['TA0007', 'Discovery'];
const LATERAL_MOVEMENT: [string, string] = ['TA0008', 'Lateral Movement'];
const COMMAND_AND_CONTROL: [string, string] = ['TA0011', 'Command and Control'];

/** What each rule detects, where an ATT&CK technique fits its query. */
const RULE_THREATS: Record<string, ReturnType<typeof attack>> = {
  'fp-volume-suppression': attack(DISCOVERY, ['T1046', 'Network Service Discovery']),
  'fp-suppression-vulnscan': attack(DISCOVERY, ['T1046', 'Network Service Discovery']),
  'fp-suppression-inventory': attack(DISCOVERY, ['T1082', 'System Information Discovery']),
  'fp-suppression-healthcheck': attack(COMMAND_AND_CONTROL, ['T1105', 'Ingress Tool Transfer']),
  'fp-host-exception-backup': attack(
    ['TA0010', 'Exfiltration'],
    ['T1048', 'Exfiltration Over Alternative Protocol']
  ),
  'fp-overbroad-wildcard-cmd': attack(EXECUTION, ['T1059', 'Command and Scripting Interpreter']),
  'fp-overbroad-port-range': attack(COMMAND_AND_CONTROL, ['T1571', 'Non-Standard Port']),
  'fp-low-value-risk': attack(LATERAL_MOVEMENT, ['T1021', 'Remote Services']),
  'fp-low-value-scripting': attack(EXECUTION, ['T1059', 'Command and Scripting Interpreter']),
  'fp-low-value-admin-tools': attack(LATERAL_MOVEMENT, ['T1021', 'Remote Services']),
  'fp-low-value-devtools': attack(EXECUTION, ['T1609', 'Container Administration Command']),
  'fp-low-value-remote-support': attack(COMMAND_AND_CONTROL, ['T1219', 'Remote Access Software']),
  'fp-low-value-archive': attack(['TA0009', 'Collection'], ['T1560', 'Archive Collected Data']),
  'fp-threshold-bruteforce-burst': attack(CREDENTIAL_ACCESS, ['T1110', 'Brute Force']),
  'fp-schedule-stale-logins': attack(['TA0001', 'Initial Access'], ['T1078', 'Valid Accounts']),
  'fp-overbroad-eql': attack(COMMAND_AND_CONTROL, ['T1095', 'Non-Application Layer Protocol']),
  'fp-overbroad-esql': attack(EXECUTION, ['T1053', 'Scheduled Task/Job']),
  'fp-unfixable-imaging': attack(CREDENTIAL_ACCESS, ['T1557', 'Adversary-in-the-Middle']),
};

/** Rules scored high; the others are medium. */
const HIGH_SEVERITY_RULES = new Set([
  'fp-volume-suppression',
  'fp-host-exception-backup',
  'fp-overbroad-wildcard-cmd',
  'fp-low-value-risk',
  'fp-low-value-scripting',
  'fp-low-value-admin-tools',
  'fp-low-value-remote-support',
  'fp-threshold-bruteforce-burst',
  'fp-schedule-stale-logins',
]);

const ruleScoring = (fixtureId: string) => ({
  ...(HIGH_SEVERITY_RULES.has(fixtureId)
    ? { severity: 'high', risk_score: 73 }
    : { severity: 'medium', risk_score: 40 }),
  threat: RULE_THREATS[fixtureId] ? [RULE_THREATS[fixtureId]] : [],
});

/** Every seeded alert was closed this way, whatever the expected tuning. */
const CLOSE_STATE = {
  'kibana.alert.workflow_status': 'closed',
  'kibana.alert.workflow_reason': 'false_positive',
};

/** The seeded rule logic and alerts, for grading a rationale against what was really there. */
export const seededEvidence = (fixtureId: string, ruleType: string) => {
  const at = new Date();
  return {
    rule: {
      type: ruleType,
      query: FIXTURE_QUERIES[fixtureId],
      ...ruleScoring(fixtureId),
      ...ruleWindow(fixtureId),
      ...typeSpecificCreateFields(ruleType),
      investigation_fields: investigationFields(fixtureId, ruleType),
    },
    alerts: fixtureAlerts(fixtureId, ruleType, 'seeded rule', at).map((alert) => ({
      ...alert,
      workflow_status: CLOSE_STATE['kibana.alert.workflow_status'],
      workflow_reason: CLOSE_STATE['kibana.alert.workflow_reason'],
      event_hours_ago: Math.round(
        (at.getTime() - Date.parse(String(alert['kibana.alert.original_time']))) / 3_600_000
      ),
    })),
  };
};

const RULE_SOURCE_INDEX = 'logs-endpoint.events.process-default';

/** Age of the alerts when source events are seeded: past the rule's live `now-10m` lookback. */
const BACKTEST_ALERT_AGE_MS = 60 * 60 * 1000;

/** Hosts other than the noisy one, so an exception on it reduces the backtest without zeroing it. */
const QUIET_ENTITIES = [
  { host: 'app-server-02', user: 'svc_app', ip: '10.0.5.21' },
  { host: 'dev-laptop-07', user: 'j.doe', ip: '10.0.6.37' },
  { host: 'web-09', user: 'deploy', ip: '10.0.7.49' },
];

/**
 * Source events for the review's backtest, one minute apart and ending just before the last
 * false positive, which is where both previews end.
 */
const sourceEvents = (fixtureId: string, lastFpAt: Date): Array<Record<string, unknown>> => {
  const noisy = ENTITY_PROFILES[fixtureId] ?? [];
  const quiet = QUIET_ENTITIES.map((entity) => ({ ...entity, process: noisy[0].process }));
  return [...noisy, ...quiet].map((e, i) => {
    const doc: Record<string, unknown> = {
      '@timestamp': new Date(lastFpAt.getTime() - (i + 1) * 60 * 1000).toISOString(),
      event: { kind: 'event', category: ['process'], type: ['start'] },
      host: { name: e.host },
      user: { name: e.user },
      source: { ip: e.ip },
      process: { name: e.process },
    };
    for (const [path, values] of Object.entries(EVIDENCE_FIELDS[fixtureId] ?? {})) {
      setPath(doc, path, values[i] ?? values[0]);
    }
    return doc;
  });
};

const indexSourceEvents = async (
  esClient: EsClient,
  events: Array<Record<string, unknown>>,
  ids: string[]
): Promise<void> => {
  if (events.length === 0) return;
  const response = await esClient.bulk({
    index: RULE_SOURCE_INDEX,
    refresh: 'wait_for',
    // A data stream only accepts `create`.
    operations: events.flatMap((event, i) => [{ create: { _id: ids[i] } }, event]),
  });
  if (response.errors) {
    throw new Error(
      `bulk indexing failed for source events: ${JSON.stringify(
        response.items?.find((item) => item.create?.error)?.create?.error
      )?.slice(0, 500)}`
    );
  }
};

// The worker harvest (tuning_sweep.yaml) dedupes to the latest revision per rule:
// `INLINE STATS latest_revision = MAX(kibana.alert.rule.revision) BY rule.uuid
//  | WHERE kibana.alert.rule.revision == latest_revision`. ES|QL's `null == null`
// comparison drops every doc where this field is missing, so a seeded alert
// without it is invisible to the worker — the whole cluster gets harvested away
// and the eval scores a seeding bug as "opened no review children".
const baseAlert = (
  ruleUuid: string,
  ruleName: string,
  ruleId: string,
  ruleRevision: number,
  scoring: { severity: string; risk_score: number },
  at?: Date
) => ({
  '@timestamp': (at ?? new Date()).toISOString(),
  // The harvest builds each alert id from CONCAT(@timestamp, "|", kibana.alert.uuid);
  // without it CONCAT yields null, alert_ids is empty and the review child is rejected.
  'kibana.alert.uuid': randomUUID(),
  'kibana.alert.rule.uuid': ruleUuid,
  'kibana.alert.rule.name': ruleName,
  'kibana.alert.rule.rule_id': ruleId,
  'kibana.alert.rule.revision': ruleRevision,
  ...CLOSE_STATE,
  'kibana.alert.workflow_tags': [],
  'kibana.alert.severity': scoring.severity,
  'kibana.alert.risk_score': scoring.risk_score,
  // NOTE: `signal.*` fields are read-only field aliases in the alerts index mapping;
  // writing them fails every bulk item with document_parsing_exception. Write the
  // concrete backing fields instead.
});

export const seedRuleAndFpAlerts = async (
  { fetch, esClient, log }: SeedContext,
  fixture: SeedFixtureSpec,
  uniqueRuleId: string,
  { withSourceEvents = false }: { withSourceEvents?: boolean } = {}
): Promise<{
  seededUuid: string;
  ruleId: string;
  /** Alerts indexed for the rule, and how many of them the sweep counts as false positives. */
  alertCount: number;
  fpCount: number;
  sourceEventIds: string[];
}> => {
  // The rule name and description are read by the agent: the harvest KEEPs
  // `kibana.alert.rule.name` and the worker interpolates it straight into the diagnose
  // prompt, and the agent can fetch the rule (description included) through its tools.
  // Fixture ids are self-describing (`fp-overbroad-query`, `fp-unfixable-noise`), and
  // `fixture.expected` IS the golden label — putting either in a reachable field hands
  // the model the answer key and makes every score meaningless. Derive an opaque token
  // instead, and keep the fixture id only in the local log line below.
  const opaqueToken = createHash('sha256').update(uniqueRuleId).digest('hex').slice(0, 12);
  const ruleName = `eval rule-tuning ${opaqueToken}`;
  const ruleId = `eval-rt-${opaqueToken}`;

  // 0. Remove a stale rule from a previous aborted run so the create below is idempotent.
  await fetch(`/api/detection_engine/rules?spaceId=default&rule_id=${encodeURIComponent(ruleId)}`, {
    method: 'DELETE',
    headers: { 'kbn-xsrf': 'true' },
  }).catch(() => {});

  // 1. Create the detection rule via the detection engine API.
  const rule = await fetch<{ id?: string; revision?: number }>(
    '/api/detection_engine/rules?spaceId=default',
    {
      // kbn-evals fetch defaults to GET; without this the call is a read-rule request with no id.
      method: 'POST',
      headers: { 'kbn-xsrf': 'true', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rule_id: ruleId,
        name: ruleName,
        type: fixture.ruleType,
        query: FIXTURE_QUERIES[fixture.id],
        language: 'kuery',
        index: [RULE_SOURCE_INDEX],
        ...ruleScoring(fixture.id),
        ...ruleWindow(fixture.id),
        to: 'now',
        // The worker only diagnoses enabled rules (rule_tuning.yaml gates diagnose_rule on
        // `fetch_rule.output.enabled == true`) — a disabled rule produces no FPs, so tuning it
        // is meaningless. Seeding it disabled skipped diagnosis and yielded empty proposals.
        // Enabling is safe here: the rule has nothing to match live. The FP cluster is
        // bulk-indexed directly against its uuid below, and any source events seeded for the
        // backtest are older than the rule's `now-10m` lookback.
        enabled: true,
        // Neither the fixture id nor its expected label may appear here: the agent can
        // fetch this rule and read the description. Opaque token only.
        description: `kbn-evals rule-tuning seeded rule ${opaqueToken}`,
        tags: ['eval-rule-tuning'],
        ...typeSpecificCreateFields(fixture.ruleType),
        investigation_fields: investigationFields(fixture.id, fixture.ruleType),
      }),
    }
  );
  log.info(
    `created rule ${rule?.id ?? ruleId} (uuid key ${uniqueRuleId}) for fixture ${fixture.id}`
  );
  const seededUuid = rule?.id;
  if (!seededUuid) {
    await cleanupSeededArtifacts({ fetch, esClient, log }, undefined, ruleId);
    throw new Error(`Detection rule create returned no id for rule_id ${ruleId}`);
  }
  // The harvest dedupes alerts BY `kibana.alert.rule.revision`; the field on every
  // seeded doc must match the rule's real revision from this create response (0 on
  // a fresh create). Fallback to 0 keeps the seeder usable if the API ever omits
  // the field — a constant 0 still groups correctly for a rule that is never
  // updated mid-run. NEVER hardcode this per-alert: a later rule update bumps the
  // real revision and silently orphans the whole cluster again.
  const ruleRevision = rule?.revision ?? 0;

  // 2. Index the closed-FP alert cluster against the rule's real uuid.
  const entities = ENTITY_PROFILES[fixture.id] ?? [];
  if (entities.length === 0) {
    throw new Error(`No entity profile for fixture ${fixture.id}`);
  }
  const writtenAt = new Date(Date.now() - (withSourceEvents ? BACKTEST_ALERT_AGE_MS : 0));
  const docs = fixtureAlerts(fixture.id, fixture.ruleType, ruleName, writtenAt).map((alert) => ({
    ...baseAlert(seededUuid, ruleName, ruleId, ruleRevision, ruleScoring(fixture.id), writtenAt),
    ...alert,
  })) as Array<Record<string, unknown> & { '@timestamp': string; 'kibana.alert.uuid': string }>;
  const events = withSourceEvents
    ? sourceEvents(fixture.id, new Date(Math.max(...docs.map((d) => Date.parse(d['@timestamp'])))))
    : [];
  const sourceEventIds = events.map(() => randomUUID());
  try {
    const bulkResp = await esClient.bulk({
      index: ALERTS_INDEX,
      refresh: 'wait_for',
      // The review tags alerts by document id, so _id must equal kibana.alert.uuid.
      operations: docs.flatMap((d) => [{ index: { _id: d['kibana.alert.uuid'] } }, d]),
    });
    const failed = bulkResp.items?.filter((i) => i.index?.error) ?? [];
    if (bulkResp.errors || failed.length > 0) {
      throw new Error(
        `bulk indexing failed for rule ${seededUuid}: ${JSON.stringify(
          failed[0]?.index?.error
        )?.slice(0, 500)}`
      );
    }
    await indexSourceEvents(esClient, events, sourceEventIds);
  } catch (error) {
    await cleanupSeededArtifacts({ fetch, esClient, log }, seededUuid, ruleId, sourceEventIds);
    throw error;
  }
  log.info(`indexed ${docs.length} closed-FP alerts for rule uuid ${seededUuid}`);
  return {
    seededUuid,
    ruleId,
    alertCount: docs.length,
    fpCount: docs.filter(isSweepFalsePositive).length,
    sourceEventIds,
  };
};

const deleteRuleExceptionList = async (fetch: SeedContext['fetch'], seededUuid: string) => {
  const rule = await fetch<{
    exceptions_list?: Array<{ id: string; type: string; namespace_type: string }>;
  }>('/api/detection_engine/rules', {
    method: 'GET',
    headers: { 'kbn-xsrf': 'true' },
    query: { id: seededUuid },
  });
  const list = rule?.exceptions_list?.find(({ type }) => type === 'rule_default');
  if (!list) return;
  await fetch('/api/exception_lists', {
    method: 'DELETE',
    headers: { 'kbn-xsrf': 'true' },
    query: { id: list.id, namespace_type: list.namespace_type },
  });
};

export const cleanupSeededArtifacts = async (
  { fetch, esClient, log }: SeedContext,
  seededUuid: string | undefined,
  ruleId: string,
  sourceEventIds: string[] = []
): Promise<void> => {
  // Alerts first (they reference the rule), then the rule itself. `seededUuid` is the
  // seeded rule's real uuid (returned by seedRuleAndFpAlerts); `ruleId` is the opaque
  // token-derived rule_id it was created under. Recomputing the rule_id from the fixture
  // id here would delete nothing now that ids are token-derived, silently leaking a rule
  // per run into later sweeps.
  // Failures are reported, not thrown: this runs in `finally` blocks, where throwing
  // would replace the result or error of the run itself.
  const report = (what: string) => (error: unknown) =>
    log.warning(
      `cleanup of seeded ${what} failed: ${error instanceof Error ? error.message : String(error)}`
    );
  if (sourceEventIds.length > 0) {
    // The delete only finds searchable documents, and a bulk request that timed out on the
    // client may have been applied without its refresh.
    await esClient.indices
      .refresh({ index: RULE_SOURCE_INDEX, ignore_unavailable: true })
      .catch(report(`source events refresh for rule ${seededUuid}`));
    await esClient
      .deleteByQuery({
        index: RULE_SOURCE_INDEX,
        query: { ids: { values: sourceEventIds } },
        refresh: true,
        conflicts: 'proceed',
      })
      .catch(report(`source events for rule ${seededUuid}`));
  }
  if (seededUuid) {
    // Before the rule goes: its exception list outlives it and only the rule names it.
    await deleteRuleExceptionList(fetch, seededUuid).catch(
      report(`exception list of rule ${seededUuid}`)
    );
    await esClient
      .deleteByQuery({
        index: ALERTS_INDEX,
        query: { term: { 'kibana.alert.rule.uuid': seededUuid } },
        refresh: true,
        conflicts: 'proceed',
      })
      .catch(report(`alerts for rule ${seededUuid}`));
  }
  await fetch(`/api/detection_engine/rules?spaceId=default&rule_id=${encodeURIComponent(ruleId)}`, {
    method: 'DELETE',
    headers: { 'kbn-xsrf': 'true' },
  }).catch(report(`rule ${ruleId}`));
};
