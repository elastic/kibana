# SSH Host — threat status

Source: [elastic/infosec#30627](https://github.com/elastic/infosec/issues/30627), against [kibana#283740](https://github.com/elastic/kibana/pull/283740).

In scope is the SSH connector, its form, its schema, and the `ssh.*` steps. Out of scope is shared platform code: the Actions framework (`create`, `update`, the connector audit event, the sub-action executor, the public execute route) and the workflow execution engine (what a run stores and who can read it). One engine change is under consideration: pass `ssh.run` `command` through without rendering.

## Already in the branch

- The connector uses in-process `ssh2`. No `sshpass`, no temporary private-key file.
- Skip host-key verification defaults to off and the form says it is insecure.
- Password and private key are connector secrets. The hostname is checked against `xpack.actions.allowedHosts` before connect.
- A client failure is returned as code 255 with the messages `ssh.run` already treats as permanent.

## Status

| Threat | Status | Reason |
|---|---|---|
| TH01 pin the server public key, delete trust-on-first-use | ✅ Built | `hostVerifier` compares the pinned blob before login. Trust-on-first-use is gone. |
| TH01 password only with a pin | ✅ Built | Rejected in the connector before `client.connect` when skip is on or the pin is missing. |
| TH01 disable keyboard-interactive | ✅ Built | The connector no longer sets `tryKeyboard` or answers prompts. |
| TH01 show pinned vs skipped on the form | ✅ Built | Callout on the connector form, including read-only. |
| TH01 modern algorithms, legacy behind `xpack.stack_connectors.sshHost.allowLegacyAlgorithms` | ✅ Built | Default ssh2 lists drop `ssh-rsa`, `ssh-dss`, SHA-1 MACs, and SHA-1 key exchange. The flag restores ssh2's own defaults. ssh2 1.17 still cannot turn off its SHA-1 client-signature fallback. |
| TH01 audit who enabled skip, and which mode | Out of scope | The create and update audit event is written in Actions for every connector. It records the user and the connector id. It has no field for which setting changed. Adding the mode means changing `create.ts`, `update.ts`, and `connectorAuditEvent`. |
| TH02 block direct execute outside Workflows | Out of scope | `supportedFeatureIds` filters listings. The public execute route does not read it. Enforcing workflows-only is an Actions authorization change. |
| TH02 remove Agent Builder from this connector | Kept | Product requires Agent Builder to use this connector. `AgentBuilderConnectorFeatureId` stays on the SSH connector type. |
| TH02 per-call confirmation for the generic agent tool | Out of scope | That tool's confirmation policy defaults to `never` in Agent Builder. Changing it is an Agent Builder tool change. |
| TH03 document fixed commands, env for dynamic values, upload replaces a file, output is untrusted | Built | Step docs for `ssh.run`, `ssh.uploadFile`, and `ssh.downloadFile`. Examples keep the command, connector id, and paths fixed. Dynamic values go through `env`. The docs say upload replaces a file and that command output and downloaded content are untrusted. |
| TH03 require an absolute path | Built | Upload, download, and `ssh.run` `cwd` reject a path that does not start with `/`. A relative path is no longer resolved from the SSH user's home or the job directory. |
| TH03 stop the engine from templating untrusted text into `command` | Consider | Rendering still pastes an outside value into `command`, and the SSH account runs it. The fix under consideration is the workflow engine passing `command` through unrendered. Dynamic values stay in `env`, which is already stored as data. A script can still `eval` a variable. Connector id, working directory, and file path templating stay. |
| TH04 hide command, logs, and downloaded contents by default | Separate discussion | Execution read privilege and a private workflow already decide who can open the run. Those readers still receive the command, the logs, and the downloaded file. Whether that is the payload policy, or those contents need their own opt-in, is a separate discussion. Left out of this branch. |
| TH05 document `allowedHosts` plus egress | Built | The SSH connector docs tell self-managed operators to set `xpack.actions.allowedHosts` and egress for the destinations they intend. The allowlist matches the hostname string. It does not resolve DNS and it does not include the port. |
| TH05 make `allowedHosts` check the resolved IP | Out of scope | That comparison lives in Actions config. |
| TH06 keep an `error` listener for the life of the client, deadlines, caps | Built | The client keeps one error listener for its whole life. Connect, exec, and SFTP share a 10 minute deadline. Each connector is limited to 8 pooled sessions, 32 in-flight operations, and 200 MiB of buffered output, downloads, and uploads. |
| TH07 same account and verified server identity on poll and cancel; unknown outcome when that check fails; confirm the kill; reconcile a lost launch; bound remote logs | Built | Launch stores the account and pinned host key. Poll and cancel refuse a different account, host, port, or pin, a missing pin, and a missing connector, and report the outcome as unknown. The kill script removes the directory only after `kill -0` fails. A retried start reuses the job id and adopts a live process. Remote stdout and stderr stop at 100 MiB, and a remote watchdog kills the job after 24 hours. |
| TH07 cancel an in-flight connect, exec, or transfer | Skipped | The session cancels when it is given a signal. The sub-action executor does not pass the workflow abort signal through, and that Actions change is skipped. |
| TH08 audit principal, connector, destination, operation, outcome, tied to the run | Out of scope | Execution audit is emitted by the Actions executor for every connector. It does not carry the SSH destination or the remote outcome. |
| Passphrase-protected keys, key strength, post-quantum key exchange, upload overwrite opt-in | Not in this build | Infosec marked these as follow-ons. Reply on the issue with a ticket or an accepted risk. |

## Build

TH01 is built except the audit event. TH07 is built except cancelling an in-flight connect, exec, or transfer, which is skipped. The TH03 step docs are written, and a remote path has to be absolute. Passing `command` through unrendered is under consideration. Hiding the command, logs, and downloaded file from execution readers is a separate discussion and is left out. The SSH connector docs cover `allowedHosts` and egress. TH06 keeps the SSH client from crashing Kibana or holding a connection, a transfer, or an unbounded buffer.

The TH01 audit gap stays open: a connector save still records who saved it and which connector, and does not record that host-key verification was skipped.
