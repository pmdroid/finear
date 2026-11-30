import type { Transaction } from "../../core/database";
import { DomainError } from "../../core/errors";
import { requireScope, type Principal } from "../../core/principal";
import type { Runtime } from "../../core/runtime";
import type { Workspace } from "../entities";
import { filterEntities } from "../filters";
import { paginate } from "../pagination";
import type { Entity, ListArgs } from "../types";

export { inboxMigrations, createInboxResetOwner } from "./schema";
export { inboxFixture, inboxSnoozedUntil, seedInbox } from "./seed";
export { inboxResolvers, inboxRoots, inboxOperations } from "./resolvers";

type NotificationRow = {
  id: string;
  organization_id: string;
  user_id: string;
  actor_id: string | null;
  kind: "IssueNotification" | "ProjectNotification";
  type: string;
  category: string;
  issue_id: string | null;
  project_id: string | null;
  comment_id: string | null;
  parent_comment_id: string | null;
  team_id: string | null;
  grouping_key: string;
  title: string;
  subtitle: string;
  read_at: number | null;
  snoozed_until_at: number | null;
  unsnoozed_at: number | null;
  archived_at: number | null;
  created_at: number;
  updated_at: number;
  emailed_at: number | null;
  reaction_emoji: string | null;
  issue_identifier: string | null;
  issue_state_type: string | null;
  project_slug: string | null;
};

type AttachmentRow = {
  id: string;
  organization_id: string;
  issue_id: string;
  creator_id: string | null;
  title: string;
  subtitle: string | null;
  url: string;
  metadata: string;
  source: string | null;
  body_data: string | null;
  group_by_source: number;
  created_at: number;
  updated_at: number;
  archived_at: number | null;
  original_issue_id: string | null;
};

export type AttachmentInput = {
  id?: string;
  issueId?: string;
  title?: string;
  subtitle?: string | null;
  url?: string;
  metadata?: Record<string, unknown> | null;
  groupBySource?: boolean | null;
  commentBody?: string | null;
  commentBodyData?: unknown;
  createAsUser?: string | null;
  displayIconUrl?: string | null;
  iconUrl?: string | null;
};

const attachmentKeys = [
  "id",
  "issueId",
  "title",
  "subtitle",
  "url",
  "metadata",
  "groupBySource",
  "commentBody",
  "commentBodyData",
  "createAsUser",
  "displayIconUrl",
  "iconUrl",
];
const updateKeys = ["readAt", "snoozedUntilAt", "initiativeUpdateId", "projectUpdateId"];
const batchKeys = [
  "id",
  "initiativeId",
  "initiativeUpdateId",
  "issueId",
  "oauthClientApprovalId",
  "projectId",
  "projectUpdateId",
];

function invalid(message: string): never {
  throw new DomainError("INVALID_INPUT", message);
}

function text(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) invalid(`${field} must be nonempty text`);
  return value;
}

function uuid(value: unknown): string {
  if (
    typeof value !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  )
    invalid("Expected UUID");
  return value;
}

function objectKeys(input: object, allowed: string[]) {
  if (!input || typeof input !== "object" || Array.isArray(input)) invalid("Expected input object");
  for (const key of Object.keys(input))
    if (!allowed.includes(key)) invalid(`Unsupported input ${key}`);
}

function epoch(value: unknown, field: string): number | null {
  if (value === null) return null;
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) invalid(`Invalid ${field}`);
  return Date.parse(value);
}

function initials(name: string): string {
  return name
    .split(" ")
    .map((part) => part[0] ?? "")
    .join("");
}

function sourceType(source: unknown): string {
  if (!source || typeof source !== "object" || Array.isArray(source)) return "unknown";
  const type = (source as Record<string, unknown>).type;
  return typeof type === "string" && type.trim() ? type : "unknown";
}

function ref(id: string | null): Entity | null {
  return id ? { id } : null;
}

export class Inbox {
  constructor(
    private readonly runtime: Runtime,
    private readonly workspace: Workspace,
  ) {}

  private access(tx: Transaction, principal: Principal) {
    this.workspace.options.requireAccess?.(tx, principal, {
      organizationId: principal.organizationId,
      scope: "write",
    });
  }

  private visible(principal: Principal, row: NotificationRow): boolean {
    try {
      if (row.issue_id) this.workspace.requireIssue(principal, row.issue_id);
      if (row.project_id) this.workspace.requireProject(principal, row.project_id);
      return true;
    } catch (error) {
      if (error instanceof DomainError && error.code === "NOT_FOUND") return false;
      throw error;
    }
  }

  private present(row: NotificationRow): Entity {
    const actor = row.actor_id
      ? this.runtime.database
          .query<{ name: string }>("SELECT name FROM users WHERE id = ?")
          .get(row.actor_id)
      : null;
    const issueUrl = row.issue_identifier
      ? `https://linear.app/issue/${row.issue_identifier}`
      : null;
    const projectUrl = row.project_slug ? `https://linear.app/project/${row.project_slug}` : null;
    const target = issueUrl ?? projectUrl ?? "https://linear.app/inbox";
    const base: Entity = {
      __typename: row.kind,
      id: row.id,
      type: row.type,
      category: row.category,
      title: row.title,
      subtitle: row.subtitle,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      archivedAt: row.archived_at,
      readAt: row.read_at,
      snoozedUntilAt: row.snoozed_until_at,
      unsnoozedAt: row.unsnoozed_at,
      emailedAt: row.emailed_at,
      reactionEmoji: row.reaction_emoji,
      groupingKey: row.grouping_key,
      groupingPriority: row.type === "issueCommentMention" ? 1 : 0,
      actorAvatarColor: "#808080",
      actorAvatarUrl: null,
      actorInactive: false,
      actorInitials: actor ? initials(actor.name) : null,
      isLinearActor: false,
      initiativeUpdateHealth: null,
      projectUpdateHealth: null,
      issueStatusType: row.issue_state_type,
      inboxUrl: `https://linear.app/inbox/${row.id}`,
      url: target,
      actor: ref(row.actor_id),
      user: { id: row.user_id },
      botActor: null,
      externalUserActor: null,
      comment: ref(row.comment_id),
      commentId: row.comment_id,
      parentComment: ref(row.parent_comment_id),
      parentCommentId: row.parent_comment_id,
    };
    if (row.kind === "IssueNotification") {
      return {
        ...base,
        issue: ref(row.issue_id),
        issueId: row.issue_id,
        team: ref(row.team_id),
        subscriptions: null,
      };
    }
    return {
      ...base,
      project: ref(row.project_id),
      projectId: row.project_id,
      projectMilestoneId: null,
      projectUpdate: null,
      projectUpdateId: null,
      document: null,
    };
  }

  private rows(principal: Principal): NotificationRow[] {
    return this.runtime.database
      .query<NotificationRow>(
        `SELECT notifications.*, issues.identifier AS issue_identifier, workflow_states.type AS issue_state_type,
          json_extract(projects.data, '$.slugId') AS project_slug
         FROM notifications
         LEFT JOIN issues ON issues.id = notifications.issue_id
         LEFT JOIN workflow_states ON workflow_states.id = issues.state_id
         LEFT JOIN projects ON projects.id = notifications.project_id
         WHERE notifications.organization_id = ? AND notifications.user_id = ?
         ORDER BY notifications.created_at, notifications.id`,
      )
      .all(principal.organizationId, principal.userId)
      .filter((row) => this.visible(principal, row));
  }

  private one(principal: Principal, id: string): NotificationRow {
    const row = this.rows(principal).find((notification) => notification.id === id);
    if (!row) throw new DomainError("NOT_FOUND", "Notification not found");
    return row;
  }

  private connection(entities: Entity[], args: ListArgs, namespace: string) {
    return paginate(
      filterEntities(
        entities.filter((entity) => args.includeArchived || entity.archivedAt === null),
        args.filter,
        this.runtime.clock.now(),
      ),
      args,
      namespace,
    );
  }

  listNotifications(principal: Principal, args: ListArgs = {}) {
    requireScope(principal, "read");
    return this.connection(
      this.rows(principal).map((row) => this.present(row)),
      args,
      `notifications:${principal.organizationId}:${principal.userId}`,
    );
  }

  listInbox(
    principal: Principal,
    args: { first?: number | null; after?: string | null; unreadOnly?: boolean | null },
  ) {
    requireScope(principal, "read");
    const now = this.runtime.clock.now();
    const visible = this.rows(principal)
      .map((row) => this.present(row))
      .filter(
        (entity) =>
          entity.archivedAt === null &&
          (typeof entity.snoozedUntilAt !== "number" || entity.snoozedUntilAt <= now),
      );
    const groups = new Map<string, Entity[]>();
    for (const entity of visible) {
      const key = String(entity.groupingKey);
      groups.set(key, [...(groups.get(key) ?? []), entity]);
    }
    const unreadOnly = args.unreadOnly === true;
    const stacks: Entity[] = [];
    for (const group of groups.values()) {
      const candidates = unreadOnly ? group.filter((entity) => entity.readAt === null) : group;
      if (!candidates.length) continue;
      stacks.push(
        candidates.reduce((newest, entity) =>
          Number(entity.createdAt) > Number(newest.createdAt) ||
          (entity.createdAt === newest.createdAt && entity.id > newest.id)
            ? entity
            : newest,
        ),
      );
    }
    return paginate(
      stacks,
      { first: args.first, after: args.after, sort: [{ createdAt: { order: "Descending" } }] },
      `inbox:${principal.organizationId}:${principal.userId}:${unreadOnly}`,
    );
  }

  unreadCount(principal: Principal): number {
    requireScope(principal, "read");
    const now = this.runtime.clock.now();
    return this.rows(principal).filter(
      (row) =>
        row.archived_at === null &&
        row.read_at === null &&
        (row.snoozed_until_at === null || row.snoozed_until_at <= now),
    ).length;
  }

  private result(tx: Transaction, entity: Entity) {
    return { success: true as const, lastSyncId: tx.syncId, entity };
  }

  updateNotification(principal: Principal, id: string, input: Record<string, unknown>) {
    requireScope(principal, "write");
    objectKeys(input, updateKeys);
    if (input.initiativeUpdateId) invalid("Unsupported notification update initiativeUpdateId");
    if (input.projectUpdateId) invalid("Unsupported notification update projectUpdateId");
    const readAt = input.readAt === undefined ? undefined : epoch(input.readAt, "readAt");
    const snoozedUntilAt =
      input.snoozedUntilAt === undefined
        ? undefined
        : epoch(input.snoozedUntilAt, "snoozedUntilAt");
    return this.runtime.database.transaction((tx) => {
      this.access(tx, principal);
      const row = this.one(principal, id);
      tx.run(
        "UPDATE notifications SET read_at = ?, snoozed_until_at = ?, updated_at = ? WHERE id = ?",
        readAt === undefined ? row.read_at : readAt,
        snoozedUntilAt === undefined ? row.snoozed_until_at : snoozedUntilAt,
        tx.now,
        row.id,
      );
      return this.result(tx, this.present(this.one(principal, row.id)));
    });
  }

  private selected(principal: Principal, input: Record<string, unknown>): NotificationRow[] {
    objectKeys(input, batchKeys);
    const present = batchKeys.filter((key) => input[key] !== undefined && input[key] !== null);
    if (present.length !== 1) invalid("Notification batch input requires exactly one identifier");
    const key = present[0]!;
    const value = text(input[key], key);
    const rows = this.rows(principal);
    if (key === "id") {
      const target = rows.find((row) => row.id === value);
      if (!target) throw new DomainError("NOT_FOUND", "Notification not found");
      return rows.filter((row) => row.grouping_key === target.grouping_key);
    }
    if (key === "issueId") {
      const issue = this.workspace.requireIssue(principal, value);
      return rows.filter((row) => row.issue_id === issue.id);
    }
    if (key === "projectId") {
      const project = this.workspace.requireProject(principal, value);
      return rows.filter((row) => {
        if (row.project_id === project.id) return true;
        if (!row.issue_id) return false;
        return this.workspace.requireIssue(principal, row.issue_id).projectId === project.id;
      });
    }
    return [];
  }

  private batch(
    principal: Principal,
    input: Record<string, unknown>,
    apply: (tx: Transaction, row: NotificationRow) => void,
  ) {
    requireScope(principal, "write");
    const targets = this.selected(principal, input).filter((row) => row.archived_at === null);
    return this.runtime.database.transaction((tx) => {
      this.access(tx, principal);
      for (const row of targets) apply(tx, row);
      const entities = targets.map((row) => this.present(this.one(principal, row.id)));
      return { success: true as const, lastSyncId: tx.syncId, notifications: entities };
    });
  }

  markReadAll(principal: Principal, input: Record<string, unknown>, readAt: unknown) {
    const time = epoch(readAt, "readAt");
    if (time === null) invalid("readAt is required");
    return this.batch(principal, input, (tx, row) => {
      tx.run(
        "UPDATE notifications SET read_at = ?, updated_at = ? WHERE id = ?",
        time,
        tx.now,
        row.id,
      );
    });
  }

  markUnreadAll(principal: Principal, input: Record<string, unknown>) {
    return this.batch(principal, input, (tx, row) => {
      tx.run(
        "UPDATE notifications SET read_at = NULL, updated_at = ? WHERE id = ?",
        tx.now,
        row.id,
      );
    });
  }

  snoozeAll(principal: Principal, input: Record<string, unknown>, snoozedUntilAt: unknown) {
    const time = epoch(snoozedUntilAt, "snoozedUntilAt");
    if (time === null) invalid("snoozedUntilAt is required");
    return this.batch(principal, input, (tx, row) => {
      tx.run(
        "UPDATE notifications SET snoozed_until_at = ?, updated_at = ? WHERE id = ?",
        time,
        tx.now,
        row.id,
      );
    });
  }

  unsnoozeAll(principal: Principal, input: Record<string, unknown>, unsnoozedAt: unknown) {
    const time = epoch(unsnoozedAt, "unsnoozedAt");
    if (time === null) invalid("unsnoozedAt is required");
    return this.batch(principal, input, (tx, row) => {
      tx.run(
        "UPDATE notifications SET snoozed_until_at = NULL, unsnoozed_at = ?, updated_at = ? WHERE id = ?",
        time,
        tx.now,
        row.id,
      );
    });
  }

  archive(principal: Principal, id: string, archived: boolean) {
    requireScope(principal, "write");
    return this.runtime.database.transaction((tx) => {
      this.access(tx, principal);
      const row = this.one(principal, id);
      tx.run(
        "UPDATE notifications SET archived_at = ?, updated_at = ? WHERE id = ?",
        archived ? (row.archived_at ?? tx.now) : null,
        tx.now,
        row.id,
      );
      return this.result(tx, this.present(this.one(principal, row.id)));
    });
  }

  private attachment(row: AttachmentRow): Entity {
    const source = row.source ? (JSON.parse(row.source) as unknown) : null;
    return {
      __typename: "Attachment",
      id: row.id,
      title: row.title,
      subtitle: row.subtitle,
      url: row.url,
      metadata: JSON.parse(row.metadata) as Record<string, unknown>,
      source,
      sourceType: sourceType(source),
      bodyData: row.body_data,
      groupBySource: Boolean(row.group_by_source),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      archivedAt: row.archived_at,
      creator: ref(row.creator_id),
      externalUserCreator: null,
      issue: { id: row.issue_id },
      originalIssue: ref(row.original_issue_id),
    };
  }

  private attachmentRows(principal: Principal, issueId: string): AttachmentRow[] {
    const issue = this.workspace.requireIssue(principal, issueId);
    return this.runtime.database
      .query<AttachmentRow>(
        "SELECT * FROM issue_attachments WHERE organization_id = ? AND issue_id = ? ORDER BY created_at, id",
      )
      .all(principal.organizationId, issue.id);
  }

  listAttachments(principal: Principal, issueId: string, args: ListArgs = {}) {
    requireScope(principal, "read");
    return this.connection(
      this.attachmentRows(principal, issueId).map((row) => this.attachment(row)),
      args,
      `attachments:${principal.organizationId}:${issueId}`,
    );
  }

  createAttachment(principal: Principal, input: AttachmentInput) {
    requireScope(principal, "write");
    objectKeys(input, attachmentKeys);
    for (const field of [
      "commentBody",
      "commentBodyData",
      "createAsUser",
      "displayIconUrl",
      "iconUrl",
    ] as const)
      if (input[field] !== undefined && input[field] !== null)
        invalid(`Unsupported attachment field ${field}`);
    const title = text(input.title, "title");
    const url = text(input.url, "url");
    const issueId = text(input.issueId, "issueId");
    if (
      input.subtitle !== undefined &&
      input.subtitle !== null &&
      typeof input.subtitle !== "string"
    )
      invalid("Invalid subtitle");
    if (input.metadata !== undefined && input.metadata !== null) {
      if (typeof input.metadata !== "object" || Array.isArray(input.metadata))
        invalid("metadata must be an object");
    }
    const metadata = input.metadata ?? {};
    const groupBySource = input.groupBySource === true;
    return this.runtime.database.transaction((tx) => {
      this.access(tx, principal);
      const issue = this.workspace.requireIssue(principal, issueId, tx);
      const existing = tx
        .query<AttachmentRow>(
          "SELECT * FROM issue_attachments WHERE organization_id = ? AND issue_id = ? AND url = ?",
        )
        .get(principal.organizationId, issue.id, url);
      if (existing) {
        tx.run(
          "UPDATE issue_attachments SET title = ?, subtitle = ?, metadata = ?, group_by_source = ?, updated_at = ? WHERE id = ?",
          title,
          input.subtitle === undefined ? existing.subtitle : input.subtitle,
          JSON.stringify(metadata),
          input.groupBySource === undefined ? existing.group_by_source : Number(groupBySource),
          tx.now,
          existing.id,
        );
        const row = tx
          .query<AttachmentRow>("SELECT * FROM issue_attachments WHERE id = ?")
          .get(existing.id)!;
        return this.result(tx, this.attachment(row));
      }
      const id = input.id === undefined ? crypto.randomUUID() : uuid(input.id);
      if (tx.query("SELECT 1 FROM issue_attachments WHERE id = ?").get(id))
        throw new DomainError("CONFLICT", "Attachment ID already exists");
      tx.run(
        "INSERT INTO issue_attachments (id, organization_id, issue_id, creator_id, title, subtitle, url, metadata, source, body_data, group_by_source, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?)",
        id,
        principal.organizationId,
        issue.id,
        principal.userId,
        title,
        input.subtitle ?? null,
        url,
        JSON.stringify(metadata),
        Number(groupBySource),
        tx.now,
        tx.now,
      );
      const row = tx.query<AttachmentRow>("SELECT * FROM issue_attachments WHERE id = ?").get(id)!;
      return this.result(tx, this.attachment(row));
    });
  }
}
