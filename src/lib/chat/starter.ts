/**
 * A link can open the new-chat screen with the message box already filled in (never sent): the
 * param names a starter from this closed list, so a link can't put arbitrary text in the box.
 */
export const STARTER_PARAM = "starter";

export const STARTERS: Record<string, string> = {
  "new-task": "I'd like a new task: ",
};

export const NEW_TASK_HREF = `/?${STARTER_PARAM}=new-task`;

/** The starter a query string names, or null. */
export function starterFromSearch(search: string): string | null {
  const name = new URLSearchParams(search).get(STARTER_PARAM);
  return name !== null && Object.hasOwn(STARTERS, name) ? STARTERS[name] : null;
}

/** The same address without the param, other params and the hash kept. */
export function withoutStarter(pathname: string, search: string, hash = ""): string {
  const params = new URLSearchParams(search);
  params.delete(STARTER_PARAM);
  const rest = params.toString();
  return `${pathname}${rest ? `?${rest}` : ""}${hash}`;
}

/**
 * The first message of "Get started with Cameron" on an empty Home. Unlike a starter above it is
 * sent, not filled in. The `cameron-onboarding` skill's description must match it.
 */
export const GET_STARTED_MESSAGE = "Help me get started with Cameron.";
