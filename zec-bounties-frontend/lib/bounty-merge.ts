import type { Bounty, BountyAssignee, User } from "./types";

interface AddressableUser {
  id: string;
  UA_address?: string | null;
  z_address?: string | null;
}

const hasOwn = (obj: object, key: PropertyKey): boolean =>
  Object.prototype.hasOwnProperty.call(obj, key);

function parseTimestamp(value: Date | string | undefined | null): number | null {
  if (!value) return null;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

export const bountyUpdatedAt = (bounty: Bounty) =>
  parseTimestamp(bounty.updatedAt) ?? 0;

function stripPrivateFields(value: unknown, keepAddresses = false): unknown {
  const drop = keepAddresses
    ? ["email"]
    : ["email", "z_address", "UA_address"];
  if (Array.isArray(value)) {
    return value.map((item) => stripPrivateFields(item, keepAddresses));
  }
  if (value && typeof value === "object" && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => !drop.includes(key))
        .map(([key, child]) => [key, stripPrivateFields(child, keepAddresses)]),
    );
  }
  return value;
}

function collectKnownUsers(bounty: Bounty): Map<string, AddressableUser> {
  const users = new Map<string, AddressableUser>();
  const add = (user: AddressableUser | null | undefined) => {
    if (!user?.id) return;
    const prev = users.get(user.id);
    if (!prev) {
      users.set(user.id, {
        id: user.id,
        ...(user.UA_address !== undefined ? { UA_address: user.UA_address } : {}),
        ...(user.z_address !== undefined ? { z_address: user.z_address } : {}),
      });
      return;
    }
    users.set(user.id, {
      id: user.id,
      UA_address: user.UA_address != null ? user.UA_address : prev.UA_address,
      z_address: user.z_address != null ? user.z_address : prev.z_address,
    });
  };
  add(bounty.assigneeUser);
  add(bounty.createdByUser);
  if (Array.isArray(bounty.assignees)) {
    for (const entry of bounty.assignees) {
      add(entry?.user);
    }
  }
  return users;
}

function preserveSameUserAddresses<T extends AddressableUser>(
  user: T,
  known: AddressableUser | undefined,
  keepAddresses: boolean,
): T {
  if (!keepAddresses || !known || !user.id || known.id !== user.id) {
    return user;
  }
  const next = { ...user };
  if (next.UA_address === undefined && known.UA_address != null) {
    next.UA_address = known.UA_address;
  }
  if (next.z_address === undefined && known.z_address != null) {
    next.z_address = known.z_address;
  }
  return next;
}

function mergeSameUser(
  current: User | null | undefined,
  update: User,
  knownUsers: Map<string, AddressableUser>,
  keepAddresses: boolean,
): User {
  const next = stripPrivateFields(update, keepAddresses) as User;
  if (current && current.id && next.id && current.id === next.id) {
    const base = stripPrivateFields(current, keepAddresses) as User;
    const merged: User = { ...base, ...next };
    return preserveSameUserAddresses(
      merged,
      knownUsers.get(next.id) ?? base,
      keepAddresses,
    );
  }
  return preserveSameUserAddresses(
    next,
    next.id ? knownUsers.get(next.id) : undefined,
    keepAddresses,
  );
}

function resolveUserRelation(
  current: Bounty,
  update: Bounty,
  userField: "assigneeUser" | "createdByUser",
  idField: "assignee" | "createdBy",
  knownUsers: Map<string, AddressableUser>,
  keepAddresses: boolean,
): User | undefined {
  const currentUser = current[userField];
  const hasIncomingUser =
    hasOwn(update, userField) && update[userField] !== undefined;

  if (hasIncomingUser) {
    const incomingUser = update[userField] as User | null;
    if (incomingUser === null) {
      return undefined;
    }
    return mergeSameUser(currentUser, incomingUser, knownUsers, keepAddresses);
  }

  const hasIncomingId =
    hasOwn(update, idField) && update[idField] !== undefined;
  if (hasIncomingId) {
    const incomingId = update[idField] as string | null;
    if (incomingId === null || incomingId === "") {
      return undefined;
    }
    if (currentUser && currentUser.id !== incomingId) {
      return undefined;
    }
  }

  if (!currentUser) return undefined;
  return stripPrivateFields(currentUser, keepAddresses) as User;
}

function resolveAssignees(
  assignees: BountyAssignee[] | undefined,
  knownUsers: Map<string, AddressableUser>,
  keepAddresses: boolean,
): BountyAssignee[] | undefined {
  if (!keepAddresses || !Array.isArray(assignees)) {
    return assignees;
  }
  return assignees.map((entry) => {
    if (!entry?.user?.id) return entry;
    const known = knownUsers.get(entry.user.id);
    if (!known) return entry;
    return {
      ...entry,
      user: preserveSameUserAddresses(entry.user, known, keepAddresses),
    };
  });
}

export function mergeBounty(
  current: Bounty,
  update: Bounty,
  options?: { preservePayoutAddresses?: boolean },
): Bounty {
  const updateTime = parseTimestamp(update.updatedAt);
  if (updateTime === null || updateTime < bountyUpdatedAt(current)) {
    return current;
  }
  const keepAddresses = options?.preservePayoutAddresses === true;
  const knownUsers = collectKnownUsers(current);
  const merged = stripPrivateFields(
    { ...current, ...update },
    keepAddresses,
  ) as Bounty;

  const assigneeUser = resolveUserRelation(
    current,
    update,
    "assigneeUser",
    "assignee",
    knownUsers,
    keepAddresses,
  );
  const createdByUser = resolveUserRelation(
    current,
    update,
    "createdByUser",
    "createdBy",
    knownUsers,
    keepAddresses,
  );

  const result: Bounty = {
    ...merged,
    ...(merged.assignees !== undefined
      ? {
          assignees: resolveAssignees(
            merged.assignees,
            knownUsers,
            keepAddresses,
          ),
        }
      : {}),
  };

  if (assigneeUser !== undefined) {
    result.assigneeUser = assigneeUser;
  } else {
    delete result.assigneeUser;
  }

  if (createdByUser !== undefined) {
    result.createdByUser = createdByUser;
  } else {
    delete result.createdByUser;
  }

  return result;
}
