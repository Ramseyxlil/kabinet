BEGIN TRY

BEGIN TRAN;

-- CreateSchema
IF NOT EXISTS (SELECT * FROM sys.schemas WHERE name = N'dbo') EXEC sp_executesql N'CREATE SCHEMA [dbo];';

-- CreateTable
CREATE TABLE [dbo].[Household] (
    [id] UNIQUEIDENTIFIER NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Household_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [deletedAt] DATETIME2,
    CONSTRAINT [Household_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[Member] (
    [id] UNIQUEIDENTIFIER NOT NULL,
    [householdId] UNIQUEIDENTIFIER NOT NULL,
    [identityHash] NVARCHAR(100) NOT NULL,
    [identityEnc] NVARCHAR(500) NOT NULL,
    [channel] NVARCHAR(10) NOT NULL,
    [role] NVARCHAR(20) NOT NULL CONSTRAINT [Member_role_df] DEFAULT 'owner',
    [lang] NVARCHAR(5) NOT NULL CONSTRAINT [Member_lang_df] DEFAULT 'en',
    [isReviewer] BIT NOT NULL CONSTRAINT [Member_isReviewer_df] DEFAULT 0,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Member_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [lastSeenAt] DATETIME2 NOT NULL CONSTRAINT [Member_lastSeenAt_df] DEFAULT CURRENT_TIMESTAMP,
    [deletedAt] DATETIME2,
    CONSTRAINT [Member_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [Member_identityHash_key] UNIQUE NONCLUSTERED ([identityHash])
);

-- CreateTable
CREATE TABLE [dbo].[RefreshToken] (
    [id] UNIQUEIDENTIFIER NOT NULL,
    [memberId] UNIQUEIDENTIFIER NOT NULL,
    [tokenHash] NVARCHAR(100) NOT NULL,
    [expiresAt] DATETIME2 NOT NULL,
    [revokedAt] DATETIME2,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [RefreshToken_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [RefreshToken_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [RefreshToken_tokenHash_key] UNIQUE NONCLUSTERED ([tokenHash])
);

-- CreateTable
CREATE TABLE [dbo].[Person] (
    [id] UNIQUEIDENTIFIER NOT NULL,
    [householdId] UNIQUEIDENTIFIER NOT NULL,
    [displayName] NVARCHAR(80) NOT NULL,
    [healthEnc] NVARCHAR(max) NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Person_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    [deletedAt] DATETIME2,
    CONSTRAINT [Person_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[Product] (
    [id] INT NOT NULL IDENTITY(1,1),
    [greenbookId] INT NOT NULL,
    [nrn] NVARCHAR(40) NOT NULL,
    [nrnRaw] NVARCHAR(60) NOT NULL,
    [name] NVARCHAR(300) NOT NULL,
    [nameNorm] NVARCHAR(300) NOT NULL,
    [genericName] NVARCHAR(500),
    [ingredients] NVARCHAR(2000) NOT NULL,
    [strength] NVARCHAR(300),
    [form] NVARCHAR(120),
    [route] NVARCHAR(120),
    [packSize] NVARCHAR(300),
    [applicant] NVARCHAR(300),
    [manufacturer] NVARCHAR(300),
    [country] NVARCHAR(120),
    [category] NVARCHAR(120),
    [status] NVARCHAR(40),
    [approvalDate] DATETIME2,
    [expiryDate] DATETIME2,
    [atc] NVARCHAR(40),
    [smpcUrl] NVARCHAR(600),
    [detailUrl] NVARCHAR(300) NOT NULL,
    [raw] NVARCHAR(max) NOT NULL,
    [contentHash] NVARCHAR(64) NOT NULL,
    [detailFetchedAt] DATETIME2,
    [firstSeenAt] DATETIME2 NOT NULL CONSTRAINT [Product_firstSeenAt_df] DEFAULT CURRENT_TIMESTAMP,
    [lastSeenAt] DATETIME2 NOT NULL CONSTRAINT [Product_lastSeenAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [Product_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [Product_greenbookId_key] UNIQUE NONCLUSTERED ([greenbookId])
);

-- CreateTable
CREATE TABLE [dbo].[LeafletText] (
    [id] INT NOT NULL IDENTITY(1,1),
    [productId] INT NOT NULL,
    [sourceUrl] NVARCHAR(600) NOT NULL,
    [blobPath] NVARCHAR(300),
    [text] NVARCHAR(max),
    [method] NVARCHAR(20) NOT NULL,
    [status] NVARCHAR(20) NOT NULL,
    [pages] INT,
    [chars] INT NOT NULL CONSTRAINT [LeafletText_chars_df] DEFAULT 0,
    [error] NVARCHAR(1000),
    [fetchedAt] DATETIME2 NOT NULL CONSTRAINT [LeafletText_fetchedAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [LeafletText_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [LeafletText_productId_key] UNIQUE NONCLUSTERED ([productId])
);

-- CreateTable
CREATE TABLE [dbo].[Pack] (
    [id] UNIQUEIDENTIFIER NOT NULL,
    [householdId] UNIQUEIDENTIFIER NOT NULL,
    [personId] UNIQUEIDENTIFIER,
    [productId] INT,
    [snapId] UNIQUEIDENTIFIER,
    [nrn] NVARCHAR(40),
    [name] NVARCHAR(300) NOT NULL,
    [ingredients] NVARCHAR(2000) NOT NULL,
    [strength] NVARCHAR(300),
    [form] NVARCHAR(120),
    [batch] NVARCHAR(60),
    [expiryDate] DATETIME2,
    [manufactureDate] DATETIME2,
    [photoPaths] NVARCHAR(2000) NOT NULL CONSTRAINT [Pack_photoPaths_df] DEFAULT '[]',
    [verdict] NVARCHAR(10) NOT NULL,
    [verdictReasons] NVARCHAR(max) NOT NULL CONSTRAINT [Pack_verdictReasons_df] DEFAULT '[]',
    [status] NVARCHAR(20) NOT NULL CONSTRAINT [Pack_status_df] DEFAULT 'active',
    [checkinEnabled] BIT NOT NULL CONSTRAINT [Pack_checkinEnabled_df] DEFAULT 0,
    [expiryReminder] BIT NOT NULL CONSTRAINT [Pack_expiryReminder_df] DEFAULT 1,
    [addedAt] DATETIME2 NOT NULL CONSTRAINT [Pack_addedAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    [deletedAt] DATETIME2,
    CONSTRAINT [Pack_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[Schedule] (
    [id] UNIQUEIDENTIFIER NOT NULL,
    [packId] UNIQUEIDENTIFIER NOT NULL,
    [times] NVARCHAR(500) NOT NULL,
    [sourceText] NVARCHAR(1000),
    [startDate] DATETIME2 NOT NULL,
    [endDate] DATETIME2,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Schedule_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [Schedule_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[Alert] (
    [id] UNIQUEIDENTIFIER NOT NULL,
    [sourceUrl] NVARCHAR(600) NOT NULL,
    [wpId] INT,
    [title] NVARCHAR(600) NOT NULL,
    [publishedAt] DATETIME2 NOT NULL,
    [bodyText] NVARCHAR(max) NOT NULL,
    [extracted] NVARCHAR(max),
    [products] NVARCHAR(max) NOT NULL CONSTRAINT [Alert_products_df] DEFAULT '[]',
    [nrns] NVARCHAR(max) NOT NULL CONSTRAINT [Alert_nrns_df] DEFAULT '[]',
    [batches] NVARCHAR(max) NOT NULL CONSTRAINT [Alert_batches_df] DEFAULT '[]',
    [manufacturers] NVARCHAR(max) NOT NULL CONSTRAINT [Alert_manufacturers_df] DEFAULT '[]',
    [alertType] NVARCHAR(20) NOT NULL CONSTRAINT [Alert_alertType_df] DEFAULT 'other',
    [concernsNigeria] BIT NOT NULL CONSTRAINT [Alert_concernsNigeria_df] DEFAULT 1,
    [isMedicine] BIT NOT NULL CONSTRAINT [Alert_isMedicine_df] DEFAULT 1,
    [status] NVARCHAR(20) NOT NULL CONSTRAINT [Alert_status_df] DEFAULT 'pending_review',
    [skipReason] NVARCHAR(300),
    [reviewedBy] NVARCHAR(200),
    [reviewedAt] DATETIME2,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Alert_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [Alert_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [Alert_sourceUrl_key] UNIQUE NONCLUSTERED ([sourceUrl])
);

-- CreateTable
CREATE TABLE [dbo].[AlertMatch] (
    [id] UNIQUEIDENTIFIER NOT NULL,
    [alertId] UNIQUEIDENTIFIER NOT NULL,
    [packId] UNIQUEIDENTIFIER NOT NULL,
    [householdId] UNIQUEIDENTIFIER NOT NULL,
    [matchedOn] NVARCHAR(20) NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [AlertMatch_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [seenAt] DATETIME2,
    CONSTRAINT [AlertMatch_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [AlertMatch_alertId_packId_key] UNIQUE NONCLUSTERED ([alertId],[packId])
);

-- CreateTable
CREATE TABLE [dbo].[Snap] (
    [id] UNIQUEIDENTIFIER NOT NULL,
    [householdId] UNIQUEIDENTIFIER,
    [memberId] UNIQUEIDENTIFIER,
    [deviceId] NVARCHAR(80),
    [personId] UNIQUEIDENTIFIER,
    [photoPaths] NVARCHAR(2000) NOT NULL CONSTRAINT [Snap_photoPaths_df] DEFAULT '[]',
    [extracted] NVARCHAR(max),
    [confirmed] NVARCHAR(max),
    [productId] INT,
    [nrn] NVARCHAR(40),
    [verdict] NVARCHAR(10),
    [reasons] NVARCHAR(max),
    [timings] NVARCHAR(2000) NOT NULL CONSTRAINT [Snap_timings_df] DEFAULT '{}',
    [promptTokens] INT NOT NULL CONSTRAINT [Snap_promptTokens_df] DEFAULT 0,
    [completionTokens] INT NOT NULL CONSTRAINT [Snap_completionTokens_df] DEFAULT 0,
    [modelCalls] INT NOT NULL CONSTRAINT [Snap_modelCalls_df] DEFAULT 0,
    [cacheHit] BIT NOT NULL CONSTRAINT [Snap_cacheHit_df] DEFAULT 0,
    [source] NVARCHAR(20) NOT NULL CONSTRAINT [Snap_source_df] DEFAULT 'photo',
    [status] NVARCHAR(20) NOT NULL CONSTRAINT [Snap_status_df] DEFAULT 'extracted',
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Snap_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [Snap_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[Document] (
    [id] UNIQUEIDENTIFIER NOT NULL,
    [householdId] UNIQUEIDENTIFIER NOT NULL,
    [personId] UNIQUEIDENTIFIER,
    [photoPaths] NVARCHAR(2000) NOT NULL CONSTRAINT [Document_photoPaths_df] DEFAULT '[]',
    [extractedEnc] NVARCHAR(max),
    [savedAt] DATETIME2,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Document_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [deletedAt] DATETIME2,
    CONSTRAINT [Document_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[ExplainCache] (
    [id] INT NOT NULL IDENTITY(1,1),
    [productId] INT NOT NULL,
    [lang] NVARCHAR(5) NOT NULL,
    [textHash] NVARCHAR(64) NOT NULL,
    [text] NVARCHAR(max) NOT NULL,
    [quotes] NVARCHAR(max) NOT NULL CONSTRAINT [ExplainCache_quotes_df] DEFAULT '[]',
    [audioPath] NVARCHAR(300),
    [durationMs] INT,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [ExplainCache_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [ExplainCache_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [ExplainCache_productId_lang_textHash_key] UNIQUE NONCLUSTERED ([productId],[lang],[textHash])
);

-- CreateTable
CREATE TABLE [dbo].[Event] (
    [id] BIGINT NOT NULL IDENTITY(1,1),
    [householdId] UNIQUEIDENTIFIER,
    [memberId] UNIQUEIDENTIFIER,
    [deviceId] NVARCHAR(80),
    [type] NVARCHAR(40) NOT NULL,
    [props] NVARCHAR(2000) NOT NULL CONSTRAINT [Event_props_df] DEFAULT '{}',
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Event_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [Event_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[OutputReport] (
    [id] UNIQUEIDENTIFIER NOT NULL,
    [householdId] UNIQUEIDENTIFIER,
    [deviceId] NVARCHAR(80),
    [kind] NVARCHAR(30) NOT NULL,
    [refId] NVARCHAR(80),
    [lang] NVARCHAR(5),
    [text] NVARCHAR(max) NOT NULL,
    [reason] NVARCHAR(1000),
    [status] NVARCHAR(20) NOT NULL CONSTRAINT [OutputReport_status_df] DEFAULT 'open',
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [OutputReport_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [OutputReport_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[NafdacReportDraft] (
    [id] UNIQUEIDENTIFIER NOT NULL,
    [householdId] UNIQUEIDENTIFIER,
    [packId] UNIQUEIDENTIFIER,
    [alertId] UNIQUEIDENTIFIER,
    [text] NVARCHAR(max) NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [NafdacReportDraft_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [NafdacReportDraft_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[OtpChallenge] (
    [id] UNIQUEIDENTIFIER NOT NULL,
    [channel] NVARCHAR(10) NOT NULL,
    [identityHash] NVARCHAR(100) NOT NULL,
    [codeHash] NVARCHAR(100) NOT NULL,
    [purpose] NVARCHAR(20) NOT NULL CONSTRAINT [OtpChallenge_purpose_df] DEFAULT 'signin',
    [attempts] INT NOT NULL CONSTRAINT [OtpChallenge_attempts_df] DEFAULT 0,
    [expiresAt] DATETIME2 NOT NULL,
    [consumedAt] DATETIME2,
    [ipHash] NVARCHAR(100),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [OtpChallenge_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [OtpChallenge_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[SyncRun] (
    [id] UNIQUEIDENTIFIER NOT NULL,
    [kind] NVARCHAR(30) NOT NULL,
    [status] NVARCHAR(20) NOT NULL CONSTRAINT [SyncRun_status_df] DEFAULT 'running',
    [counts] NVARCHAR(4000) NOT NULL CONSTRAINT [SyncRun_counts_df] DEFAULT '{}',
    [checkpoint] NVARCHAR(4000),
    [error] NVARCHAR(4000),
    [startedAt] DATETIME2 NOT NULL CONSTRAINT [SyncRun_startedAt_df] DEFAULT CURRENT_TIMESTAMP,
    [finishedAt] DATETIME2,
    CONSTRAINT [SyncRun_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[Consent] (
    [id] UNIQUEIDENTIFIER NOT NULL,
    [memberId] UNIQUEIDENTIFIER NOT NULL,
    [householdId] UNIQUEIDENTIFIER NOT NULL,
    [version] NVARCHAR(20) NOT NULL,
    [scope] NVARCHAR(40) NOT NULL,
    [grantedAt] DATETIME2 NOT NULL CONSTRAINT [Consent_grantedAt_df] DEFAULT CURRENT_TIMESTAMP,
    [withdrawnAt] DATETIME2,
    CONSTRAINT [Consent_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[DeletionRequest] (
    [id] UNIQUEIDENTIFIER NOT NULL,
    [householdId] UNIQUEIDENTIFIER,
    [identityHash] NVARCHAR(100) NOT NULL,
    [source] NVARCHAR(10) NOT NULL,
    [status] NVARCHAR(20) NOT NULL CONSTRAINT [DeletionRequest_status_df] DEFAULT 'pending',
    [requestedAt] DATETIME2 NOT NULL CONSTRAINT [DeletionRequest_requestedAt_df] DEFAULT CURRENT_TIMESTAMP,
    [softDeletedAt] DATETIME2,
    [purgedAt] DATETIME2,
    CONSTRAINT [DeletionRequest_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[UsageDay] (
    [day] NVARCHAR(10) NOT NULL,
    [promptTokens] INT NOT NULL CONSTRAINT [UsageDay_promptTokens_df] DEFAULT 0,
    [completionTokens] INT NOT NULL CONSTRAINT [UsageDay_completionTokens_df] DEFAULT 0,
    [calls] INT NOT NULL CONSTRAINT [UsageDay_calls_df] DEFAULT 0,
    CONSTRAINT [UsageDay_pkey] PRIMARY KEY CLUSTERED ([day])
);

-- CreateTable
CREATE TABLE [dbo].[AuditLog] (
    [id] BIGINT NOT NULL IDENTITY(1,1),
    [actor] NVARCHAR(200) NOT NULL,
    [action] NVARCHAR(60) NOT NULL,
    [target] NVARCHAR(200),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [AuditLog_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [AuditLog_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Member_householdId_idx] ON [dbo].[Member]([householdId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [RefreshToken_memberId_idx] ON [dbo].[RefreshToken]([memberId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Person_householdId_idx] ON [dbo].[Person]([householdId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Product_nrn_idx] ON [dbo].[Product]([nrn]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Product_nameNorm_idx] ON [dbo].[Product]([nameNorm]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Pack_householdId_idx] ON [dbo].[Pack]([householdId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Pack_personId_idx] ON [dbo].[Pack]([personId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Pack_nrn_idx] ON [dbo].[Pack]([nrn]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Schedule_packId_idx] ON [dbo].[Schedule]([packId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Alert_status_publishedAt_idx] ON [dbo].[Alert]([status], [publishedAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [AlertMatch_householdId_createdAt_idx] ON [dbo].[AlertMatch]([householdId], [createdAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Snap_householdId_createdAt_idx] ON [dbo].[Snap]([householdId], [createdAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Snap_createdAt_idx] ON [dbo].[Snap]([createdAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Snap_nrn_idx] ON [dbo].[Snap]([nrn]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Document_householdId_idx] ON [dbo].[Document]([householdId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Event_type_createdAt_idx] ON [dbo].[Event]([type], [createdAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Event_householdId_createdAt_idx] ON [dbo].[Event]([householdId], [createdAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [OutputReport_status_createdAt_idx] ON [dbo].[OutputReport]([status], [createdAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [OtpChallenge_identityHash_createdAt_idx] ON [dbo].[OtpChallenge]([identityHash], [createdAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [OtpChallenge_ipHash_createdAt_idx] ON [dbo].[OtpChallenge]([ipHash], [createdAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [SyncRun_kind_startedAt_idx] ON [dbo].[SyncRun]([kind], [startedAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Consent_memberId_idx] ON [dbo].[Consent]([memberId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Consent_householdId_idx] ON [dbo].[Consent]([householdId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [AuditLog_createdAt_idx] ON [dbo].[AuditLog]([createdAt]);

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH

