BEGIN TRY

BEGIN TRAN;

-- AlterTable
ALTER TABLE [dbo].[Member] ADD [appVersion] NVARCHAR(20),
[notifyPrefs] NVARCHAR(300) NOT NULL CONSTRAINT [Member_notifyPrefs_df] DEFAULT '{"push":true,"sms":true,"email":true}',
[phoneEnc] NVARCHAR(500),
[sessionVersion] INT NOT NULL CONSTRAINT [Member_sessionVersion_df] DEFAULT 0,
[snapCapResetAt] DATETIME2,
[state] NVARCHAR(40),
[suspendReason] NVARCHAR(500),
[suspendedAt] DATETIME2;

-- AlterTable
ALTER TABLE [dbo].[LeafletText] ADD [quality] NVARCHAR(500),
[textHash] NVARCHAR(64);

-- AlterTable
ALTER TABLE [dbo].[Pack] ADD [verdictUpdatedAt] DATETIME2;

-- AlterTable
ALTER TABLE [dbo].[Alert] ADD [confidence] FLOAT(53),
[retractReason] NVARCHAR(500),
[retractedAt] DATETIME2,
[triageDecision] NVARCHAR(30),
[triageReason] NVARCHAR(1000);

-- AlterTable
ALTER TABLE [dbo].[ExplainCache] ADD [hidden] BIT NOT NULL CONSTRAINT [ExplainCache_hidden_df] DEFAULT 0,
[hiddenReason] NVARCHAR(300);

-- AlterTable
ALTER TABLE [dbo].[OutputReport] ADD [category] NVARCHAR(30),
[critical] BIT NOT NULL CONSTRAINT [OutputReport_critical_df] DEFAULT 0,
[triagedAt] DATETIME2;

-- AlterTable
ALTER TABLE [dbo].[AuditLog] ADD [reason] NVARCHAR(1000);

-- CreateTable
CREATE TABLE [dbo].[AgentRun] (
    [id] UNIQUEIDENTIFIER NOT NULL,
    [agent] NVARCHAR(40) NOT NULL,
    [trigger] NVARCHAR(60) NOT NULL,
    [inputs] NVARCHAR(max) NOT NULL CONSTRAINT [AgentRun_inputs_df] DEFAULT '{}',
    [decision] NVARCHAR(60),
    [reason] NVARCHAR(2000),
    [confidence] FLOAT(53),
    [outcome] NVARCHAR(30) NOT NULL CONSTRAINT [AgentRun_outcome_df] DEFAULT 'running',
    [refId] NVARCHAR(80),
    [startedAt] DATETIME2 NOT NULL CONSTRAINT [AgentRun_startedAt_df] DEFAULT CURRENT_TIMESTAMP,
    [finishedAt] DATETIME2,
    [durationMs] INT,
    CONSTRAINT [AgentRun_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[Approval] (
    [id] UNIQUEIDENTIFIER NOT NULL,
    [kind] NVARCHAR(40) NOT NULL,
    [title] NVARCHAR(300) NOT NULL,
    [summary] NVARCHAR(2000) NOT NULL,
    [evidence] NVARCHAR(max) NOT NULL CONSTRAINT [Approval_evidence_df] DEFAULT '[]',
    [onApprove] NVARCHAR(1000) NOT NULL,
    [onReject] NVARCHAR(1000) NOT NULL,
    [safeDefault] NVARCHAR(10) NOT NULL,
    [refType] NVARCHAR(30),
    [refId] NVARCHAR(80),
    [dedupeKey] NVARCHAR(200) NOT NULL,
    [status] NVARCHAR(20) NOT NULL CONSTRAINT [Approval_status_df] DEFAULT 'pending',
    [tokenNonce] NVARCHAR(64) NOT NULL,
    [instanceId] NVARCHAR(100),
    [deadline] DATETIME2 NOT NULL,
    [remindAt] DATETIME2,
    [remindedAt] DATETIME2,
    [emailSentAt] DATETIME2,
    [decidedAt] DATETIME2,
    [decidedBy] NVARCHAR(200),
    [decisionNote] NVARCHAR(500),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Approval_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [Approval_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [Approval_dedupeKey_key] UNIQUE NONCLUSTERED ([dedupeKey])
);

-- CreateTable
CREATE TABLE [dbo].[SystemState] (
    [key] NVARCHAR(100) NOT NULL,
    [value] NVARCHAR(max) NOT NULL,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [SystemState_pkey] PRIMARY KEY CLUSTERED ([key])
);

-- CreateTable
CREATE TABLE [dbo].[Notification] (
    [id] UNIQUEIDENTIFIER NOT NULL,
    [householdId] UNIQUEIDENTIFIER NOT NULL,
    [memberId] UNIQUEIDENTIFIER,
    [type] NVARCHAR(40) NOT NULL,
    [priority] NVARCHAR(10) NOT NULL,
    [titleEn] NVARCHAR(200) NOT NULL,
    [titlePcm] NVARCHAR(200) NOT NULL,
    [bodyEn] NVARCHAR(1000) NOT NULL,
    [bodyPcm] NVARCHAR(1000) NOT NULL,
    [deepLink] NVARCHAR(300),
    [dedupeKey] NVARCHAR(200) NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Notification_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [readAt] DATETIME2,
    CONSTRAINT [Notification_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [Notification_householdId_dedupeKey_key] UNIQUE NONCLUSTERED ([householdId],[dedupeKey])
);

-- CreateTable
CREATE TABLE [dbo].[NotificationSend] (
    [id] UNIQUEIDENTIFIER NOT NULL,
    [notificationId] UNIQUEIDENTIFIER NOT NULL,
    [channel] NVARCHAR(10) NOT NULL,
    [status] NVARCHAR(20) NOT NULL,
    [providerId] NVARCHAR(200),
    [error] NVARCHAR(1000),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [NotificationSend_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [NotificationSend_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[PushDevice] (
    [id] UNIQUEIDENTIFIER NOT NULL,
    [memberId] UNIQUEIDENTIFIER NOT NULL,
    [householdId] UNIQUEIDENTIFIER NOT NULL,
    [platform] NVARCHAR(10) NOT NULL,
    [tokenHash] NVARCHAR(100) NOT NULL,
    [installationId] NVARCHAR(100) NOT NULL,
    [appVersion] NVARCHAR(20),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [PushDevice_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [lastSeenAt] DATETIME2 NOT NULL CONSTRAINT [PushDevice_lastSeenAt_df] DEFAULT CURRENT_TIMESTAMP,
    [disabledAt] DATETIME2,
    CONSTRAINT [PushDevice_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [PushDevice_tokenHash_key] UNIQUE NONCLUSTERED ([tokenHash])
);

-- CreateTable
CREATE TABLE [dbo].[ExportRequest] (
    [id] UNIQUEIDENTIFIER NOT NULL,
    [householdId] UNIQUEIDENTIFIER NOT NULL,
    [memberId] UNIQUEIDENTIFIER NOT NULL,
    [status] NVARCHAR(20) NOT NULL CONSTRAINT [ExportRequest_status_df] DEFAULT 'pending',
    [blobPath] NVARCHAR(300),
    [expiresAt] DATETIME2,
    [error] NVARCHAR(500),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [ExportRequest_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [completedAt] DATETIME2,
    CONSTRAINT [ExportRequest_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[Broadcast] (
    [id] UNIQUEIDENTIFIER NOT NULL,
    [createdBy] NVARCHAR(200) NOT NULL,
    [segment] NVARCHAR(1000) NOT NULL CONSTRAINT [Broadcast_segment_df] DEFAULT '{}',
    [channels] NVARCHAR(200) NOT NULL CONSTRAINT [Broadcast_channels_df] DEFAULT '[]',
    [priority] NVARCHAR(10) NOT NULL CONSTRAINT [Broadcast_priority_df] DEFAULT 'normal',
    [titleEn] NVARCHAR(200) NOT NULL,
    [titlePcm] NVARCHAR(200) NOT NULL,
    [bodyEn] NVARCHAR(1000) NOT NULL,
    [bodyPcm] NVARCHAR(1000) NOT NULL,
    [audience] INT NOT NULL CONSTRAINT [Broadcast_audience_df] DEFAULT 0,
    [status] NVARCHAR(20) NOT NULL CONSTRAINT [Broadcast_status_df] DEFAULT 'draft',
    [sentCount] INT NOT NULL CONSTRAINT [Broadcast_sentCount_df] DEFAULT 0,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Broadcast_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [sentAt] DATETIME2,
    CONSTRAINT [Broadcast_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [AgentRun_agent_startedAt_idx] ON [dbo].[AgentRun]([agent], [startedAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [AgentRun_startedAt_idx] ON [dbo].[AgentRun]([startedAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Approval_status_createdAt_idx] ON [dbo].[Approval]([status], [createdAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Notification_householdId_createdAt_idx] ON [dbo].[Notification]([householdId], [createdAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [NotificationSend_notificationId_idx] ON [dbo].[NotificationSend]([notificationId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [NotificationSend_channel_createdAt_idx] ON [dbo].[NotificationSend]([channel], [createdAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [PushDevice_memberId_idx] ON [dbo].[PushDevice]([memberId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [PushDevice_householdId_idx] ON [dbo].[PushDevice]([householdId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [ExportRequest_status_createdAt_idx] ON [dbo].[ExportRequest]([status], [createdAt]);

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH

