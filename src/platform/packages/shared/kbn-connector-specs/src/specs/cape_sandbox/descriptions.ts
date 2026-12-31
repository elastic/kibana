/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

const REPORTED =
  'The task status must be reported; until then CAPE answers "Task is still being analyzed".';
const LARGE =
  'WARNING: the result is a large base64 payload; call it only when a later step can process the file. Kibana refuses a file over its connector response limit (1 MB by default).';
const SUBMITTED =
  'Returns at once with the new task id in data.task_ids[0]; the analysis runs in the background, so poll getTaskStatus until the status is reported. Each call creates a new task.';

export const ACTION_DESCRIPTIONS = {
  submitFile: `Upload a file (base64 content and a file name) to CAPE for detonation in an analysis VM. ${SUBMITTED} Then call getReport, getPcap or getDroppedFiles. The file comes in as base64 in the request, so a workflow must have the whole sample in a previous step's output; through the Run a connector API the request is limited to about 750 KB of file (server.maxPayload, 1 MB by default).`,
  submitUrl: `Submit a URL to CAPE: an analysis VM opens it and CAPE records what happens. ${SUBMITTED} Then call getReport.`,
  getTaskStatus:
    'Get the status of a CAPE task by id: pending, running, completed, reported (results ready), or a failed_ state; has_errors tells whether the analysis logged errors. Poll it after a submission.',
  getReport: `Get the analysis report of a CAPE task as JSON: info, target, malscore, signatures, behavior, network, dropped files, CAPE payloads and configs, ttps. reportFormat litereport (default) returns a smaller summary when the instance has it enabled; json returns the full report, which for a real analysis is usually tens of MB, over the maxBytes limit and the Kibana connector response limit, and fails. A report larger than maxBytes (default 50 KB, at most 200 KB) is refused. ${REPORTED}`,
  getFileByHash:
    'Find earlier CAPE analysis tasks of a sample by md5 or sha256: task id, status, file name, machine and dates, with the sample hashes, size and type. An unknown hash returns an empty list. Returns total, truncated and at most 100 tasks; use getReport with a reported task id.',
  listMachines:
    'List the CAPE analysis VMs with name, label, platform, tags, status and locked. Use a label as the machine of a submission. The CAPE administrator must enable this API.',
  getStatus:
    'Get the health of the CAPE instance: version, hostname, machines (total, available) and tasks (total, pending, running, completed, reported); tasks.pending is the queue depth. The CAPE administrator must enable this API.',
  getPcap: `Get the network capture of a CAPE task. Returns contentBase64 (the PCAP file as base64), fileName, sizeBytes, contentType and taskId. Captures over 10 MB are refused. ${REPORTED} ${LARGE}`,
  getDroppedFiles: `Get the files a sample wrote during the analysis of a CAPE task as one password-protected zip archive (the instance download password, CAPE default infected). Returns contentBase64, fileName, sizeBytes, contentType and taskId. maxSizeMb (1 to 10, default 10) is the largest archive accepted. ${REPORTED} ${LARGE}`,
  deleteTask:
    'Delete a CAPE task and everything stored for it (report, network capture, dropped files). Irreversible. Only a task whose status is reported can be deleted; any other status or an unknown id fails with "Task(s) ID(s) N failed to remove". Returns data, the CAPE confirmation text.',
} as const;
