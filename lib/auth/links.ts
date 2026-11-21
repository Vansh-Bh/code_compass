export function accountHref(next: string, mode?: "register") {
  const params = new URLSearchParams({ next });
  if (mode) params.set("mode", mode);
  return `/account?${params}`;
}

export function accountDestination(value: unknown) {
  if (typeof value !== "string" || !/^\/(?!\/)/.test(value) || value.includes("\\")
    || [...value].some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) return "/profile";
  const url = new URL(value, "http://codecompass.local");
  if (url.origin !== "http://codecompass.local" || url.pathname.startsWith("//") || url.pathname === "/account") return "/profile";
  return url.pathname + url.search + url.hash;
}
