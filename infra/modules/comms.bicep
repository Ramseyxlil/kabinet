param suffix string
param tags object

resource emailService 'Microsoft.Communication/emailServices@2023-04-01' = {
  name: 'email-kabinet-${suffix}'
  location: 'global'
  tags: tags
  properties: { dataLocation: 'Africa' }
}

resource managedDomain 'Microsoft.Communication/emailServices/domains@2023-04-01' = {
  parent: emailService
  name: 'AzureManagedDomain'
  location: 'global'
  tags: tags
  properties: {
    domainManagement: 'AzureManaged'
    userEngagementTracking: 'Disabled'
  }
}

resource acs 'Microsoft.Communication/communicationServices@2023-04-01' = {
  name: 'acs-kabinet-${suffix}'
  location: 'global'
  tags: tags
  properties: {
    dataLocation: 'Africa'
    linkedDomains: [ managedDomain.id ]
  }
}

output name string = acs.name
output endpoint string = 'https://${acs.properties.hostName}'
output sender string = 'DoNotReply@${managedDomain.properties.mailFromSenderDomain}'
