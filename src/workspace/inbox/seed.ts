import type { Transaction } from "../../core/database";
import { userSettings } from "../../../fixtures/settings";
import { fixtureIds, fixtureTime } from "../fixtures";

const day = 86_400_000;
const ids = fixtureIds.primary;

export const inboxSnoozedUntil = fixtureTime + 400 * day;

export const inboxFixture = {
  teammate: "10000000-0000-4000-8000-000000000010",
  projects: {
    inbox: "10000000-0000-4000-8000-000000000101",
    mobile: "10000000-0000-4000-8000-000000000102",
    platform: "10000000-0000-4000-8000-000000000103",
  },
  label: "10000000-0000-4000-8000-000000000111",
  issues: {
    review: "10000000-0000-4000-8000-000000000121",
    unscoped: "10000000-0000-4000-8000-000000000122",
    mobile: "10000000-0000-4000-8000-000000000123",
    platform: "10000000-0000-4000-8000-000000000124",
  },
  comments: {
    reviewRoot: "10000000-0000-4000-8000-000000000131",
    reviewReply: "10000000-0000-4000-8000-000000000132",
    unscoped: "10000000-0000-4000-8000-000000000133",
  },
  relation: "10000000-0000-4000-8000-000000000161",
  attachment: "10000000-0000-4000-8000-000000000141",
  pullRequestUrl: "https://github.com/acme/linui/pull/128",
  notifications: {
    comment: "10000000-0000-4000-8000-000000000151",
    mention: "10000000-0000-4000-8000-000000000152",
    assignment: "10000000-0000-4000-8000-000000000153",
    project: "10000000-0000-4000-8000-000000000154",
    read: "10000000-0000-4000-8000-000000000155",
    snoozed: "10000000-0000-4000-8000-000000000156",
    archived: "10000000-0000-4000-8000-000000000157",
  },
} as const;

const pullRequestMetadata = {
  url: inboxFixture.pullRequestUrl,
  number: 128,
  title: "Fix session refresh",
  repo: "acme/linui",
  repoLogin: "acme",
  repoName: "linui",
  status: "open",
  draft: false,
  reviewDecision: "REVIEW_REQUIRED",
  userLogin: "teammate",
  branch: "fix-session-refresh",
  targetBranch: "main",
  reviews: [],
  reviewers: ["human1"],
};

function issueData(input: {
  description: string;
  priority: number;
  number: number;
  project: boolean;
  started: boolean;
}) {
  return {
    description: input.description,
    priority: input.priority,
    estimate: null,
    dueDate: null,
    boardOrder: input.number,
    sortOrder: input.number,
    prioritySortOrder: input.number,
    subIssueSortOrder: null,
    previousIdentifiers: [],
    trashed: false,
    startedAt: input.started ? fixtureTime : null,
    completedAt: null,
    canceledAt: null,
    startedTriageAt: null,
    triagedAt: null,
    addedToTeamAt: fixtureTime,
    addedToProjectAt: input.project ? fixtureTime : null,
    addedToCycleAt: null,
    autoArchivedAt: null,
    autoClosedAt: null,
    slaStartedAt: null,
    slaBreachesAt: null,
    slaHighRiskAt: null,
    slaMediumRiskAt: null,
    snoozedUntilAt: null,
    slaType: null,
  };
}

function projectData(input: {
  description: string;
  content: string | null;
  slugId: string;
  started: boolean;
}) {
  return {
    description: input.description,
    content: input.content,
    color: "#5E6AD2",
    icon: null,
    priority: 0,
    prioritySortOrder: fixtureTime,
    sortOrder: fixtureTime,
    startDate: null,
    targetDate: null,
    slugId: input.slugId,
    trashed: false,
    startedAt: input.started ? fixtureTime : null,
    completedAt: null,
    canceledAt: null,
  };
}

export function seedInbox(tx: Transaction): void {
  tx.run(
    "INSERT INTO users (id, organization_id, name, email, admin, created_at) VALUES (?, ?, ?, ?, 0, ?)",
    inboxFixture.teammate,
    ids.organization,
    "Teammate",
    "teammate@example.test",
    fixtureTime,
  );
  tx.run(
    "UPDATE users SET settings = ? WHERE id = ?",
    JSON.stringify(userSettings),
    inboxFixture.teammate,
  );
  tx.run(
    "INSERT INTO team_memberships (organization_id, team_id, user_id) VALUES (?, ?, ?)",
    ids.organization,
    ids.team,
    inboxFixture.teammate,
  );
  const projects = [
    {
      id: inboxFixture.projects.inbox,
      name: "Inbox",
      status: ids.projectStarted,
      description: "Triage and review",
      content: "Work that shows up in the inbox.",
      slugId: "000000000101",
      started: true,
    },
    {
      id: inboxFixture.projects.mobile,
      name: "Mobile",
      status: ids.projectPlanned,
      description: "Mobile client",
      content: null,
      slugId: "000000000102",
      started: false,
    },
    {
      id: inboxFixture.projects.platform,
      name: "Platform",
      status: ids.projectStarted,
      description: "Platform work",
      content: null,
      slugId: "000000000103",
      started: true,
    },
  ] as const;
  for (const project of projects) {
    tx.run(
      "INSERT INTO projects (id, organization_id, name, status_id, lead_id, creator_id, created_at, updated_at, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      project.id,
      ids.organization,
      project.name,
      project.status,
      ids.user,
      ids.user,
      fixtureTime,
      fixtureTime,
      JSON.stringify(
        projectData({
          description: project.description,
          content: project.content,
          slugId: project.slugId,
          started: project.started,
        }),
      ),
    );
    tx.run(
      "INSERT INTO project_teams (organization_id, project_id, team_id) VALUES (?, ?, ?)",
      ids.organization,
      project.id,
      ids.team,
    );
    tx.run(
      "INSERT INTO project_members (organization_id, project_id, user_id) VALUES (?, ?, ?)",
      ids.organization,
      project.id,
      ids.user,
    );
  }
  tx.run(
    "INSERT INTO issue_labels (id, organization_id, team_id, name, color, description, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    inboxFixture.label,
    ids.organization,
    ids.team,
    "Review",
    "#EB5757",
    "Needs a pull request review",
    fixtureTime,
  );
  const issues = [
    {
      id: inboxFixture.issues.review,
      number: 1,
      title: "Review the login pull request",
      state: ids.started,
      project: inboxFixture.projects.inbox,
      assignee: ids.user,
      description:
        "The login session dies after refresh.\n\n## Review\n- [GitHub pull request](https://github.com/acme/linui/pull/128)\n- Use the attachment metadata to find the pull request",
      priority: 2,
      started: true,
    },
    {
      id: inboxFixture.issues.unscoped,
      number: 2,
      title: "Pager alert with no project",
      state: ids.backlog,
      project: null,
      assignee: ids.user,
      description: "This alert is not attached to a project.",
      priority: 1,
      started: false,
    },
    {
      id: inboxFixture.issues.mobile,
      number: 3,
      title: "Ship the mobile release notes",
      state: ids.backlog,
      project: inboxFixture.projects.mobile,
      assignee: null,
      description: "Release notes for the mobile client.",
      priority: 3,
      started: false,
    },
    {
      id: inboxFixture.issues.platform,
      number: 4,
      title: "Migrate the session store",
      state: ids.started,
      project: inboxFixture.projects.platform,
      assignee: inboxFixture.teammate,
      description: "Move refresh tokens onto the new store.",
      priority: 0,
      started: true,
    },
  ] as const;
  for (const issue of issues) {
    tx.run(
      "INSERT INTO issues (id, organization_id, team_id, number, identifier, title, state_id, project_id, parent_id, assignee_id, delegate_id, creator_id, created_at, updated_at, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, NULL, ?, ?, ?, ?)",
      issue.id,
      ids.organization,
      ids.team,
      issue.number,
      `ENG-${issue.number}`,
      issue.title,
      issue.state,
      issue.project,
      issue.assignee,
      ids.user,
      fixtureTime,
      fixtureTime,
      JSON.stringify(
        issueData({
          description: issue.description,
          priority: issue.priority,
          number: issue.number,
          project: issue.project !== null,
          started: issue.started,
        }),
      ),
    );
  }
  tx.run(
    "INSERT INTO team_issue_numbers (organization_id, team_id, value) VALUES (?, ?, 4)",
    ids.organization,
    ids.team,
  );
  tx.run(
    "INSERT INTO issue_label_memberships (organization_id, issue_id, label_id) VALUES (?, ?, ?)",
    ids.organization,
    inboxFixture.issues.review,
    inboxFixture.label,
  );
  const comments = [
    {
      id: inboxFixture.comments.reviewRoot,
      issue: inboxFixture.issues.review,
      parent: null,
      user: inboxFixture.teammate,
      body: "Please review the GitHub pull request attached to this issue.",
    },
    {
      id: inboxFixture.comments.reviewReply,
      issue: inboxFixture.issues.review,
      parent: inboxFixture.comments.reviewRoot,
      user: ids.user,
      body: "I'll review https://github.com/acme/linui/pull/128 today.",
    },
    {
      id: inboxFixture.comments.unscoped,
      issue: inboxFixture.issues.unscoped,
      parent: null,
      user: inboxFixture.teammate,
      body: "This alert is not on a project.",
    },
  ] as const;
  for (const comment of comments) {
    tx.run(
      "INSERT INTO comments (id, organization_id, issue_id, parent_id, user_id, creator_id, body, created_at, updated_at, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '{}')",
      comment.id,
      ids.organization,
      comment.issue,
      comment.parent,
      comment.user,
      comment.user,
      comment.body,
      fixtureTime,
      fixtureTime,
    );
  }
  tx.run(
    "INSERT INTO issue_relations (id, organization_id, issue_id, related_issue_id, type, created_at, updated_at) VALUES (?, ?, ?, ?, 'related', ?, ?)",
    inboxFixture.relation,
    ids.organization,
    inboxFixture.issues.unscoped,
    inboxFixture.issues.review,
    fixtureTime,
    fixtureTime,
  );
  tx.run(
    "INSERT INTO issue_attachments (id, organization_id, issue_id, creator_id, title, subtitle, url, metadata, source, body_data, group_by_source, created_at, updated_at, archived_at, original_issue_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 1, ?, ?, NULL, NULL)",
    inboxFixture.attachment,
    ids.organization,
    inboxFixture.issues.review,
    inboxFixture.teammate,
    "Fix session refresh",
    "acme/linui#128",
    inboxFixture.pullRequestUrl,
    JSON.stringify(pullRequestMetadata),
    JSON.stringify({ type: "github", pullRequestId: "128" }),
    fixtureTime,
    fixtureTime,
  );
  const notifications = [
    {
      id: inboxFixture.notifications.comment,
      kind: "IssueNotification",
      type: "issueNewComment",
      category: "commentsAndReplies",
      issue: inboxFixture.issues.review,
      project: null,
      comment: inboxFixture.comments.reviewRoot,
      parent: null,
      team: ids.team,
      grouping: `issue:${inboxFixture.issues.review}`,
      title: "Review the login pull request",
      subtitle: "Teammate commented",
      read: null,
      snooze: null,
      archived: null,
      created: fixtureTime + 1_000,
    },
    {
      id: inboxFixture.notifications.mention,
      kind: "IssueNotification",
      type: "issueCommentMention",
      category: "mentions",
      issue: inboxFixture.issues.review,
      project: null,
      comment: inboxFixture.comments.reviewReply,
      parent: inboxFixture.comments.reviewRoot,
      team: ids.team,
      grouping: `issue:${inboxFixture.issues.review}`,
      title: "Review the login pull request",
      subtitle: "You were mentioned",
      read: null,
      snooze: null,
      archived: null,
      created: fixtureTime + 2_000,
    },
    {
      id: inboxFixture.notifications.assignment,
      kind: "IssueNotification",
      type: "issueAssignedToYou",
      category: "assignments",
      issue: inboxFixture.issues.unscoped,
      project: null,
      comment: null,
      parent: null,
      team: ids.team,
      grouping: `issue:${inboxFixture.issues.unscoped}`,
      title: "Pager alert with no project",
      subtitle: "Assigned to you",
      read: null,
      snooze: null,
      archived: null,
      created: fixtureTime + 3_000,
    },
    {
      id: inboxFixture.notifications.project,
      kind: "ProjectNotification",
      type: "projectAddedAsMember",
      category: "subscriptions",
      issue: null,
      project: inboxFixture.projects.mobile,
      comment: null,
      parent: null,
      team: null,
      grouping: `project:${inboxFixture.projects.mobile}`,
      title: "Mobile",
      subtitle: "Added as a member",
      read: null,
      snooze: null,
      archived: null,
      created: fixtureTime + 4_000,
    },
    {
      id: inboxFixture.notifications.read,
      kind: "IssueNotification",
      type: "issueStatusChanged",
      category: "statusChanges",
      issue: inboxFixture.issues.mobile,
      project: null,
      comment: null,
      parent: null,
      team: ids.team,
      grouping: `issue:${inboxFixture.issues.mobile}`,
      title: "Ship the mobile release notes",
      subtitle: "Status changed",
      read: fixtureTime + 5_000,
      snooze: null,
      archived: null,
      created: fixtureTime + 5_000,
    },
    {
      id: inboxFixture.notifications.snoozed,
      kind: "IssueNotification",
      type: "issueNewComment",
      category: "commentsAndReplies",
      issue: inboxFixture.issues.platform,
      project: null,
      comment: null,
      parent: null,
      team: ids.team,
      grouping: `issue:${inboxFixture.issues.platform}`,
      title: "Migrate the session store",
      subtitle: "Snoozed",
      read: null,
      snooze: inboxSnoozedUntil,
      archived: null,
      created: fixtureTime + 6_000,
    },
    {
      id: inboxFixture.notifications.archived,
      kind: "IssueNotification",
      type: "issueNewComment",
      category: "commentsAndReplies",
      issue: inboxFixture.issues.mobile,
      project: null,
      comment: null,
      parent: null,
      team: ids.team,
      grouping: `issue:${inboxFixture.issues.mobile}`,
      title: "Ship the mobile release notes",
      subtitle: "Archived",
      read: fixtureTime + 7_000,
      snooze: null,
      archived: fixtureTime + 7_000,
      created: fixtureTime + 7_000,
    },
  ] as const;
  for (const notification of notifications) {
    tx.run(
      "INSERT INTO notifications (id, organization_id, user_id, actor_id, kind, type, category, issue_id, project_id, comment_id, parent_comment_id, team_id, grouping_key, title, subtitle, read_at, snoozed_until_at, unsnoozed_at, archived_at, created_at, updated_at, emailed_at, reaction_emoji) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, NULL, NULL)",
      notification.id,
      ids.organization,
      ids.user,
      inboxFixture.teammate,
      notification.kind,
      notification.type,
      notification.category,
      notification.issue,
      notification.project,
      notification.comment,
      notification.parent,
      notification.team,
      notification.grouping,
      notification.title,
      notification.subtitle,
      notification.read,
      notification.snooze,
      notification.archived,
      notification.created,
      notification.created,
    );
  }
}
