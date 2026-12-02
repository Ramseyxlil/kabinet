BEGIN TRY

BEGIN TRAN;

-- Health profile: lab results the person confirmed (encrypted JSON) and immunisations given.
CREATE TABLE [dbo].[LabResult] (
    [id] UNIQUEIDENTIFIER NOT NULL CONSTRAINT [LabResult_id_df] DEFAULT NEWID(),
    [householdId] UNIQUEIDENTIFIER NOT NULL,
    [personId] UNIQUEIDENTIFIER NOT NULL,
    [takenAt] DATETIME2 NOT NULL,
    [dataEnc] NVARCHAR(MAX) NOT NULL,
    [familyShared] BIT NOT NULL CONSTRAINT [LabResult_familyShared_df] DEFAULT 0,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [LabResult_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [deletedAt] DATETIME2,
    CONSTRAINT [LabResult_pkey] PRIMARY KEY CLUSTERED ([id])
);
CREATE NONCLUSTERED INDEX [LabResult_personId_takenAt_idx] ON [dbo].[LabResult]([personId], [takenAt]);

CREATE TABLE [dbo].[Immunisation] (
    [id] UNIQUEIDENTIFIER NOT NULL CONSTRAINT [Immunisation_id_df] DEFAULT NEWID(),
    [householdId] UNIQUEIDENTIFIER NOT NULL,
    [personId] UNIQUEIDENTIFIER NOT NULL,
    [vaccineKey] NVARCHAR(40) NOT NULL,
    [givenAt] DATETIME2 NOT NULL,
    [placeEnc] NVARCHAR(1000),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Immunisation_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [deletedAt] DATETIME2,
    CONSTRAINT [Immunisation_pkey] PRIMARY KEY CLUSTERED ([id])
);
CREATE NONCLUSTERED INDEX [Immunisation_personId_idx] ON [dbo].[Immunisation]([personId]);

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
