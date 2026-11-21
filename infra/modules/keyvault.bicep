param location string
param suffix string
param tags object

resource vault 'Microsoft.KeyVault/vaults@2023-07-01' = {
  name: 'kv-kabinet-${suffix}'
  location: location
  tags: tags
  properties: {
    tenantId: tenant().tenantId
    sku: { family: 'A', name: 'standard' }
    enableRbacAuthorization: true
    enableSoftDelete: true
    softDeleteRetentionInDays: 30
    publicNetworkAccess: 'Enabled'
  }
}

// RSA key used to sign app JWTs. The private half never leaves Key Vault.
resource jwtKey 'Microsoft.KeyVault/vaults/keys@2023-07-01' = {
  parent: vault
  name: 'jwt-signing'
  properties: {
    kty: 'RSA'
    keySize: 2048
    keyOps: [ 'sign', 'verify' ]
  }
}

output name string = vault.name
output uri string = vault.properties.vaultUri
output id string = vault.id
