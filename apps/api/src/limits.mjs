// A single documented limit shared by the Node API bridge and web proxy.
// Full editorial snapshot updates and import confirmations are larger than
// ordinary authentication/profile requests, and still bounded to 1 MiB.
export function apiBodyLimit(rawPath, method) {
  let path;
  try {
    path = new URL(rawPath || "/", "http://localhost").pathname;
  } catch {
    return 65536;
  }
  return (method === "PUT" && path === "/api/admin/content") ||
    (method === "POST" &&
      (path.startsWith("/api/admin/import/") ||
        path.startsWith("/api/admin/content/import/")))
    ? 1024 * 1024
    : 65536;
}
