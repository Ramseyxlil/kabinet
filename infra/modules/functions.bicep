param location string
param suffix string
param storageAccountName string
param deployContainerUrl string
param tags object
param appSettings object
@description('Always-ready instances for the scheduler (0 or 1). One 2,048 MB instance costs about $21 a month; with 0 each 2-minute tick starts from zero, which costs almost nothing and loses no telemetry.')
@minValue(0)
@maxValue(1)
param alwaysReadyInstances int = 0

var baseSettings = {
  AzureWebJobsStorage__accountName: storageAccountName
}

resource plan 'Microsoft.Web/serverfarms@2024-04-01' = {
  name: 'asp-func-kabinet-${suffix}'
  location: location
  tags: tags
  kind: 'functionapp'
  sku: { name: 'FC1', tier: 'FlexConsumption' }
  properties: { reserved: true }
}

resource fn 'Microsoft.Web/sites@2024-04-01' = {
  name: 'func-kabinet-${suffix}'
  location: location
  tags: tags
  kind: 'functionapp,linux'
  identity: { type: 'SystemAssigned' }
  properties: {
    serverFarmId: plan.id
    httpsOnly: true
    siteConfig: {
      minTlsVersion: '1.2'
      appSettings: [for s in items(union(baseSettings, appSettings)): { name: s.key, value: s.value }]
    }
    functionAppConfig: {
      deployment: {
        storage: {
          type: 'blobContainer'
          value: deployContainerUrl
          authentication: { type: 'SystemAssignedIdentity' }
        }
      }
      scaleAndConcurrency: {
        alwaysReady: alwaysReadyInstances > 0 ? [ { name: 'function:scheduler', instanceCount: alwaysReadyInstances } ] : []
        maximumInstanceCount: 40
        instanceMemoryMB: 2048
      }
      runtime: { name: 'node', version: '24' }
    }
  }
}

output name string = fn.name
output principalId string = fn.identity.principalId
