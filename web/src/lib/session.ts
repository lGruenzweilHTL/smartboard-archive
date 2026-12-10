import { HttpError, loadClasses, whoami } from "./api.ts";
import type { ClassEntry } from "$model/data.ts";

export interface Session {
  /** Class id if the login is a class account. */
  fixedClass: string | null;
}

let pending: Promise<Session> | null = null;

/**
 * Resolves once per page load. The container Caddy refuses the class list (403) to class accounts,
 * so a refused list plus a login name means a class account whose class is that name.
 * The teacher account reads the list; a login name equal to a class id also counts as that class.
 */
export function getSession(): Promise<Session> {
  pending ??= (async () => {
    const [who, classes] = await Promise.all([whoami(), loadClasses().catch((e: unknown): ClassEntry[] | "refused" =>
      e instanceof HttpError && e.status === 403 ? "refused" : [],
    )]);
    if (!who) return { fixedClass: null };
    if (classes === "refused") return { fixedClass: who };
    return { fixedClass: classes.some((c) => c.id === who) ? who : null };
  })();
  return pending;
}
