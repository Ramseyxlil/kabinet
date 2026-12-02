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

// Ask Kabinet: every question and answer is checked (S0; the subscription's free account belongs to another project).
resource contentSafety 'Microsoft.CognitiveServices/accounts@2024-10-01' = {
  name: 'cs-kabinet-${suffix}'
  location: location
  tags: tags
  kind: 'ContentSafety'
  sku: { name: 'S0' }
  properties: { customSubDomainName: 'cs-kabinet-${suffix}', publicNetworkAccess: 'Enabled' }
}

// Ask Kabinet's leaflet search: 512-dimension embeddings.
resource embeddings 'Microsoft.CognitiveServices/accounts/deployments@2024-10-01' = {
  parent: openAi
  name: 'text-embedding-3-small'
  sku: { name: 'GlobalStandard', capacity: 150 }
  properties: { model: { format: 'OpenAI', name: 'text-embedding-3-small', version: '1' } }
  dependsOn: [deployment]
}

// Health profile: lab reports read with the layout model (S0; the free account belongs to another project).
resource docIntel 'Microsoft.CognitiveServices/accounts@2024-10-01' = {
  name: 'di-kabinet-${suffix}'
  location: location
  tags: tags
  kind: 'FormRecognizer'
  sku: { name: 'S0' }
  properties: { customSubDomainName: 'di-kabinet-${suffix}', publicNetworkAccess: 'Enabled' }
}

// Pharmacy finder. Maps accounts are not offered in South Africa North; searches carry no personal data.
resource maps 'Microsoft.Maps/accounts@2024-07-01-preview' = {
  name: 'maps-kabinet-${suffix}'
  location: 'westeurope'
  tags: tags
  kind: 'Gen2'
  sku: { name: 'G2' }
  properties: {}
}

output docIntelEndpoint string = docIntel.properties.endpoint
output docIntelName string = docIntel.name
output contentSafetyEndpoint string = contentSafety.properties.endpoint
output contentSafetyName string = contentSafety.name
output openAiEndpoint string = openAi.properties.endpoint
output openAiName string = openAi.name
output speechEndpoint string = speech.properties.endpoint
output speechName string = speech.name
output speechId string = speech.id
