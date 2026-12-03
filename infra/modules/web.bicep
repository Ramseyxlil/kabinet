param location string
param name string
param tags object
param appSettings object
@description('Log Analytics workspace that receives the API console and HTTP logs.')
param workspaceName string = ''
@description('Plan size. Premium v3 P0v3 is the smallest with deployment slots (zero-downtime deploys through a staging slot); it costs less than Standard S1 in South Africa North.')
param skuName string = 'P0v3'
param skuTier string = 'PremiumV3'

// A swap waits until the warming slot answers its health check, so users never reach code that
// is still starting (migrations, Key Vault, the first SQL connection).
var swapSettings = {
  WEBSITE_SWAP_WARMUP_PING_PATH: '/api/health'
  WEBSITE_SWAP_WARMUP_PING_STATUSES: '200'
}
var siteSettings = [for s in items(union(appSettings, swapSettings)): { name: s.key, value: s.value }]
var siteConfig = {
  linuxFxVersion: 'NODE|24-lts'
  appCommandLine: 'node server.js'
  alwaysOn: true
  http20Enabled: true
  ftpsState: 'Disabled'
  minTlsVersion: '1.2'
  healthCheckPath: '/api/health'
  appSettings: siteSettings
}

resource plan 'Microsoft.Web/serverfarms@2024-04-01' = {
  name: 'asp-${name}'
  location: location
  tags: tags
  kind: 'linux'
  sku: { name: skuName, tier: skuTier, capacity: 1 }
  properties: { reserved: true }
}

resource site 'Microsoft.Web/sites@2024-04-01' = {
  name: name
  location: location
  tags: tags
  kind: 'app,linux'
  identity: { type: 'SystemAssigned' }
  properties: {
    serverFarmId: plan.id
    httpsOnly: true
    clientAffinityEnabled: false
    siteConfig: siteConfig
  }
}

// Deploys go to this slot, warm up and pass the health check there, then swap into production:
// users see no restart. It has its own identity (identities do not swap), granted the same access
// as production. It is stopped between deploys.
resource staging 'Microsoft.Web/sites/slots@2024-04-01' = {
  parent: site
  name: 'staging'
  location: location
  tags: tags
  kind: 'app,linux'
  identity: { type: 'SystemAssigned' }
  properties: {
    serverFarmId: plan.id
    httpsOnly: true
    clientAffinityEnabled: false
    siteConfig: siteConfig
  }
}

resource ftp 'Microsoft.Web/sites/basicPublishingCredentialsPolicies@2024-04-01' = {
  parent: site
  name: 'ftp'
  properties: { allow: false }
}

resource scm 'Microsoft.Web/sites/basicPublishingCredentialsPolicies@2024-04-01' = {
  parent: site
  name: 'scm'
  properties: { allow: false }
}

resource workspace 'Microsoft.OperationalInsights/workspaces@2023-09-01' existing = if (!empty(workspaceName)) {
  name: workspaceName
}

// The API writes one JSON line per request to stdout. Sending console and HTTP logs to Log
// Analytics makes failed requests searchable (AppServiceConsoleLogs, AppServiceHTTPLogs).
resource diag 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = if (!empty(workspaceName)) {
  name: 'api-logs'
  scope: site
  properties: {
    workspaceId: workspace.id
    logs: [
      { category: 'AppServiceConsoleLogs', enabled: true }
      { category: 'AppServiceHTTPLogs', enabled: true }
    ]
  }
}

output principalId string = site.identity.principalId
output stagingPrincipalId string = staging.identity.principalId
output hostname string = site.properties.defaultHostName
