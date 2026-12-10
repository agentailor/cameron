/** Which main destination a pathname belongs to. Pure: the sidebar and its tests read it. */

export const isHomePath = (pathname: string) => pathname === "/" || pathname.startsWith("/thread/");
export const isActivityPath = (pathname: string) =>
  pathname === "/activity" || pathname.startsWith("/activity/");
export const isTasksPath = (pathname: string) =>
  pathname === "/tasks" || pathname.startsWith("/tasks/");
export const isConnectionsPath = (pathname: string) =>
  pathname === "/settings/connections" || pathname.startsWith("/settings/connections/");
export const isEmailPath = (pathname: string) =>
  pathname === "/settings/email" || pathname.startsWith("/settings/email/");
