import {
  getNamedType,
  isInterfaceType,
  isObjectType,
  isUnionType,
  Kind,
  TypeInfo,
  visit,
  visitWithTypeInfo,
  type DocumentNode,
  type FieldNode,
  type GraphQLSchema,
} from "graphql";
import type { Principal } from "../core/principal";
import { DomainError } from "../core/errors";

const hour = 3_600_000;
const maximumQueryComplexity = 10_000;
const apiKeyLimits = { requests: 2_500, complexity: 3_000_000 };
const oauthLimits = { requests: 5_000, complexity: 2_000_000 };

export interface RateClock {
  now(): number;
}

export interface RateLimitUpdate {
  requestLimit?: number;
  complexityLimit?: number;
  requestsRemaining?: number;
  complexityRemaining?: number;
}

export interface RateDecision {
  headers: Record<string, string>;
  status?: number;
  body?: { errors: { message: string; extensions: { code: string; type: string } }[] };
  retryAfter?: number;
}

interface Bucket {
  windowStart: number;
  requests: number;
  complexity: number;
}

function pageSize(field: FieldNode, variables: Record<string, unknown> | undefined): number {
  function read(name: string): number | undefined {
    const argument = field.arguments?.find((entry) => entry.name.value === name);
    if (!argument) return undefined;
    if (argument.value.kind === Kind.INT) return Number(argument.value.value);
    if (argument.value.kind === Kind.VARIABLE) {
      const value = variables?.[argument.value.name.value];
      return typeof value === "number" ? value : undefined;
    }
    return undefined;
  }
  const size = read("first") ?? read("last") ?? 50;
  if (!Number.isInteger(size) || size < 0) return 50;
  return size;
}

export function queryComplexity(
  schema: GraphQLSchema,
  document: DocumentNode,
  variables?: Record<string, unknown>,
): number {
  let total = 0;
  const stack = [1];
  const typeInfo = new TypeInfo(schema);
  visit(
    document,
    visitWithTypeInfo(typeInfo, {
      Field: {
        enter(node) {
          const parent = stack.at(-1) ?? 1;
          const named = getNamedType(typeInfo.getType());
          const fieldName = node.name.value;
          if (named?.name.endsWith("Connection")) {
            const page = pageSize(node, variables);
            total += page;
            stack.push(page);
            return;
          }
          if (fieldName === "pageInfo") {
            total += 1;
            stack.push(1);
            return;
          }
          if (fieldName === "nodes" || fieldName === "edges" || fieldName === "node") {
            stack.push(parent);
            return;
          }
          if (named && (isObjectType(named) || isInterfaceType(named) || isUnionType(named))) {
            total += parent;
            stack.push(parent);
            return;
          }
          total += 0.1 * parent;
          stack.push(parent);
        },
        leave() {
          stack.pop();
        },
      },
    }),
  );
  return Math.max(1, Math.ceil(total));
}

function finite(value: number, field: string): number {
  if (!Number.isSafeInteger(value) || value < 0)
    throw new DomainError("INVALID_INPUT", `${field} must be a nonnegative integer`);
  return value;
}

export interface RateLimiter {
  take(principal: Principal, cost: number): RateDecision;
  configure(update: RateLimitUpdate): void;
  reset(): void;
  description(): {
    requestLimit: number | null;
    complexityLimit: number | null;
    requestsUsed: number;
    complexityUsed: number;
  };
}

export function createRateLimiter(clock: RateClock, configured?: RateLimitUpdate): RateLimiter {
  const buckets = new Map<string, Bucket>();
  let requestLimit = configured?.requestLimit;
  let complexityLimit = configured?.complexityLimit;
  let injection: { until: number; requests: number; complexity: number } | null = null;

  function ceilings(principal: Principal) {
    const base = principal.actor === "apiKey" ? apiKeyLimits : oauthLimits;
    return {
      requests: requestLimit ?? base.requests,
      complexity: complexityLimit ?? base.complexity,
    };
  }

  function bucket(principal: Principal, now: number): Bucket {
    const key = `${principal.organizationId}:${principal.userId}`;
    const current = buckets.get(key);
    if (!current || now >= current.windowStart + hour) {
      const seeded = injection && now < injection.until ? injection : null;
      const created = {
        windowStart: now,
        requests: seeded?.requests ?? 0,
        complexity: seeded?.complexity ?? 0,
      };
      buckets.set(key, created);
      return created;
    }
    return current;
  }

  return {
    take(principal, cost) {
      const now = clock.now();
      const limits = ceilings(principal);
      const current = bucket(principal, now);
      const requestsRemaining = Math.max(0, limits.requests - current.requests);
      const complexityRemaining = Math.max(0, limits.complexity - current.complexity);
      const reset = current.windowStart + hour;
      const headers = {
        "X-Complexity": String(cost),
        "X-RateLimit-Requests-Limit": String(limits.requests),
        "X-RateLimit-Requests-Remaining": String(requestsRemaining),
        "X-RateLimit-Requests-Reset": String(reset),
        "X-RateLimit-Complexity-Limit": String(limits.complexity),
        "X-RateLimit-Complexity-Remaining": String(complexityRemaining),
        "X-RateLimit-Complexity-Reset": String(reset),
      };
      if (cost > maximumQueryComplexity) {
        return {
          headers,
          status: 400,
          body: {
            errors: [
              {
                message: "Query complexity exceeds 10000",
                extensions: { code: "COMPLEXITY_LIMIT", type: "ratelimited" },
              },
            ],
          },
        };
      }
      if (requestsRemaining < 1 || complexityRemaining < cost) {
        const retryAfter = Math.max(1, Math.ceil((reset - now) / 1000));
        return {
          headers: {
            ...headers,
            "X-RateLimit-Requests-Remaining":
              requestsRemaining < 1 ? "0" : headers["X-RateLimit-Requests-Remaining"],
            "X-RateLimit-Complexity-Remaining":
              complexityRemaining < cost
                ? String(complexityRemaining)
                : headers["X-RateLimit-Complexity-Remaining"],
            "Retry-After": String(retryAfter),
          },
          status: 429,
          retryAfter,
          body: {
            errors: [
              {
                message: "Rate limit exceeded",
                extensions: { code: "RATELIMITED", type: "ratelimited" },
              },
            ],
          },
        };
      }
      current.requests += 1;
      current.complexity += cost;
      headers["X-RateLimit-Requests-Remaining"] = String(limits.requests - current.requests);
      headers["X-RateLimit-Complexity-Remaining"] = String(limits.complexity - current.complexity);
      return { headers };
    },
    configure(update) {
      if (update.requestLimit !== undefined)
        requestLimit = finite(update.requestLimit, "requestLimit");
      if (update.complexityLimit !== undefined)
        complexityLimit = finite(update.complexityLimit, "complexityLimit");
      const requests = requestLimit ?? apiKeyLimits.requests;
      const complexity = complexityLimit ?? apiKeyLimits.complexity;
      if (update.requestsRemaining !== undefined) {
        const remaining = finite(update.requestsRemaining, "requestsRemaining");
        if (remaining > requests)
          throw new DomainError("INVALID_INPUT", "requestsRemaining exceeds requestLimit");
        requestLimit = requests;
      }
      if (update.complexityRemaining !== undefined) {
        const remaining = finite(update.complexityRemaining, "complexityRemaining");
        if (remaining > complexity)
          throw new DomainError("INVALID_INPUT", "complexityRemaining exceeds complexityLimit");
        complexityLimit = complexity;
      }
      const now = clock.now();
      const requestsUsed =
        update.requestsRemaining === undefined
          ? (injection?.requests ?? 0)
          : (requestLimit ?? requests) - update.requestsRemaining;
      const complexityUsed =
        update.complexityRemaining === undefined
          ? (injection?.complexity ?? 0)
          : (complexityLimit ?? complexity) - update.complexityRemaining;
      if (update.requestsRemaining !== undefined || update.complexityRemaining !== undefined)
        injection = { until: now + hour, requests: requestsUsed, complexity: complexityUsed };
      for (const key of buckets.keys()) {
        buckets.set(key, {
          windowStart: now,
          requests: requestsUsed,
          complexity: complexityUsed,
        });
      }
    },
    reset() {
      buckets.clear();
      injection = null;
      requestLimit = configured?.requestLimit;
      complexityLimit = configured?.complexityLimit;
    },
    description() {
      return {
        requestLimit: requestLimit ?? null,
        complexityLimit: complexityLimit ?? null,
        requestsUsed: injection?.requests ?? 0,
        complexityUsed: injection?.complexity ?? 0,
      };
    },
  };
}

export function configuredRateLimits(): RateLimitUpdate {
  function read(name: string): number | undefined {
    const value = process.env[name];
    if (value === undefined || value === "") return undefined;
    if (!/^\d+$/.test(value)) throw new Error(`${name} must be a nonnegative integer`);
    const parsed = Number(value);
    if (!Number.isSafeInteger(parsed)) throw new Error(`${name} must be a nonnegative integer`);
    return parsed;
  }
  return {
    requestLimit: read("FINEAR_RATE_LIMIT_REQUESTS"),
    complexityLimit: read("FINEAR_RATE_LIMIT_COMPLEXITY"),
  };
}
