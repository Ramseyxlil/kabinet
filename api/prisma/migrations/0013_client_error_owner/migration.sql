-- ECHO reads a person's own recent app errors. Errors from a phone without an account had no owner,
-- so they are now kept with the phone's device id, and signed-in errors with the account too.
ALTER TABLE [dbo].[ClientError] ADD [deviceId] NVARCHAR(80) NULL, [memberId] UNIQUEIDENTIFIER NULL;
CREATE INDEX [ClientError_deviceId_createdAt_idx] ON [dbo].[ClientError]([deviceId], [createdAt]);
CREATE INDEX [ClientError_householdId_createdAt_idx] ON [dbo].[ClientError]([householdId], [createdAt]);
