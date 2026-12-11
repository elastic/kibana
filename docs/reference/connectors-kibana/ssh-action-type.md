---
navigation_title: "SSH Host"
type: reference
description: "Use the SSH connector to run a shell command or transfer a file on a remote host as a saved SSH account."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# SSH Host connector [ssh-action-type]

The SSH connector opens an SSH session from {{kib}} to a remote host. A workflow or an agent can run a shell command or transfer a file as the account saved on the connector.

You can use this connector in **Agent Builder** and **Workflows**.

Workflow steps are `ssh.run`, `ssh.uploadFile`, and `ssh.downloadFile`.

## Prerequisites [ssh-prerequisites]

Before you create the connector, you need:

- A remote host that {{kib}} can reach over SSH.
- An account on that host, and either its private key or its password.
- The server's public host key. Password authentication requires this key. Key authentication requires it unless you turn on **Skip host key verification**.

## Create connectors in {{kib}} [define-ssh-ui]

You can create connectors in **{{stack-manage-app}} > {{connectors-ui}}**.

### Connector configuration [ssh-connector-configuration]

SSH connectors have the following configuration properties:

Host
:   The remote host, as a hostname or IP address, with an optional port. The default port is 22. Examples: `shell.example.com`, `shell.example.com:2222`, `192.0.2.10`, `[2001:db8::1]:22`. Before connecting, {{kib}} checks the hostname against [`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings). The port is not part of that check.

Username
:   The SSH account. Commands and file transfers run as this account.

Authentication
:   Select **Private key** and paste the key in **SSH private key**, or select **Password** and enter the password. Password authentication requires a host key, so you can't skip host key verification with it.

Host key
:   The server public key, as an OpenSSH line (`ssh-ed25519 AAAA...`) or the base64 key from that line. Before login, {{kib}} compares the key the server presents with this one and refuses the connection when they differ.

Skip host key verification
:   Turn this on to connect without checking the server key. This is insecure because {{kib}} then trusts any server, so use it only for lab hosts that change keys often. You can't turn it on with password authentication.

Legacy algorithms
:   `xpack.stack_connectors.sshHost.allowLegacyAlgorithms` defaults to `false`. Leave it off. `false` offers only current key exchange, host key, and MAC algorithms, and it does not offer SHA-1 or `ssh-rsa`. Set it to `true` only when a host still requires those algorithms and you cannot update the server. The host key pin still has to match the key the server presents.

## Connector networking [ssh-connector-networking]

Each destination has to pass the allowlist, and the network where {{kib}} runs has to allow the connection.

[`xpack.actions.allowedHosts`](/reference/configuration-reference/alerting-settings.md#action-settings)
:   A list of hostnames {{kib}} may connect to, on self-managed deployments and on Elastic Cloud Hosted. It defaults to `["*"]`, which allows any hostname. Before each SSH connection, {{kib}} compares the hostname string on the connector with this list. The comparison does not resolve DNS and does not include the port. An allowed name can resolve to any address, and any port on that name passes this check. An empty list `[]` blocks the connection. If the list is not `["*"]`, add this connector's hostname.

Egress
:   On a self-managed deployment, the network where {{kib}} runs must allow outbound TCP to the host and port. `xpack.actions.allowedHosts` is not a firewall. A hostname that passes the allowlist is still unreachable when egress blocks it. A destination that egress allows is still refused when its hostname is not in the list, unless the list is `["*"]`. On Elastic Cloud Hosted, outbound access depends on the deployment. Limit addresses and ports in the egress rules when you control them. This allowlist cannot do that.

## SSH connector actions [ssh-connector-actions]

In **Agent Builder** the connector actions are:

`exec`
:   Run a shell script on the remote host. `script` is required. Returns `stdout`, `stderr`, and the exit `code`.

`uploadFile`
:   Write a file at an absolute `remotePath`. `content` is base64 and `encoding` is `base64`. Returns nothing when the write succeeds.

`downloadFile`
:   Read a file at an absolute `remotePath`. `maxBytes` is optional. Returns `content` as base64 and `encoding` set to `base64`.

In **Workflows** the steps are:

`ssh.run`
:   Run a shell command. `command` is required. `env` and `cwd` are optional, and `cwd` must be an absolute path. The step output is what the command writes to `$STEP_OUTPUT`.

`ssh.uploadFile`
:   Write text `content` to an absolute `remotePath`. Returns null.

`ssh.downloadFile`
:   Read an absolute `remotePath`. Returns `content` as text.
