export interface TaskResultV1 {
  id: string;
  version: "v1";
  taskType: string;
  ok: boolean;
  output?: {
    [k: string]: unknown;
  } | null;
  error?: {
    code?: string;
    message?: string;
    details?: {
      [k: string]: unknown;
    };
  } | null;
  agentId?: string;
  namespace: string;
  correlationId?: string;
  elapsedMs?: number;
  respondedAt: string;
  logs?: {
    level: "debug" | "info" | "warn" | "error";
    message: string;
    ts: string;
  }[];
}
