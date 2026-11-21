export function ollamaOrigin(value: string, variable: string) {
  const base = new URL(value);
  if (base.username || base.password || base.search || base.hash || !["https:", "http:"].includes(base.protocol)
    || !["localhost", "127.0.0.1", "[::1]"].includes(base.hostname) || base.pathname !== "/") {
    throw new Error(`${variable} must be a local Ollama origin (localhost/127.0.0.1), with no credentials or path`);
  }
  return base.origin;
}
