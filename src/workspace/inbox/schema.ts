import type { MigrationSet } from "../../core/database";
import type { ResetOwner } from "../../core/runtime";
import { seedInbox } from "./seed";

export const inboxMigrations: MigrationSet = {
  owner: "workspace_inbox",
  migrations: [
    {
      version: 1,
      sql: `
    CREATE TABLE issue_attachments (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      issue_id TEXT NOT NULL,
      creator_id TEXT,
      title TEXT NOT NULL,
      subtitle TEXT,
      url TEXT NOT NULL,
      metadata TEXT NOT NULL CHECK(json_valid(metadata)),
      source TEXT CHECK(source IS NULL OR json_valid(source)),
      body_data TEXT,
      group_by_source INTEGER NOT NULL CHECK(group_by_source IN (0, 1)),
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      archived_at INTEGER,
      original_issue_id TEXT,
      UNIQUE(organization_id, issue_id, url),
      UNIQUE(organization_id, id),
      FOREIGN KEY(organization_id, issue_id) REFERENCES issues(organization_id, id) ON DELETE CASCADE,
      FOREIGN KEY(organization_id, creator_id) REFERENCES users(organization_id, id),
      FOREIGN KEY(organization_id, original_issue_id) REFERENCES issues(organization_id, id)
    );
    CREATE INDEX issue_attachment_issue ON issue_attachments(organization_id, issue_id, created_at, id);
    CREATE TABLE notifications (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      actor_id TEXT,
      kind TEXT NOT NULL CHECK(kind IN ('IssueNotification', 'ProjectNotification')),
      type TEXT NOT NULL,
      category TEXT NOT NULL,
      issue_id TEXT,
      project_id TEXT,
      comment_id TEXT,
      parent_comment_id TEXT,
      team_id TEXT,
      grouping_key TEXT NOT NULL,
      title TEXT NOT NULL,
      subtitle TEXT NOT NULL,
      read_at INTEGER,
      snoozed_until_at INTEGER,
      unsnoozed_at INTEGER,
      archived_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      emailed_at INTEGER,
      reaction_emoji TEXT,
      UNIQUE(organization_id, id),
      CHECK(
        (kind = 'IssueNotification' AND issue_id IS NOT NULL AND team_id IS NOT NULL AND project_id IS NULL)
        OR (kind = 'ProjectNotification' AND project_id IS NOT NULL AND issue_id IS NULL)
      ),
      FOREIGN KEY(organization_id, user_id) REFERENCES users(organization_id, id),
      FOREIGN KEY(organization_id, actor_id) REFERENCES users(organization_id, id),
      FOREIGN KEY(organization_id, issue_id) REFERENCES issues(organization_id, id) ON DELETE CASCADE,
      FOREIGN KEY(organization_id, project_id) REFERENCES projects(organization_id, id) ON DELETE CASCADE,
      FOREIGN KEY(organization_id, comment_id) REFERENCES comments(organization_id, id) ON DELETE SET NULL,
      FOREIGN KEY(organization_id, parent_comment_id) REFERENCES comments(organization_id, id) ON DELETE SET NULL,
      FOREIGN KEY(organization_id, team_id) REFERENCES teams(organization_id, id)
    );
    CREATE INDEX notification_recipient ON notifications(organization_id, user_id, created_at, id);
    CREATE INDEX notification_group ON notifications(organization_id, user_id, grouping_key);
  `,
    },
  ],
};

export function createInboxResetOwner(seedFixture: boolean): ResetOwner {
  return {
    clear(tx) {
      tx.run("DELETE FROM notifications");
      tx.run("DELETE FROM issue_attachments");
    },
    seed(tx) {
      if (seedFixture) seedInbox(tx);
    },
  };
}
