import { afterEach, expect, test } from "bun:test";
import { LinearClient } from "@linear/sdk";
import { createApplication, type Application } from "../../src/application";
import { fixtureApiKeys } from "../../src/identity/fixture";
import { fixtureIds, fixtureTime } from "../../src/workspace/fixtures";
import { inboxFixture, inboxSnoozedUntil } from "../../src/workspace/inbox";

const applications: Application[] = [];
afterEach(async () => {
  for (const application of applications.splice(0)) await application.close();
});

async function application() {
  const app = await createApplication({
    databasePath: ":memory:",
    port: 0,
    controlToken: "inbox-control",
    clockSource: () => fixtureTime,
    inbox: true,
  });
  applications.push(app);
  return app;
}

async function graphql(
  app: Application,
  query: string,
  variables?: Record<string, unknown>,
  authorization: string = fixtureApiKeys.primary,
) {
  const response = await fetch(new URL("/graphql", app.url), {
    method: "POST",
    headers: { authorization, "content-type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  return {
    response,
    body: (await response.json()) as {
      data?: Record<string, unknown>;
      errors?: { message: string; extensions?: { code?: string } }[];
    },
  };
}

test("seeded inbox covers projects, replies, a project-less notification, and a GitHub pull request", async () => {
  const app = await application();
  const issue = await graphql(
    app,
    `
      query {
        issue(id: "ENG-1") {
          identifier
          title
          description
          priority
          state {
            name
            type
          }
          assignee {
            name
          }
          project {
            name
          }
          team {
            key
          }
          labels {
            nodes {
              name
            }
          }
          comments {
            nodes {
              id
              body
              parent {
                id
              }
              user {
                name
              }
            }
          }
          attachments {
            nodes {
              title
              url
              sourceType
              metadata
            }
          }
        }
        unscoped: issue(id: "ENG-2") {
          identifier
          project {
            id
          }
          relations {
            nodes {
              type
              relatedIssue {
                identifier
              }
            }
          }
        }
        projects {
          nodes {
            name
          }
        }
      }
    `,
  );
  expect(issue.response.status).toBe(200);
  expect(issue.body.errors).toBeUndefined();
  const review = issue.body.data!.issue as {
    identifier: string;
    title: string;
    description: string;
    priority: number;
    state: { name: string; type: string };
    assignee: { name: string };
    project: { name: string };
    team: { key: string };
    labels: { nodes: { name: string }[] };
    comments: {
      nodes: { id: string; body: string; parent: { id: string } | null; user: { name: string } }[];
    };
    attachments: {
      nodes: {
        title: string;
        url: string;
        sourceType: string;
        metadata: { number: number; repo: string; reviewDecision: string };
      }[];
    };
  };
  expect(review.identifier).toBe("ENG-1");
  expect(review.title).toBe("Review the login pull request");
  expect(review.description).toContain("https://github.com/acme/linui/pull/128");
  expect(review.priority).toBe(2);
  expect(review.state).toEqual({ name: "In Progress", type: "started" });
  expect(review.assignee.name).toBe("Human 1");
  expect(review.project.name).toBe("Inbox");
  expect(review.team.key).toBe("ENG");
  expect(review.labels.nodes.map((label) => label.name)).toEqual(["Review"]);
  const root = review.comments.nodes.find((comment) => comment.parent === null)!;
  const reply = review.comments.nodes.find((comment) => comment.parent?.id === root.id)!;
  expect(root.user.name).toBe("Teammate");
  expect(reply.body).toContain("pull/128");
  expect(review.attachments.nodes).toEqual([
    {
      title: "Fix session refresh",
      url: inboxFixture.pullRequestUrl,
      sourceType: "github",
      metadata: expect.objectContaining({
        number: 128,
        repo: "acme/linui",
        reviewDecision: "REVIEW_REQUIRED",
        url: inboxFixture.pullRequestUrl,
      }),
    },
  ]);
  const unscoped = issue.body.data!.unscoped as {
    project: null;
    relations: { nodes: { type: string; relatedIssue: { identifier: string } }[] };
  };
  expect(unscoped.project).toBeNull();
  expect(unscoped.relations.nodes).toEqual([
    { type: "related", relatedIssue: { identifier: "ENG-1" } },
  ]);
  expect(
    (issue.body.data!.projects as { nodes: { name: string }[] }).nodes
      .map((project) => project.name)
      .sort(),
  ).toEqual(["Inbox", "Mobile", "Platform"]);

  const children = await graphql(
    app,
    `
      query ($id: String!) {
        comment(id: $id) {
          children {
            nodes {
              body
              user {
                name
              }
            }
          }
        }
      }
    `,
    { id: root.id },
  );
  expect(children.body.data!.comment).toEqual({
    children: { nodes: [{ body: reply.body, user: { name: "Human 1" } }] },
  });

  const created = await graphql(
    app,
    `
      mutation ($id: String!, $parent: String!) {
        commentCreate(input: { issueId: $id, parentId: $parent, body: "Replying from LinUI" }) {
          success
          comment {
            body
            parent {
              id
            }
          }
        }
      }
    `,
    { id: "ENG-1", parent: root.id },
  );
  expect(created.body.data!.commentCreate).toEqual({
    success: true,
    comment: { body: "Replying from LinUI", parent: { id: root.id } },
  });

  const page = await graphql(
    app,
    `
      query {
        notifications(first: 2) {
          nodes {
            id
            type
          }
          pageInfo {
            hasNextPage
            endCursor
          }
        }
      }
    `,
  );
  const connection = page.body.data!.notifications as {
    nodes: { id: string }[];
    pageInfo: { hasNextPage: boolean; endCursor: string };
  };
  expect(connection.nodes).toHaveLength(2);
  expect(connection.pageInfo.hasNextPage).toBe(true);
  const next = await graphql(
    app,
    `
      query ($after: String) {
        notifications(first: 10, after: $after) {
          nodes {
            id
          }
          pageInfo {
            hasNextPage
          }
        }
      }
    `,
    { after: connection.pageInfo.endCursor },
  );
  const rest = next.body.data!.notifications as {
    nodes: { id: string }[];
    pageInfo: { hasNextPage: boolean };
  };
  expect(rest.pageInfo.hasNextPage).toBe(false);
  expect(connection.nodes.length + rest.nodes.length).toBe(6);

  const archived = await graphql(
    app,
    `
      query {
        notifications(includeArchived: true) {
          nodes {
            id
          }
        }
      }
    `,
  );
  expect((archived.body.data!.notifications as { nodes: unknown[] }).nodes).toHaveLength(7);

  const inbox = await graphql(
    app,
    `
      query {
        inboxNotifications(first: 10) {
          nodes {
            __typename
            id
            type
            readAt
            ... on IssueNotification {
              issue {
                identifier
                project {
                  name
                }
              }
              comment {
                body
              }
            }
            ... on ProjectNotification {
              project {
                name
              }
            }
          }
        }
        unread: inboxNotifications(unreadOnly: true) {
          nodes {
            id
          }
        }
        notificationsUnreadCount
      }
    `,
  );
  const stacks = (
    inbox.body.data!.inboxNotifications as {
      nodes: {
        __typename: string;
        id: string;
        type: string;
        readAt: string | null;
        issue: { identifier: string; project: { name: string } | null } | null;
        project: { name: string } | null;
        comment: { body: string } | null;
      }[];
    }
  ).nodes;
  expect(stacks.map((node) => node.id)).toEqual([
    inboxFixture.notifications.read,
    inboxFixture.notifications.project,
    inboxFixture.notifications.assignment,
    inboxFixture.notifications.mention,
  ]);
  const assignment = stacks.find((node) => node.id === inboxFixture.notifications.assignment)!;
  expect(assignment.issue).toEqual({ identifier: "ENG-2", project: null });
  expect(assignment.__typename).toBe("IssueNotification");
  const projectNote = stacks.find((node) => node.id === inboxFixture.notifications.project)!;
  expect(projectNote.__typename).toBe("ProjectNotification");
  expect(projectNote.project).toEqual({ name: "Mobile" });
  expect(
    stacks.find((node) => node.id === inboxFixture.notifications.mention)!.comment?.body,
  ).toContain("pull/128");
  expect((inbox.body.data!.unread as { nodes: unknown[] }).nodes).toHaveLength(3);
  expect(inbox.body.data!.notificationsUnreadCount).toBe(4);
  expect(stacks.some((node) => node.id === inboxFixture.notifications.snoozed)).toBe(false);

  const read = await graphql(
    app,
    `
      mutation ($id: String!, $readAt: DateTime) {
        notificationUpdate(id: $id, input: { readAt: $readAt }) {
          success
          notification {
            readAt
          }
        }
      }
    `,
    { id: inboxFixture.notifications.assignment, readAt: "2026-10-12T01:00:00.000Z" },
  );
  expect(read.body.data!.notificationUpdate).toEqual({
    success: true,
    notification: { readAt: "2026-10-12T01:00:00.000Z" },
  });

  const marked = await graphql(
    app,
    `
      mutation ($id: String!, $readAt: DateTime!) {
        notificationMarkReadAll(input: { issueId: $id }, readAt: $readAt) {
          success
          notifications {
            id
            readAt
          }
        }
      }
    `,
    { id: "ENG-1", readAt: "2026-10-12T02:00:00.000Z" },
  );
  const markedIds = (
    marked.body.data!.notificationMarkReadAll as { notifications: { id: string; readAt: string }[] }
  ).notifications.map((node) => node.id);
  expect(markedIds.sort()).toEqual(
    [inboxFixture.notifications.comment, inboxFixture.notifications.mention].sort(),
  );

  const snoozed = await graphql(
    app,
    `
      mutation ($id: String!, $until: DateTime!) {
        notificationSnoozeAll(input: { id: $id }, snoozedUntilAt: $until) {
          success
          notifications {
            id
            snoozedUntilAt
          }
        }
      }
    `,
    { id: inboxFixture.notifications.project, until: "2027-11-16T00:00:00.000Z" },
  );
  expect(
    (snoozed.body.data!.notificationSnoozeAll as { notifications: { snoozedUntilAt: string }[] })
      .notifications[0]!.snoozedUntilAt,
  ).toBe("2027-11-16T00:00:00.000Z");
  const hidden = await graphql(
    app,
    `
      query {
        inboxNotifications {
          nodes {
            id
          }
        }
      }
    `,
  );
  expect(
    (hidden.body.data!.inboxNotifications as { nodes: { id: string }[] }).nodes.some(
      (node) => node.id === inboxFixture.notifications.project,
    ),
  ).toBe(false);
  await graphql(
    app,
    `
      mutation ($id: String!, $at: DateTime!) {
        notificationUnsnoozeAll(input: { id: $id }, unsnoozedAt: $at) {
          success
        }
      }
    `,
    { id: inboxFixture.notifications.project, at: "2026-10-12T03:00:00.000Z" },
  );
  const restored = await graphql(
    app,
    `
      query {
        inboxNotifications {
          nodes {
            id
            snoozedUntilAt
          }
        }
      }
    `,
  );
  expect(
    (
      restored.body.data!.inboxNotifications as {
        nodes: { id: string; snoozedUntilAt: string | null }[];
      }
    ).nodes.find((node) => node.id === inboxFixture.notifications.project)!.snoozedUntilAt,
  ).toBeNull();

  const archivedOne = await graphql(
    app,
    `
      mutation ($id: String!) {
        notificationArchive(id: $id) {
          success
          entity {
            id
            archivedAt
          }
        }
      }
    `,
    { id: inboxFixture.notifications.assignment },
  );
  expect(
    (
      archivedOne.body.data!.notificationArchive as {
        success: boolean;
        entity: { archivedAt: string };
      }
    ).entity.archivedAt,
  ).toBe(new Date(fixtureTime).toISOString());
  await graphql(
    app,
    `
      mutation ($id: String!) {
        notificationUnarchive(id: $id) {
          success
          entity {
            archivedAt
          }
        }
      }
    `,
    { id: inboxFixture.notifications.assignment },
  );

  await app.advance(inboxSnoozedUntil - fixtureTime + 1);
  const returned = await graphql(
    app,
    `
      query {
        inboxNotifications {
          nodes {
            id
          }
        }
      }
    `,
  );
  expect(
    (returned.body.data!.inboxNotifications as { nodes: { id: string }[] }).nodes.some(
      (node) => node.id === inboxFixture.notifications.snoozed,
    ),
  ).toBe(true);

  const client = new LinearClient({
    apiUrl: new URL("/graphql", app.url).href,
    apiKey: fixtureApiKeys.primary,
  });
  const sdkInbox = await client.inboxNotifications({ first: 10 });
  expect(sdkInbox.nodes.length).toBeGreaterThan(0);
  const createdIssue = await client.createIssue({
    teamId: fixtureIds.primary.team,
    title: "After the fixture",
  });
  const extra = (await createdIssue.issue)!;
  expect(extra.identifier).toBe("ENG-5");
  const createdId = extra.id;
  await app.reset();
  expect((await client.issue("ENG-1")).title).toBe("Review the login pull request");
  await expect(client.issue(createdId)).rejects.toThrow("Issue not found");
  const repeated = await client.createIssue({
    teamId: fixtureIds.primary.team,
    title: "After reset",
  });
  expect((await repeated.issue)!.identifier).toBe("ENG-5");

  const secondary = await graphql(
    app,
    `
      query {
        notifications {
          nodes {
            id
          }
        }
      }
    `,
    undefined,
    fixtureApiKeys.secondary,
  );
  expect(secondary.body.data!.notifications).toEqual({ nodes: [] });

  expect(issue.response.headers.get("X-RateLimit-Requests-Limit")).toBe("2500");
  expect(issue.response.headers.get("X-RateLimit-Complexity-Limit")).toBe("3000000");
  expect(issue.response.headers.get("X-Complexity")).not.toBeNull();
  const limited = await fetch(new URL("/__test/rate-limit", app.url), {
    method: "POST",
    headers: { authorization: "Bearer inbox-control", "content-type": "application/json" },
    body: JSON.stringify({ requestsRemaining: 0 }),
  });
  expect(limited.status).toBe(200);
  const blocked = await graphql(
    app,
    `
      query {
        viewer {
          id
        }
      }
    `,
  );
  expect(blocked.response.status).toBe(429);
  expect(blocked.response.headers.get("Retry-After")).not.toBeNull();
  expect(blocked.body.errors?.[0]?.extensions?.code).toBe("RATELIMITED");
  await app.advance(3_600_000);
  const open = await graphql(
    app,
    `
      query {
        viewer {
          id
        }
      }
    `,
  );
  expect(open.response.status).toBe(200);
});
