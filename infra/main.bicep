// Kabinet production infrastructure. Deploy into your resource group with:
//   cp infra/main.parameters.example.json infra/main.parameters.json   (then fill it in; it is git-ignored)
//   az deployment group create -g <resource-group> -f infra/main.bicep -p infra/main.parameters.json
targetScope = 'resourceGroup'

@description('Primary region for all regional resources.')
param location string = 'southafricanorth'

@description('Short suffix that keeps global names unique. Defaults to a stable hash of the resource group.')
param suffix string = take(uniqueString(resourceGroup().id), 6)

@description('Object id of the Entra group that administers Azure SQL.')
param sqlAdminGroupObjectId string

@description('Display name of the Entra group that administers Azure SQL.')
param sqlAdminGroupName string = 'kabinet-sql-admins'

@description('Object ids of people or pipelines allowed to manage Key Vault secrets.')
param secretOfficerObjectIds array = []

@description('Client id of the Entra app registration that protects /admin.')
param adminClientId string = ''

@description('Azure OpenAI model deployment name.')
param openAiDeploymentName string = 'gpt-4.1-mini'

@description('Azure OpenAI deployment capacity in thousands of tokens per minute.')
param openAiCapacity int = 50

@description('Log Analytics daily ingestion cap in GB.')
param logDailyCapGb string = '0.3'

@description('Use the free Speech tier (one per subscription per region).')
param speechSku string = 'F0'

@description('Optional public IP allowed through the SQL firewall for admin scripts.')
param adminClientIp string = ''

@description('Owner email for approvals, alerts and the weekly digest.')
param ownerEmail string = 'abdulrafiu@izusoft.tech'

@description('Monthly budget in USD used by the ops agent.')
param monthlyBudgetUsd int = 70

@description('Notification Hubs tier: Free (500 devices) or Basic.')
param notificationHubSku string = 'Free'

@description('Set to true once the SMS partner (Messaging Connect) is set up.')
param smsAlertsEnabled bool = false

var webAppName = 'kabinet-${suffix}'
var tags = {
  app: 'kabinet'
  env: 'prod'
}

module monitoring 'modules/monitoring.bicep' = {
  name: 'monitoring'
  params: {
    location: location
    suffix: suffix
    dailyCapGb: logDailyCapGb
    tags: tags
  }
}

module storage 'modules/storage.bicep' = {
  name: 'storage'
  params: {
    location: location
    suffix: suffix
    tags: tags
  }
}

module keyVault 'modules/keyvault.bicep' = {
  name: 'keyvault'
  params: {
    location: location
    suffix: suffix
    tags: tags
  }
}

module sql 'modules/sql.bicep' = {
  name: 'sql'
  params: {
    location: location
    suffix: suffix
    adminGroupObjectId: sqlAdminGroupObjectId
    adminGroupName: sqlAdminGroupName
    adminClientIp: adminClientIp
    tags: tags
  }
}

module ai 'modules/ai.bicep' = {
  name: 'ai'
  params: {
    location: location
    suffix: suffix
    openAiDeploymentName: openAiDeploymentName
    openAiCapacity: openAiCapacity
    speechSku: speechSku
    tags: tags
  }
}

module live 'modules/live.bicep' = {
  name: 'live'
  params: {
    location: location
    suffix: suffix
    tags: tags
  }
}

module comms 'modules/comms.bicep' = {
  name: 'comms'
  params: {
    suffix: suffix
    keyVaultName: keyVault.outputs.name
    tags: tags
  }
}

@description('Region for Notification Hubs: one without availability zones, as zone redundancy is billed separately and forced on where zones exist (see modules/notifications.bicep).')
param notificationsLocation string = 'ukwest'

module notifications 'modules/notifications.bicep' = {
  name: 'notifications'
  params: {
    location: notificationsLocation
    suffix: suffix
    keyVaultName: keyVault.outputs.name
    sku: notificationHubSku
    tags: tags
  }
}

// Google Play billing from Azure: workload identity federation (no key file) and the
// authenticated Pub/Sub push for real-time developer notifications. See docs/PAYMENTS.md.
@description('Google workload identity provider, //iam.googleapis.com/projects/<number>/locations/global/workloadIdentityPools/<pool>/providers/<provider>. Empty turns Play billing off.')
param googleWifProvider string = ''
@description('Google service account that calls the Play Developer API.')
param googlePlayServiceAccount string = ''
@description('Google service account that signs the Pub/Sub push to /api/play-rtdn.')
param rtdnPushServiceAccount string = ''
param playPackage string = 'com.stonfagames.kabinet'
@description('Web OAuth client ids for "Continue with Google", comma separated. Empty hides the button.')
param googleOauthClientIds string = ''

@description('Public source code link shown in the app (AGPL: users of the service are offered the source).')
param sourceUrl string = 'https://github.com/Ramseyxlil/kabinet'

var playSettings = {
  GOOGLE_WIF_PROVIDER: googleWifProvider
  GOOGLE_PLAY_SA: googlePlayServiceAccount
  RTDN_AUDIENCE: 'https://func-kabinet-${suffix}.azurewebsites.net/api/play-rtdn'
  RTDN_PUSH_SA: rtdnPushServiceAccount
  PLAY_PACKAGE: playPackage
}

module web 'modules/web.bicep' = {
  name: 'web'
  params: {
    location: location
    name: webAppName
    tags: tags
    workspaceName: monitoring.outputs.workspaceName
    appSettings: union({
      APPLICATIONINSIGHTS_CONNECTION_STRING: monitoring.outputs.appInsightsConnectionString
      GOOGLE_OAUTH_CLIENT_IDS: googleOauthClientIds
      SOURCE_URL: sourceUrl
      KEY_VAULT_URL: keyVault.outputs.uri
      SQL_SERVER: sql.outputs.serverFqdn
      SQL_DATABASE: sql.outputs.databaseName
      STORAGE_ACCOUNT: storage.outputs.name
      OPENAI_ENDPOINT: ai.outputs.openAiEndpoint
      OPENAI_DEPLOYMENT: openAiDeploymentName
      OPENAI_EMBEDDING_DEPLOYMENT: 'text-embedding-3-small'
      CONTENT_SAFETY_ENDPOINT: ai.outputs.contentSafetyEndpoint
      WEB_PUBSUB_ENDPOINT: live.outputs.endpoint
      DOC_INTELLIGENCE_ENDPOINT: ai.outputs.docIntelEndpoint
      SPEECH_ENDPOINT: ai.outputs.speechEndpoint
      SPEECH_REGION: location
      SPEECH_RESOURCE_ID: ai.outputs.speechId
      ACS_ENDPOINT: comms.outputs.endpoint
      ACS_EMAIL_SENDER: comms.outputs.sender
      EMAIL_REPLY_TO: ownerEmail
      ENTRA_TENANT_ID: tenant().tenantId
      ENTRA_ADMIN_CLIENT_ID: adminClientId
      PUBLIC_BASE_URL: 'https://${webAppName}.azurewebsites.net'
      OTP_SMS_ENABLED: 'false'
      SMS_ALERTS_ENABLED: string(smsAlertsEnabled)
      NOTIFICATION_HUB_NAME: notifications.outputs.hubName
      FUNCTIONS_BASE_URL: 'https://func-kabinet-${suffix}.azurewebsites.net'
      OWNER_EMAIL: ownerEmail
      NODE_ENV: 'production'
      SCM_DO_BUILD_DURING_DEPLOYMENT: 'false'
      WEBSITE_RUN_FROM_PACKAGE: '1'
    }, playSettings)
  }
}

module functions 'modules/functions.bicep' = {
  name: 'functions'
  params: {
    location: location
    suffix: suffix
    storageAccountName: storage.outputs.name
    deployContainerUrl: '${storage.outputs.blobEndpoint}deploy-functions'
    tags: tags
    appSettings: union({
      APPLICATIONINSIGHTS_CONNECTION_STRING: monitoring.outputs.appInsightsConnectionString
      KEY_VAULT_URL: keyVault.outputs.uri
      SQL_SERVER: sql.outputs.serverFqdn
      SQL_DATABASE: sql.outputs.databaseName
      STORAGE_ACCOUNT: storage.outputs.name
      OPENAI_ENDPOINT: ai.outputs.openAiEndpoint
      OPENAI_DEPLOYMENT: openAiDeploymentName
      OPENAI_EMBEDDING_DEPLOYMENT: 'text-embedding-3-small'
      CONTENT_SAFETY_ENDPOINT: ai.outputs.contentSafetyEndpoint
      WEB_PUBSUB_ENDPOINT: live.outputs.endpoint
      PUBLIC_BASE_URL: 'https://${webAppName}.azurewebsites.net'
      ACS_ENDPOINT: comms.outputs.endpoint
      ACS_EMAIL_SENDER: comms.outputs.sender
      EMAIL_REPLY_TO: ownerEmail
      SPEECH_ENDPOINT: ai.outputs.speechEndpoint
      SPEECH_REGION: location
      SPEECH_RESOURCE_ID: ai.outputs.speechId
      NOTIFICATION_HUB_NAME: notifications.outputs.hubName
      SMS_ALERTS_ENABLED: string(smsAlertsEnabled)
      OWNER_EMAIL: ownerEmail
      MONTHLY_BUDGET_USD: string(monthlyBudgetUsd)
      AZURE_SUBSCRIPTION_ID: subscription().subscriptionId
      AZURE_RESOURCE_GROUP: resourceGroup().name
      LOG_WORKSPACE_ID: monitoring.outputs.workspaceCustomerId
      WEB_APP_NAME: webAppName
    }, playSettings)
  }
}

module roles 'modules/roles.bicep' = {
  name: 'roles'
  params: {
    principalIds: [
      web.outputs.principalId
      web.outputs.stagingPrincipalId
      functions.outputs.principalId
    ]
    functionPrincipalId: functions.outputs.principalId
    webPrincipalIds: [
      web.outputs.principalId
      web.outputs.stagingPrincipalId
    ]
    secretOfficerObjectIds: secretOfficerObjectIds
    keyVaultName: keyVault.outputs.name
    storageAccountName: storage.outputs.name
    openAiName: ai.outputs.openAiName
    speechName: ai.outputs.speechName
    acsName: comms.outputs.name
    workspaceName: monitoring.outputs.workspaceName
    contentSafetyName: ai.outputs.contentSafetyName
    docIntelName: ai.outputs.docIntelName
    webPubSubName: live.outputs.name
  }
}

output webAppName string = webAppName
output webAppUrl string = 'https://${webAppName}.azurewebsites.net'
output functionAppName string = functions.outputs.name
output keyVaultName string = keyVault.outputs.name
output keyVaultUri string = keyVault.outputs.uri
output sqlServerFqdn string = sql.outputs.serverFqdn
output sqlServerName string = sql.outputs.serverName
output sqlDatabaseName string = sql.outputs.databaseName
output storageAccountName string = storage.outputs.name
output openAiEndpoint string = ai.outputs.openAiEndpoint
output speechEndpoint string = ai.outputs.speechEndpoint
output acsEndpoint string = comms.outputs.endpoint
output acsSender string = comms.outputs.sender
output webPrincipalId string = web.outputs.principalId
output webStagingPrincipalId string = web.outputs.stagingPrincipalId
output functionPrincipalId string = functions.outputs.principalId
