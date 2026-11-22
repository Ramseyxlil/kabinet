BEGIN TRY

BEGIN TRAN;

-- AlterTable
ALTER TABLE [dbo].[Pack] ADD [addedByMemberId] UNIQUEIDENTIFIER,
[clashes] NVARCHAR(4000) NOT NULL CONSTRAINT [Pack_clashes_df] DEFAULT '[]',
[courseDays] INT,
[courseStartedAt] DATETIME2,
[packSize] INT,
[trackByDate] BIT NOT NULL CONSTRAINT [Pack_trackByDate_df] DEFAULT 0,
[unitsPerDose] FLOAT(53);

-- CreateTable
CREATE TABLE [dbo].[Family] (
    [id] UNIQUEIDENTIFIER NOT NULL,
    [name] NVARCHAR(80) NOT NULL,
    [ownerMemberId] UNIQUEIDENTIFIER NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Family_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [deletedAt] DATETIME2,
    CONSTRAINT [Family_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[FamilyMember] (
    [id] UNIQUEIDENTIFIER NOT NULL,
    [familyId] UNIQUEIDENTIFIER NOT NULL,
    [role] NVARCHAR(12) NOT NULL,
    [memberId] UNIQUEIDENTIFIER,
    [householdId] UNIQUEIDENTIFIER NOT NULL,
    [personId] UNIQUEIDENTIFIER,
    [displayName] NVARCHAR(80) NOT NULL,
    [share] NVARCHAR(400) NOT NULL CONSTRAINT [FamilyMember_share_df] DEFAULT '{}',
    [missedWindowMin] INT NOT NULL CONSTRAINT [FamilyMember_missedWindowMin_df] DEFAULT 0,
    [secondWindowMin] INT NOT NULL CONSTRAINT [FamilyMember_secondWindowMin_df] DEFAULT 0,
    [missedConsentAt] DATETIME2,
    [joinedAt] DATETIME2 NOT NULL CONSTRAINT [FamilyMember_joinedAt_df] DEFAULT CURRENT_TIMESTAMP,
    [leftAt] DATETIME2,
    CONSTRAINT [FamilyMember_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[FamilyInvite] (
    [id] UNIQUEIDENTIFIER NOT NULL,
    [familyId] UNIQUEIDENTIFIER NOT NULL,
    [tokenHash] NVARCHAR(100) NOT NULL,
    [role] NVARCHAR(12) NOT NULL,
    [createdBy] UNIQUEIDENTIFIER NOT NULL,
    [expiresAt] DATETIME2 NOT NULL,
    [usedAt] DATETIME2,
    [usedBy] UNIQUEIDENTIFIER,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [FamilyInvite_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [FamilyInvite_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [FamilyInvite_tokenHash_key] UNIQUE NONCLUSTERED ([tokenHash])
);

-- CreateTable
CREATE TABLE [dbo].[Entitlement] (
    [id] UNIQUEIDENTIFIER NOT NULL,
    [familyId] UNIQUEIDENTIFIER,
    [memberId] UNIQUEIDENTIFIER,
    [entitlement] NVARCHAR(30) NOT NULL,
    [source] NVARCHAR(30) NOT NULL,
    [startAt] DATETIME2 NOT NULL CONSTRAINT [Entitlement_startAt_df] DEFAULT CURRENT_TIMESTAMP,
    [endAt] DATETIME2,
    [payerMemberId] UNIQUEIDENTIFIER,
    [subscriptionId] UNIQUEIDENTIFIER,
    [revokedAt] DATETIME2,
    [note] NVARCHAR(300),
    CONSTRAINT [Entitlement_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[Subscription] (
    [id] UNIQUEIDENTIFIER NOT NULL,
    [purchaseTokenHash] NVARCHAR(100) NOT NULL,
    [purchaseTokenEnc] NVARCHAR(2000) NOT NULL,
    [productId] NVARCHAR(100) NOT NULL,
    [basePlanId] NVARCHAR(100),
    [familyId] UNIQUEIDENTIFIER NOT NULL,
    [payerMemberId] UNIQUEIDENTIFIER NOT NULL,
    [state] NVARCHAR(30) NOT NULL,
    [expiryAt] DATETIME2,
    [autoRenewing] BIT NOT NULL CONSTRAINT [Subscription_autoRenewing_df] DEFAULT 0,
    [linkedTokenHash] NVARCHAR(100),
    [regionCode] NVARCHAR(8),
    [lastEventAt] DATETIME2,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Subscription_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [Subscription_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [Subscription_purchaseTokenHash_key] UNIQUE NONCLUSTERED ([purchaseTokenHash])
);

-- CreateTable
CREATE TABLE [dbo].[SponsorBatch] (
    [id] UNIQUEIDENTIFIER NOT NULL,
    [sponsorName] NVARCHAR(120) NOT NULL,
    [seats] INT NOT NULL,
    [endsAt] DATETIME2 NOT NULL,
    [createdBy] NVARCHAR(200) NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [SponsorBatch_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [revokedAt] DATETIME2,
    CONSTRAINT [SponsorBatch_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[SponsorCode] (
    [id] UNIQUEIDENTIFIER NOT NULL,
    [batchId] UNIQUEIDENTIFIER NOT NULL,
    [codeHash] NVARCHAR(100) NOT NULL,
    [redeemedFamilyId] UNIQUEIDENTIFIER,
    [redeemedAt] DATETIME2,
    CONSTRAINT [SponsorCode_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [SponsorCode_codeHash_key] UNIQUE NONCLUSTERED ([codeHash])
);

-- CreateTable
CREATE TABLE [dbo].[DiaryEntry] (
    [id] UNIQUEIDENTIFIER NOT NULL,
    [householdId] UNIQUEIDENTIFIER NOT NULL,
    [personId] UNIQUEIDENTIFIER NOT NULL,
    [packId] UNIQUEIDENTIFIER,
    [at] DATETIME2 NOT NULL CONSTRAINT [DiaryEntry_at_df] DEFAULT CURRENT_TIMESTAMP,
    [textEnc] NVARCHAR(max) NOT NULL,
    [source] NVARCHAR(8) NOT NULL,
    [redFlags] NVARCHAR(400) NOT NULL CONSTRAINT [DiaryEntry_redFlags_df] DEFAULT '[]',
    [byMemberId] UNIQUEIDENTIFIER,
    [deletedAt] DATETIME2,
    CONSTRAINT [DiaryEntry_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[Reading] (
    [id] UNIQUEIDENTIFIER NOT NULL,
    [householdId] UNIQUEIDENTIFIER NOT NULL,
    [personId] UNIQUEIDENTIFIER NOT NULL,
    [kind] NVARCHAR(8) NOT NULL,
    [valuesEnc] NVARCHAR(1000) NOT NULL,
    [at] DATETIME2 NOT NULL,
    [flag] NVARCHAR(30),
    [byMemberId] UNIQUEIDENTIFIER,
    [deletedAt] DATETIME2,
    CONSTRAINT [Reading_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[ClinicShare] (
    [id] UNIQUEIDENTIFIER NOT NULL,
    [householdId] UNIQUEIDENTIFIER NOT NULL,
    [personId] UNIQUEIDENTIFIER NOT NULL,
    [tokenHash] NVARCHAR(100) NOT NULL,
    [expiresAt] DATETIME2 NOT NULL,
    [revokedAt] DATETIME2,
    [viewCount] INT NOT NULL CONSTRAINT [ClinicShare_viewCount_df] DEFAULT 0,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [ClinicShare_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [ClinicShare_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [ClinicShare_tokenHash_key] UNIQUE NONCLUSTERED ([tokenHash])
);

-- CreateTable
CREATE TABLE [dbo].[FastingPlan] (
    [id] UNIQUEIDENTIFIER NOT NULL,
    [householdId] UNIQUEIDENTIFIER NOT NULL,
    [personId] UNIQUEIDENTIFIER NOT NULL,
    [startDate] DATETIME2 NOT NULL,
    [endDate] DATETIME2 NOT NULL,
    [windowStart] NVARCHAR(5) NOT NULL,
    [windowEnd] NVARCHAR(5) NOT NULL,
    [prior] NVARCHAR(4000) NOT NULL CONSTRAINT [FastingPlan_prior_df] DEFAULT '{}',
    [appliedAt] DATETIME2,
    [revertedAt] DATETIME2,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [FastingPlan_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [FastingPlan_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[RuleSignoff] (
    [id] UNIQUEIDENTIFIER NOT NULL,
    [ruleId] NVARCHAR(60) NOT NULL,
    [version] NVARCHAR(20) NOT NULL,
    [status] NVARCHAR(12) NOT NULL,
    [signedBy] NVARCHAR(200),
    [signedAt] DATETIME2,
    [note] NVARCHAR(1000),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [RuleSignoff_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [RuleSignoff_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [RuleSignoff_ruleId_version_key] UNIQUE NONCLUSTERED ([ruleId],[version])
);

-- CreateTable
CREATE TABLE [dbo].[SupportTicket] (
    [id] UNIQUEIDENTIFIER NOT NULL,
    [kind] NVARCHAR(12) NOT NULL,
    [errorCode] NVARCHAR(40),
    [memberId] UNIQUEIDENTIFIER,
    [subject] NVARCHAR(200) NOT NULL,
    [body] NVARCHAR(4000),
    [status] NVARCHAR(10) NOT NULL CONSTRAINT [SupportTicket_status_df] DEFAULT 'open',
    [replies] NVARCHAR(max) NOT NULL CONSTRAINT [SupportTicket_replies_df] DEFAULT '[]',
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [SupportTicket_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [SupportTicket_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[AdminRole] (
    [email] NVARCHAR(200) NOT NULL,
    [role] NVARCHAR(20) NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [AdminRole_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [AdminRole_pkey] PRIMARY KEY CLUSTERED ([email])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Family_ownerMemberId_idx] ON [dbo].[Family]([ownerMemberId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [FamilyMember_familyId_idx] ON [dbo].[FamilyMember]([familyId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [FamilyMember_memberId_idx] ON [dbo].[FamilyMember]([memberId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [FamilyMember_personId_idx] ON [dbo].[FamilyMember]([personId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [FamilyInvite_familyId_idx] ON [dbo].[FamilyInvite]([familyId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Entitlement_familyId_entitlement_idx] ON [dbo].[Entitlement]([familyId], [entitlement]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Entitlement_memberId_entitlement_idx] ON [dbo].[Entitlement]([memberId], [entitlement]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Subscription_familyId_idx] ON [dbo].[Subscription]([familyId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Subscription_payerMemberId_idx] ON [dbo].[Subscription]([payerMemberId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [SponsorCode_batchId_idx] ON [dbo].[SponsorCode]([batchId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [DiaryEntry_householdId_personId_at_idx] ON [dbo].[DiaryEntry]([householdId], [personId], [at]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Reading_householdId_personId_at_idx] ON [dbo].[Reading]([householdId], [personId], [at]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [ClinicShare_householdId_idx] ON [dbo].[ClinicShare]([householdId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [FastingPlan_householdId_personId_idx] ON [dbo].[FastingPlan]([householdId], [personId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [SupportTicket_status_createdAt_idx] ON [dbo].[SupportTicket]([status], [createdAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [SupportTicket_errorCode_idx] ON [dbo].[SupportTicket]([errorCode]);

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH

