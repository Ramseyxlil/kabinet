// Azure Notification Hubs for push (FCM v1). The send rule's connection string goes straight into
// Key Vault, so it never appears in the repo or in app settings.
param location string
param suffix string
param keyVaultName string
param sku string = 'Free'
param tags object

// Not in South Africa North on purpose. Azure turns zone redundancy on for new Notification Hubs
// namespaces in regions with availability zones and bills it as a separate meter ($11.29 a day,
// about $350 a month, even on Free). In South Africa North it is forced on whatever the template
// says, and it can never be turned off afterwards. So the namespace lives in a region without zones
// (UK West, the nearest that offers Notification Hubs). It holds only FCM tokens and push text that
// never names a medicine or a person. History: nh (zones on) was replaced by nh2 on 2 Dec 2026
// (still zones on), and nh2 by nh3 in UK West on 3 Dec 2026.
resource ns 'Microsoft.NotificationHubs/namespaces@2023-10-01-preview' = {
  name: 'nh3-kabinet-${suffix}'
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
