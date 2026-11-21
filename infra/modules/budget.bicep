// Monthly cost budget for the resource group. Deployed on its own so a subscription
// type without Cost Management budgets does not block the main deployment.
param amount int
param contactEmails array
param startDate string

resource budget 'Microsoft.Consumption/budgets@2023-11-01' = {
  name: 'budget-kabinet-monthly'
  properties: {
    category: 'Cost'
    amount: amount
    timeGrain: 'Monthly'
    timePeriod: { startDate: startDate }
    notifications: {
      actual50: { enabled: true, operator: 'GreaterThanOrEqualTo', threshold: 50, contactEmails: contactEmails, contactRoles: [ 'Owner' ], thresholdType: 'Actual' }
      actual80: { enabled: true, operator: 'GreaterThanOrEqualTo', threshold: 80, contactEmails: contactEmails, contactRoles: [ 'Owner' ], thresholdType: 'Actual' }
      actual100: { enabled: true, operator: 'GreaterThanOrEqualTo', threshold: 100, contactEmails: contactEmails, contactRoles: [ 'Owner' ], thresholdType: 'Actual' }
    }
  }
}
