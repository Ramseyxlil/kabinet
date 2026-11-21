-- AuditLog is append-only: the database refuses updates and deletes, whoever asks.
CREATE TRIGGER [dbo].[AuditLog_AppendOnly] ON [dbo].[AuditLog] INSTEAD OF UPDATE, DELETE AS BEGIN THROW 51000, 'AuditLog is append-only', 1; END;
