param location string
param suffix string
param openAiDeploymentName string
param openAiCapacity int
param speechSku string
param tags object

resource openAi 'Microsoft.CognitiveServices/accounts@2024-10-01' = {
  name: 'oai-kabinet-${suffix}'
  location: location
  tags: tags
  kind: 'OpenAI'
  sku: { name: 'S0' }
  properties: {
    customSubDomainName: 'oai-kabinet-${suffix}'
    disableLocalAuth: true
    publicNetworkAccess: 'Enabled'
  }
}

resource deployment 'Microsoft.CognitiveServices/accounts/deployments@2024-10-01' = {
  parent: openAi
  name: openAiDeploymentName
  sku: { name: 'GlobalStandard', capacity: openAiCapacity }
  properties: {
    model: { format: 'OpenAI', name: 'gpt-4.1-mini', version: '2025-04-14' }
    versionUpgradeOption: 'OnceNewDefaultVersionAvailable'
  }
}

resource speech 'Microsoft.CognitiveServices/accounts@2024-10-01' = {
  name: 'spch-kabinet-${suffix}'
  location: location
  tags: tags
  kind: 'SpeechServices'
  sku: { name: speechSku }
  properties: {
    customSubDomainName: 'spch-kabinet-${suffix}'
    publicNetworkAccess: 'Enabled'
  }
}

// Yoruba, Hausa and Igbo drafts of the app strings (api/scripts/translate-strings.ts). S1 has no
// monthly fee; the key lives in Key Vault as translator-key.
resource translator 'Microsoft.CognitiveServices/accounts@2024-10-01' = {
  name: 'trl-kabinet-${suffix}'
  location: location
  tags: tags
  kind: 'TextTranslation'
  sku: { name: 'S1' }
  properties: { publicNetworkAccess: 'Enabled' }
}

output openAiEndpoint string = openAi.properties.endpoint
output openAiName string = openAi.name
output speechEndpoint string = speech.properties.endpoint
output speechName string = speech.name
output speechId string = speech.id
