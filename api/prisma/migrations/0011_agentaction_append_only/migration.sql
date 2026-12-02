-- AgentAction is append-only like AuditLog: an undo is a new row pointing at the one it reverses.
CREATE TRIGGER [dbo].[AgentAction_AppendOnly] ON [dbo].[AgentAction] INSTEAD OF UPDATE, DELETE AS BEGIN THROW 51000, 'AgentAction is append-only', 1; END;
