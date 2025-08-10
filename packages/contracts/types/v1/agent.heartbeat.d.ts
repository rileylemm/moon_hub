export interface AgentHeartbeat {
  id: string;
  last_seen?: string;
  health: "ok" | "degraded" | "error";
  stats?: {
    [k: string]: unknown;
  };
  namespace?: string;
}
