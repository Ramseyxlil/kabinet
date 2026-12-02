BEGIN TRY

BEGIN TRAN;

-- Where an alert came from (NAFDAC or WHO) and what kind of product it is about, so food, infant
-- formula, cosmetics and herbal products can be matched to Home products.
ALTER TABLE [dbo].[Alert] ADD [source] NVARCHAR(10) NOT NULL CONSTRAINT [Alert_source_df] DEFAULT 'nafdac',
[productCategory] NVARCHAR(20) NOT NULL CONSTRAINT [Alert_productCategory_df] DEFAULT 'medicine';
CREATE NONCLUSTERED INDEX [Alert_source_status_idx] ON [dbo].[Alert]([source], [status]);

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
