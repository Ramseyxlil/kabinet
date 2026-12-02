BEGIN TRY

BEGIN TRAN;

-- A guest's people moved into an account: the phone's local id, so a repeated import never duplicates.
ALTER TABLE [dbo].[Person] ADD [importKey] NVARCHAR(100);
CREATE NONCLUSTERED INDEX [Person_householdId_importKey_idx] ON [dbo].[Person]([householdId], [importKey]);

-- App strings in Yoruba, Hausa and Igbo: machine drafts waiting for a reviewer in Mission control.
CREATE TABLE [dbo].[TranslationString] (
    [id] UNIQUEIDENTIFIER NOT NULL CONSTRAINT [TranslationString_id_df] DEFAULT NEWID(),
    [lang] NVARCHAR(5) NOT NULL,
    [key] NVARCHAR(100) NOT NULL,
    [source] NVARCHAR(2000) NOT NULL,
    [draft] NVARCHAR(2000) NOT NULL,
    [text] NVARCHAR(2000),
    [safety] BIT NOT NULL CONSTRAINT [TranslationString_safety_df] DEFAULT 0,
    [status] NVARCHAR(20) NOT NULL CONSTRAINT [TranslationString_status_df] DEFAULT 'draft',
    [reviewedBy] NVARCHAR(200),
    [reviewedAt] DATETIME2,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [TranslationString_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL CONSTRAINT [TranslationString_updatedAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [TranslationString_pkey] PRIMARY KEY CLUSTERED ([id]),
    CONSTRAINT [TranslationString_lang_key_key] UNIQUE NONCLUSTERED ([lang], [key])
);

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
