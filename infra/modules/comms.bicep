param suffix string
param tags object
@description('Customer-managed sending domain. Its DNS records (ownership TXT, SPF, two DKIM CNAMEs, DMARC) are in docs/EMAIL_DOMAIN.md.')
param emailDomain string = 'izusoft.tech'
@description('Local part of the one sender address used for every email.')
param senderUsername string = 'kabinet'
param senderDisplayName string = 'Kabinet'
param keyVaultName string

resource emailService 'Microsoft.Communication/emailServices@2023-04-01' = {
  name: 'email-kabinet-${suffix}'
  location: 'global'
  tags: tags
  properties: { dataLocation: 'Africa' }
}

resource domain 'Microsoft.Communication/emailServices/domains@2023-04-01' = {
  parent: emailService
  name: emailDomain
  location: 'global'
  tags: tags
  properties: {
    domainManagement: 'CustomerManaged'
    userEngagementTracking: 'Disabled'
  }
}

resource sender 'Microsoft.Communication/emailServices/domains/senderUsernames@2023-04-01' = {
  parent: domain
  name: senderUsername
  properties: {
    username: senderUsername
    displayName: senderDisplayName
  }
}

// Only the verified customer domain is linked, so no mail can go out from the Azure managed domain.
resource acs 'Microsoft.Communication/communicationServices@2023-04-01' = {
  name: 'acs-kabinet-${suffix}'
  location: 'global'
  tags: tags
  properties: {
    dataLocation: 'Africa'
    linkedDomains: [ domain.id ]
  }
}

resource kv 'Microsoft.KeyVault/vaults@2023-07-01' existing = {
  name: keyVaultName
}

resource senderSecret 'Microsoft.KeyVault/vaults/secrets@2023-07-01' = {
  parent: kv
  name: 'acs-email-sender'
  properties: { value: '${senderUsername}@${emailDomain}' }
}

output name string = acs.name
output endpoint string = 'https://${acs.properties.hostName}'
output sender string = '${senderUsername}@${emailDomain}'
