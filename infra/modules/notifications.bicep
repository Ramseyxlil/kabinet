// Azure Notification Hubs for push (FCM v1). The send rule's connection string goes straight into
// Key Vault, so it never appears in the repo or in app settings.
param location string
param suffix string
param keyVaultName string
param sku string = 'Free'
param tags object

// Zone redundancy is off on purpose. Azure turns it on by default for new namespaces in regions
// with availability zones and bills it as a separate meter (about $350 a month, even on Free).
// It can only be chosen when a namespace is created, which is why this is nh2: the first
// namespace was created with it on and was replaced on 2 Dec 2026.
resource ns 'Microsoft.NotificationHubs/namespaces@2023-10-01-preview' = {
  name: 'nh2-kabinet-${suffix}'
  location: location
  tags: tags
  sku: { name: sku }
  properties: { namespaceType: 'NotificationHub', zoneRedundancy: 'Disabled' }
}

resource hub 'Microsoft.NotificationHubs/namespaces/notificationHubs@2023-09-01' = {
  parent: ns
  name: 'kabinet'
  location: location
  tags: tags
  properties: {}
}

resource rule 'Microsoft.NotificationHubs/namespaces/notificationHubs/authorizationRules@2023-09-01' = {
  parent: hub
  name: 'api-send-manage'
  properties: { rights: [ 'Listen', 'Send', 'Manage' ] }
}

resource kv 'Microsoft.KeyVault/vaults@2023-07-01' existing = { name: keyVaultName }

resource conn 'Microsoft.KeyVault/vaults/secrets@2023-07-01' = {
  parent: kv
  name: 'notification-hub-connection'
  properties: { value: rule.listKeys().primaryConnectionString }
}

output namespaceName string = ns.name
output hubName string = hub.name
