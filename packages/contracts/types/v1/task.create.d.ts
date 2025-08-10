export interface TaskCreateV1 {
  id: string;
  version: "v1";
  type: string;
  input: {
    [k: string]: unknown;
  };
  replyTo: string;
  priority?: "low" | "normal" | "high";
  namespace: string;
  correlationId?: string;
  timeoutMs?: number;
  createdAt: string;
  metadata?: {
    [k: string]: unknown;
  };
}
