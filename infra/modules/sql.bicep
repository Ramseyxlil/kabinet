param location string
param suffix string
param adminGroupObjectId string
param adminGroupName string
param adminClientIp string
param tags object

resource server 'Microsoft.Sql/servers@2023-08-01-preview' = {
  name: 'sql-kabinet-${suffix}'
  location: location
  tags: tags
  properties: {
    minimalTlsVersion: '1.2'
    publicNetworkAccess: 'Enabled'
    administrators: {
      administratorType: 'ActiveDirectory'
      azureADOnlyAuthentication: true
      login: adminGroupName
      sid: adminGroupObjectId
      tenantId: tenant().tenantId
      principalType: 'Group'
    }
  }
}

resource db 'Microsoft.Sql/servers/databases@2023-08-01-preview' = {
  parent: server
  name: 'kabinet'
  location: location
  tags: tags
  sku: { name: 'Basic', tier: 'Basic', capacity: 5 }
  properties: {
    maxSizeBytes: 2147483648
    requestedBackupStorageRedundancy: 'Local'
  }
}

resource allowAzure 'Microsoft.Sql/servers/firewallRules@2023-08-01-preview' = {
  parent: server
  name: 'AllowAllWindowsAzureIps'
  properties: { startIpAddress: '0.0.0.0', endIpAddress: '0.0.0.0' }
}

resource allowAdmin 'Microsoft.Sql/servers/firewallRules@2023-08-01-preview' = if (!empty(adminClientIp)) {
  parent: server
  name: 'admin-client'
  properties: { startIpAddress: adminClientIp, endIpAddress: adminClientIp }
}

output serverFqdn string = server.properties.fullyQualifiedDomainName
output serverName string = server.name
output databaseName string = db.name
