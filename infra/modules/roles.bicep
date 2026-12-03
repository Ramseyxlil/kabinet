param principalIds array
@description('The web app and its staging slot: each gets the same access (identities do not swap).')
param webPrincipalIds array
param functionPrincipalId string
param secretOfficerObjectIds array
param keyVaultName string
param storageAccountName string
param openAiName string
param speechName string
param acsName string
param workspaceName string
param contentSafetyName string = ''
param docIntelName string = ''
param webPubSubName string = ''

var role = {
  kvSecretsUser: '4633458b-17de-408a-b874-0445c86b69e6'
  kvSecretsOfficer: 'b86a8fe4-44ce-4948-aee5-eccb2c155cd7'
  kvCryptoUser: '12338af0-0e69-4776-bea7-57ae8d297424'
  blobContributor: 'ba92f5b4-2d11-453d-a403-e96b0029c9fe'
  blobOwner: 'b7e6dc6d-f1e8-4753-8033-0f276bb0955b'
  queueContributor: '974c5e8b-45b9-4653-ba55-5f855dd0fb88'
  tableContributor: '0a9a7e1f-b9d0-4cc4-a60d-0319b160aaa3'
  openAiUser: '5e0bd9bd-7b93-4f28-af87-19fc36ad61bd'
  speechUser: 'f2dc8367-1007-4938-bd23-fe263f013447'
  contributor: 'b24988ac-6180-42a0-ab88-20f7382dd24c'
  logAnalyticsReader: '73c42c96-874c-492b-b04d-ab87d138a893'
  costReader: '72fafb9e-0641-4937-9268-a91bfd8191a3'
  monitoringReader: '43d0d8ad-25c7-4714-9337-8ba259a9fe05'
  cognitiveServicesUser: 'a97b65f3-24c7-4388-baec-2e87135dc908'
}

resource kv 'Microsoft.KeyVault/vaults@2023-07-01' existing = { name: keyVaultName }
resource sa 'Microsoft.Storage/storageAccounts@2023-05-01' existing = { name: storageAccountName }
resource oai 'Microsoft.CognitiveServices/accounts@2024-10-01' existing = { name: openAiName }
resource speech 'Microsoft.CognitiveServices/accounts@2024-10-01' existing = { name: speechName }
resource acs 'Microsoft.Communication/communicationServices@2023-04-01' existing = { name: acsName }
resource law 'Microsoft.OperationalInsights/workspaces@2023-09-01' existing = { name: workspaceName }

resource kvSecrets 'Microsoft.Authorization/roleAssignments@2022-04-01' = [for p in principalIds: {
  name: guid(kv.id, p, role.kvSecretsUser)
  scope: kv
  properties: { principalId: p, principalType: 'ServicePrincipal', roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.kvSecretsUser) }
}]

resource kvCrypto 'Microsoft.Authorization/roleAssignments@2022-04-01' = [for p in principalIds: {
  name: guid(kv.id, p, role.kvCryptoUser)
  scope: kv
  properties: { principalId: p, principalType: 'ServicePrincipal', roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.kvCryptoUser) }
}]

// The Web App writes runtime config (snap caps, token ceiling) back to Key Vault from admin.
resource kvWebOfficer 'Microsoft.Authorization/roleAssignments@2022-04-01' = [for w in webPrincipalIds: {
  name: guid(kv.id, w, role.kvSecretsOfficer)
  scope: kv
  properties: { principalId: w, principalType: 'ServicePrincipal', roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.kvSecretsOfficer) }
}]

resource kvOfficers 'Microsoft.Authorization/roleAssignments@2022-04-01' = [for p in secretOfficerObjectIds: {
  name: guid(kv.id, p, role.kvSecretsOfficer)
  scope: kv
  properties: { principalId: p, roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.kvSecretsOfficer) }
}]

resource blobWeb 'Microsoft.Authorization/roleAssignments@2022-04-01' = [for w in webPrincipalIds: {
  name: guid(sa.id, w, role.blobContributor)
  scope: sa
  properties: { principalId: w, principalType: 'ServicePrincipal', roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.blobContributor) }
}]

// The Functions host needs blob owner, queue and table access on its storage account.
resource blobFn 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(sa.id, functionPrincipalId, role.blobOwner)
  scope: sa
  properties: { principalId: functionPrincipalId, principalType: 'ServicePrincipal', roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.blobOwner) }
}

resource queueFn 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(sa.id, functionPrincipalId, role.queueContributor)
  scope: sa
  properties: { principalId: functionPrincipalId, principalType: 'ServicePrincipal', roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.queueContributor) }
}

resource tableFn 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(sa.id, functionPrincipalId, role.tableContributor)
  scope: sa
  properties: { principalId: functionPrincipalId, principalType: 'ServicePrincipal', roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.tableContributor) }
}

resource oaiUsers 'Microsoft.Authorization/roleAssignments@2022-04-01' = [for p in principalIds: {
  name: guid(oai.id, p, role.openAiUser)
  scope: oai
  properties: { principalId: p, principalType: 'ServicePrincipal', roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.openAiUser) }
}]

resource speechWeb 'Microsoft.Authorization/roleAssignments@2022-04-01' = [for w in webPrincipalIds: {
  name: guid(speech.id, w, role.speechUser)
  scope: speech
  properties: { principalId: w, principalType: 'ServicePrincipal', roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.speechUser) }
}]

resource acsWeb 'Microsoft.Authorization/roleAssignments@2022-04-01' = [for w in webPrincipalIds: {
  name: guid(acs.id, w, role.contributor)
  scope: acs
  properties: { principalId: w, principalType: 'ServicePrincipal', roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.contributor) }
}]

// Agents on the Function App: email (ACS), runtime config writes (snap cap), logs and cost reads.
resource acsFn 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(acs.id, functionPrincipalId, role.contributor)
  scope: acs
  properties: { principalId: functionPrincipalId, principalType: 'ServicePrincipal', roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.contributor) }
}

resource kvFnOfficer 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(kv.id, functionPrincipalId, role.kvSecretsOfficer)
  scope: kv
  properties: { principalId: functionPrincipalId, principalType: 'ServicePrincipal', roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.kvSecretsOfficer) }
}

resource lawFn 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(law.id, functionPrincipalId, role.logAnalyticsReader)
  scope: law
  properties: { principalId: functionPrincipalId, principalType: 'ServicePrincipal', roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.logAnalyticsReader) }
}

resource costFn 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(resourceGroup().id, functionPrincipalId, role.costReader)
  properties: { principalId: functionPrincipalId, principalType: 'ServicePrincipal', roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.costReader) }
}

resource speechFn 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(speech.id, functionPrincipalId, role.speechUser)
  scope: speech
  properties: { principalId: functionPrincipalId, principalType: 'ServicePrincipal', roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.speechUser) }
}

// The telemetry check compares platform request counts (metrics) with what reached Application Insights.
resource monFn 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(resourceGroup().id, functionPrincipalId, role.monitoringReader)
  properties: { principalId: functionPrincipalId, principalType: 'ServicePrincipal', roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.monitoringReader) }
}

// The Web App checks Ask Kabinet questions and answers with Content Safety.
resource cs 'Microsoft.CognitiveServices/accounts@2024-10-01' existing = if (!empty(contentSafetyName)) { name: contentSafetyName }
resource csWeb 'Microsoft.Authorization/roleAssignments@2022-04-01' = [for w in webPrincipalIds: if (!empty(contentSafetyName)) {
  name: guid(resourceGroup().id, w, role.cognitiveServicesUser, 'content-safety')
  scope: cs
  properties: { principalId: w, principalType: 'ServicePrincipal', roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.cognitiveServicesUser) }
}]

// The Web App reads lab reports with Document Intelligence.
resource di 'Microsoft.CognitiveServices/accounts@2024-10-01' existing = if (!empty(docIntelName)) { name: docIntelName }
resource diWeb 'Microsoft.Authorization/roleAssignments@2022-04-01' = [for w in webPrincipalIds: if (!empty(docIntelName)) {
  name: guid(resourceGroup().id, w, role.cognitiveServicesUser, 'doc-intel')
  scope: di
  properties: { principalId: w, principalType: 'ServicePrincipal', roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', role.cognitiveServicesUser) }
}]

// Both apps publish Mission control live updates and the Web App issues client tokens.
var webPubSubOwner = '12cf5a90-567b-43ae-8102-96cf46c7d9b4'
resource wps 'Microsoft.SignalRService/webPubSub@2024-03-01' existing = if (!empty(webPubSubName)) { name: webPubSubName }
resource wpsApps 'Microsoft.Authorization/roleAssignments@2022-04-01' = [for p in principalIds: if (!empty(webPubSubName)) {
  name: guid(resourceGroup().id, p, webPubSubOwner, 'web-pubsub')
  scope: wps
  properties: { principalId: p, principalType: 'ServicePrincipal', roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', webPubSubOwner) }
}]
