BEGIN TRY

BEGIN TRAN;

-- What Ask Kabinet may answer from: leaflet and help-doc chunks with their section and a
-- 512-dimension embedding (text-embedding-3-small), searched with VECTOR_DISTANCE.
CREATE TABLE [dbo].[KnowledgeChunk] (
    [id] BIGINT NOT NULL IDENTITY(1,1),
    [source] NVARCHAR(20) NOT NULL,
    [docKey] NVARCHAR(100) NOT NULL,
    [productId] INT,
    [section] NVARCHAR(120) NOT NULL,
    [ord] INT NOT NULL,
    [text] NVARCHAR(4000) NOT NULL,
    [docHash] NVARCHAR(64) NOT NULL,
    [embedding] VECTOR(512),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [KnowledgeChunk_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [KnowledgeChunk_pkey] PRIMARY KEY CLUSTERED ([id])
);
CREATE NONCLUSTERED INDEX [KnowledgeChunk_source_docKey_idx] ON [dbo].[KnowledgeChunk]([source], [docKey]);
CREATE NONCLUSTERED INDEX [KnowledgeChunk_productId_idx] ON [dbo].[KnowledgeChunk]([productId]);

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
