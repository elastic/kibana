---
navigation_title: "Azure Resource Manager"
type: reference
description: "Read VM power state and storage settings in one Azure resource group."
---

# Azure Resource Manager connector (local proof of concept)

You can use this connector in **Agent Builder** and **Workflows**.

Configure a subscription ID and resource group on the connector. Actions take resource names, so a workflow cannot override the subscription, group or API host. Azure RBAC determines what the app can actually access.

Use an Entra app registration with a client secret or certificate. The token URL is `https://login.microsoftonline.com/{tenant-id}/oauth2/v2.0/token`. Kibana requests `https://management.azure.com/.default`. Graph permissions do not grant Azure resource access.

## Read permissions

Scope access to the test resource group. The connection test reads the group itself (`Microsoft.Resources/subscriptions/resourceGroups/read`), not the resources inside it.

- `getVirtualMachineStatus`: `Microsoft.Compute/virtualMachines/instanceView/read`
- `getStorageAccount`: `Microsoft.Storage/storageAccounts/read`
- `getBlobServiceProperties`: `Microsoft.Storage/storageAccounts/blobServices/read`

## Example workflow steps

Replace the connector ID and resource names with your own. These steps read configuration only. They do not start VMs, change network access or read blob contents.

```yaml
steps:
  - name: vm_status
    type: azure_resource_manager.getVirtualMachineStatus
    connector-id: "<connector-id>"
    with:
      vmName: example-vm
  - name: storage_network
    type: azure_resource_manager.getStorageAccount
    connector-id: "<connector-id>"
    with:
      accountName: examplestorage
  - name: blob_recovery
    type: azure_resource_manager.getBlobServiceProperties
    connector-id: "<connector-id>"
    with:
      accountName: examplestorage
```

Check `powerState` separately from `provisioningState`. A successfully provisioned VM can be deallocated. Storage network defaults do not establish effective reachability, and a retention policy does not guarantee that a specific blob can be restored. A `null` field means Azure omitted the value.
