// Live updates for Mission control: Azure Web PubSub, Free tier (20 connections, 20,000 messages a
// day). Local keys are off; the Web App and Function App publish with their managed identities.
param location string
param suffix string
param tags object = {}

resource wps 'Microsoft.SignalRService/webPubSub@2024-03-01' = {
  name: 'wps-kabinet-${suffix}'
  location: location
  tags: tags
  sku: { name: 'Free_F1', capacity: 1 }
  properties: {
    disableLocalAuth: true
    publicNetworkAccess: 'Enabled'
  }
}

output name string = wps.name
output endpoint string = 'https://${wps.properties.hostName}'
