export class ApiError extends Error {
  constructor(message: string, public status: number) { super(message); }
}
export class ApiClient {
  constructor(public baseUrl: string, private token?: string) {}
  setToken(token?: string) { this.token = token; }
  async listGroups(): Promise<Group[]> {
    const groups: Group[] = [];
    let offset: number | null = 0;
    do {
      const result: { groups: Group[]; nextOffset: number | null } = await this.request(`/groups?offset=${offset}`);
      groups.push(...result.groups);
      if (result.nextOffset !== null && (!Number.isSafeInteger(result.nextOffset) || result.nextOffset <= offset)) {
        throw new ApiError("The server returned invalid pagination data. Refresh after updating both services.", 502);
      }
      offset = result.nextOffset;
    } while (offset !== null);
    return groups;
  }
  async request<T>(path: string, method = "GET", body?: unknown): Promise<T> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30000);
    try {
      const response = await fetch(`${this.baseUrl}${path}`, {
        method, credentials: this.token ? "omit" : "include",
      headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal
      });
      const data: unknown = response.headers.get("content-type")?.includes("application/json") ? await response.json() : null;
      if (!response.ok) {
        const message = typeof data === "object" && data !== null && "message" in data && typeof data.message === "string" ? data.message : "The request failed.";
        throw new ApiError(message, response.status);
      }
      return data as T;
    } finally { clearTimeout(timeout); }
  }
}
import type { Group } from "./index.js";
