BEGIN TRY

BEGIN TRAN;

-- Agent workforce: every agent action (append-only), PILOT conversations and confirmation cards,
-- and SHIELD's temporary restrictions with appeals.
CREATE TABLE [dbo].[AgentAction] (
    [id] BIGINT NOT NULL IDENTITY(1,1),
    [agent] NVARCHAR(20) NOT NULL,
    [action] NVARCHAR(60) NOT NULL,
    [level] INT NOT NULL,
    [status] NVARCHAR(20) NOT NULL,
    [inputSummary] NVARCHAR(1000) NOT NULL,
    [reason] NVARCHAR(1000) NOT NULL,
    [result] NVARCHAR(1000),
    [reversible] BIT NOT NULL CONSTRAINT [AgentAction_reversible_df] DEFAULT 0,
    [undo] NVARCHAR(2000),
    [undoOf] BIGINT,
    [secondCheck] NVARCHAR(300),
    [onBehalfOf] NVARCHAR(120),
    [conversationId] UNIQUEIDENTIFIER,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [AgentAction_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [AgentAction_pkey] PRIMARY KEY CLUSTERED ([id])
);
CREATE NONCLUSTERED INDEX [AgentAction_agent_createdAt_idx] ON [dbo].[AgentAction]([agent], [createdAt]);
CREATE NONCLUSTERED INDEX [AgentAction_createdAt_idx] ON [dbo].[AgentAction]([createdAt]);
CREATE NONCLUSTERED INDEX [AgentAction_undoOf_idx] ON [dbo].[AgentAction]([undoOf]);

CREATE TABLE [dbo].[PilotTurn] (
    [id] UNIQUEIDENTIFIER NOT NULL CONSTRAINT [PilotTurn_id_df] DEFAULT NEWID(),
    [conversationId] UNIQUEIDENTIFIER NOT NULL,
    [role] NVARCHAR(10) NOT NULL,
    [text] NVARCHAR(4000) NOT NULL,
    [tools] NVARCHAR(MAX) NOT NULL CONSTRAINT [PilotTurn_tools_df] DEFAULT '[]',
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [PilotTurn_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [PilotTurn_pkey] PRIMARY KEY CLUSTERED ([id])
);
CREATE NONCLUSTERED INDEX [PilotTurn_conversationId_createdAt_idx] ON [dbo].[PilotTurn]([conversationId], [createdAt]);

CREATE TABLE [dbo].[PilotProposal] (
    [id] UNIQUEIDENTIFIER NOT NULL CONSTRAINT [PilotProposal_id_df] DEFAULT NEWID(),
    [conversationId] UNIQUEIDENTIFIER NOT NULL,
    [tool] NVARCHAR(60) NOT NULL,
    [args] NVARCHAR(MAX) NOT NULL,
    [card] NVARCHAR(MAX) NOT NULL,
    [typedConfirm] NVARCHAR(200),
    [status] NVARCHAR(12) NOT NULL CONSTRAINT [PilotProposal_status_df] DEFAULT 'pending',
    [expiresAt] DATETIME2 NOT NULL,
    [decidedAt] DATETIME2,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [PilotProposal_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [PilotProposal_pkey] PRIMARY KEY CLUSTERED ([id])
);

CREATE TABLE [dbo].[Restriction] (
    [id] UNIQUEIDENTIFIER NOT NULL CONSTRAINT [Restriction_id_df] DEFAULT NEWID(),
    [memberId] UNIQUEIDENTIFIER NOT NULL,
    [kind] NVARCHAR(30) NOT NULL,
    [reason] NVARCHAR(500) NOT NULL,
    [until] DATETIME2 NOT NULL,
    [appealText] NVARCHAR(2000),
    [appealStatus] NVARCHAR(12),
    [appealDecidedBy] NVARCHAR(40),
    [liftedAt] DATETIME2,
    [createdBy] NVARCHAR(40) NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Restriction_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [Restriction_pkey] PRIMARY KEY CLUSTERED ([id])
);
CREATE NONCLUSTERED INDEX [Restriction_memberId_idx] ON [dbo].[Restriction]([memberId]);

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH
