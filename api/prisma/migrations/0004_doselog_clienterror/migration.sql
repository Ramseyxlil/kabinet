BEGIN TRY

BEGIN TRAN;

-- CreateTable
CREATE TABLE [dbo].[DoseLog] (
    [id] UNIQUEIDENTIFIER NOT NULL,
    [packId] UNIQUEIDENTIFIER NOT NULL,
    [householdId] UNIQUEIDENTIFIER NOT NULL,
    [scheduledFor] DATETIME2 NOT NULL,
    [action] NVARCHAR(10) NOT NULL,
    [byMemberId] UNIQUEIDENTIFIER,
    [at] DATETIME2 NOT NULL CONSTRAINT [DoseLog_at_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [DoseLog_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [DoseLog_packId_scheduledFor_key] UNIQUE NONCLUSTERED ([packId],[scheduledFor])
);

-- CreateTable
CREATE TABLE [dbo].[ClientError] (
    [id] UNIQUEIDENTIFIER NOT NULL,
    [code] NVARCHAR(40) NOT NULL,
    [screen] NVARCHAR(60) NOT NULL,
    [action] NVARCHAR(30) NOT NULL,
    [status] INT,
    [appVersion] NVARCHAR(20),
    [householdId] UNIQUEIDENTIFIER,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [ClientError_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [ClientError_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateIndex
CREATE NONCLUSTERED INDEX [DoseLog_householdId_scheduledFor_idx] ON [dbo].[DoseLog]([householdId], [scheduledFor]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [ClientError_code_createdAt_idx] ON [dbo].[ClientError]([code], [createdAt]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [ClientError_createdAt_idx] ON [dbo].[ClientError]([createdAt]);

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH

