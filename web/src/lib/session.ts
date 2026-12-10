import { loadClasses, whoami } from "./api.ts";

export interface Session {
  /** Class id if the login is a class account. */
  fixedClass: string | null;
}

let pending: Promise<Session> | null = null;

/** Resolves once per page load: a login name equal to a class id means a class account. */
export function getSession(): Promise<Session> {
  pending ??= (async () => {
    const [who, classes] = await Promise.all([whoami(), loadClasses().catch(() => [])]);
    return { fixedClass: who && classes.some((c) => c.id === who) ? who : null };
  })();
  return pending;
}
