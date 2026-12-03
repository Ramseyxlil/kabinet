-- Live support chat: a guest's chat is found again by the phone's device id (no account needed).
ALTER TABLE [dbo].[SupportTicket] ADD [deviceId] NVARCHAR(80) NULL;
CREATE INDEX [SupportTicket_deviceId_idx] ON [dbo].[SupportTicket]([deviceId]);
