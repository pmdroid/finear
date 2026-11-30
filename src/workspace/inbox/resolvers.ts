import type { OperationRoots } from "../../graphql/contract";
import type { FieldResolver, ResolverMap } from "../../graphql/composition";
import { supportingResolvers } from "../supporting";
import type { Workspace } from "../entities";
import type { Entity, ListArgs } from "../types";
import type { AttachmentInput, Inbox } from "./index";

export const inboxRoots = {
  query: ["notifications", "inboxNotifications", "notificationsUnreadCount"],
  mutation: [
    "notificationUpdate",
    "notificationArchive",
    "notificationUnarchive",
    "notificationMarkReadAll",
    "notificationMarkUnreadAll",
    "notificationSnoozeAll",
    "notificationUnsnoozeAll",
    "attachmentCreate",
  ],
} as const satisfies OperationRoots;

export const inboxOperations = [
  "notifications",
  "inboxNotifications",
  "updateNotification",
  "archiveNotification",
  "unarchiveNotification",
  "notificationMarkReadAll",
  "notificationMarkUnreadAll",
  "notificationSnoozeAll",
  "notificationUnsnoozeAll",
  "createAttachment",
  "issue_attachments",
] as const;

export function inboxResolvers(inbox: Inbox, workspace: Workspace): ResolverMap {
  const supporting = supportingResolvers();
  const relation =
    (
      field: string,
      load: (context: Parameters<FieldResolver>[2], id: string) => unknown,
    ): FieldResolver =>
    (source, _args, context) => {
      const value = (source as Entity)[field] as Entity | null;
      return value ? load(context, value.id) : null;
    };
  const directory = (root: "user" | "team"): FieldResolver =>
    relation(root === "user" ? "user" : "team", (context, id) =>
      supporting.Query![root]!(null, { id }, context, {} as never),
    );
  const user = (field: string): FieldResolver =>
    relation(field, (context, id) => supporting.Query!.user!(null, { id }, context, {} as never));
  const payload = (
    result: { entity: Entity; success: boolean; lastSyncId: number },
    field: string,
  ) => ({
    ...result,
    [field]: result.entity,
  });
  return {
    Query: {
      notifications: (_source, args, { principal }) =>
        inbox.listNotifications(principal, args as ListArgs),
      inboxNotifications: (_source, args, { principal }) =>
        inbox.listInbox(principal, {
          first: args.first as number | null | undefined,
          after: args.after as string | null | undefined,
          unreadOnly: args.unreadOnly as boolean | null | undefined,
        }),
      notificationsUnreadCount: (_source, _args, { principal }) => inbox.unreadCount(principal),
    },
    Mutation: {
      notificationUpdate: (_source, args, { principal }) =>
        payload(
          inbox.updateNotification(
            principal,
            String(args.id),
            args.input as Record<string, unknown>,
          ),
          "notification",
        ),
      notificationArchive: (_source, args, { principal }) =>
        payload(inbox.archive(principal, String(args.id), true), "entity"),
      notificationUnarchive: (_source, args, { principal }) =>
        payload(inbox.archive(principal, String(args.id), false), "entity"),
      notificationMarkReadAll: (_source, args, { principal }) =>
        inbox.markReadAll(principal, args.input as Record<string, unknown>, args.readAt),
      notificationMarkUnreadAll: (_source, args, { principal }) =>
        inbox.markUnreadAll(principal, args.input as Record<string, unknown>),
      notificationSnoozeAll: (_source, args, { principal }) =>
        inbox.snoozeAll(principal, args.input as Record<string, unknown>, args.snoozedUntilAt),
      notificationUnsnoozeAll: (_source, args, { principal }) =>
        inbox.unsnoozeAll(principal, args.input as Record<string, unknown>, args.unsnoozedAt),
      attachmentCreate: (_source, args, { principal }) =>
        payload(inbox.createAttachment(principal, args.input as AttachmentInput), "attachment"),
    },
    Issue: {
      attachments: (source, args, { principal }) =>
        inbox.listAttachments(principal, String((source as Entity).id), args as ListArgs),
    },
    IssueNotification: {
      actor: user("actor"),
      user: directory("user"),
      team: directory("team"),
      comment: relation("comment", (context, id) =>
        workspace.requireComment(context.principal, id),
      ),
      parentComment: relation("parentComment", (context, id) =>
        workspace.requireComment(context.principal, id),
      ),
      issue: relation("issue", (context, id) => workspace.requireIssue(context.principal, id)),
    },
    ProjectNotification: {
      actor: user("actor"),
      user: directory("user"),
      comment: relation("comment", (context, id) =>
        workspace.requireComment(context.principal, id),
      ),
      parentComment: relation("parentComment", (context, id) =>
        workspace.requireComment(context.principal, id),
      ),
      project: relation("project", (context, id) =>
        workspace.requireProject(context.principal, id),
      ),
    },
    Attachment: {
      creator: user("creator"),
      issue: relation("issue", (context, id) => workspace.requireIssue(context.principal, id)),
      originalIssue: relation("originalIssue", (context, id) =>
        workspace.requireIssue(context.principal, id),
      ),
    },
  };
}
