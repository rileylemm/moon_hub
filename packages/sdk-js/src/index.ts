import { connect, NatsConnection, Subscription } from "nats";

export type MoonhubClientOptions = {
  natsUrl: string;
  namespace?: string;
  defaultRequestTimeoutMs?: number;
};

export type RequestRetryOptions = {
  timeoutMs?: number;
  retries?: number;
  backoffMs?: number;
};

export type AgentRegisterPayload = {
  id: string;
  name: string;
  version?: string;
  caps: string[];
  namespace?: string;
  env?: Record<string, string>;
  meta?: Record<string, unknown>;
  registeredAt?: string;
};

export type AgentHeartbeatPayload = {
  id: string;
  last_seen?: string;
  health?: "ok" | "degraded" | "error";
  stats?: Record<string, unknown>;
  namespace?: string;
};

export class MoonhubClient {
  private connection!: NatsConnection;
  private readonly natsUrl: string;
  private readonly namespace: string;
  private readonly defaultRequestTimeoutMs: number;
  private heartbeatTimer: NodeJS.Timeout | null = null;

  constructor(options: MoonhubClientOptions) {
    this.natsUrl = options.natsUrl;
    this.namespace = options.namespace ?? "default";
    this.defaultRequestTimeoutMs = options.defaultRequestTimeoutMs ?? 5000;
  }

  async connect(): Promise<void> {
    this.connection = await connect({ servers: this.natsUrl });
  }

  async close(): Promise<void> {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    await this.connection?.drain();
  }

  publish(subject: string, payload: unknown): void {
    const data = Buffer.from(JSON.stringify(payload));
    this.connection.publish(subject, data);
  }

  subscribe(subject: string, handler: (data: unknown) => void): Subscription {
    return this.connection.subscribe(subject, {
      callback: (_err, msg) => {
        try {
          const decoded = JSON.parse(new TextDecoder().decode(msg.data));
          handler(decoded);
        } catch {
          // ignore
        }
      },
    });
  }

  async request(subject: string, payload: unknown, timeoutMs?: number): Promise<unknown> {
    const data = Buffer.from(JSON.stringify(payload));
    const msg = await this.connection.request(subject, data, { timeout: timeoutMs ?? this.defaultRequestTimeoutMs });
    return JSON.parse(new TextDecoder().decode(msg.data));
  }

  async requestWithRetry(subject: string, payload: unknown, options?: RequestRetryOptions): Promise<unknown> {
    const timeoutMs = options?.timeoutMs ?? this.defaultRequestTimeoutMs;
    const retries = options?.retries ?? 2;
    const backoffMs = options?.backoffMs ?? 250;

    let attempt = 0;
    let lastError: unknown = null;
    while (attempt <= retries) {
      try {
        return await this.request(subject, payload, timeoutMs);
      } catch (err) {
        lastError = err;
        if (attempt === retries) break;
        await new Promise((res) => setTimeout(res, backoffMs * Math.max(1, attempt)));
        attempt += 1;
      }
    }
    throw lastError ?? new Error("requestWithRetry failed");
  }

  registerAgent(payload: AgentRegisterPayload): void {
    const body = { namespace: this.namespace, registeredAt: new Date().toISOString(), ...payload };
    this.publish("agent.register", body);
  }

  heartbeat(payload: AgentHeartbeatPayload): void {
    const body = { namespace: this.namespace, last_seen: new Date().toISOString(), ...payload };
    this.publish("agent.heartbeat", body);
  }

  startHeartbeat(agentId: string, intervalMs = 10000, extras?: Omit<AgentHeartbeatPayload, "id">): void {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = setInterval(() => {
      this.heartbeat({ id: agentId, health: "ok", ...(extras ?? {}) });
    }, intervalMs);
  }

  createTaskV1(payload: Record<string, unknown>): void {
    const body = { namespace: this.namespace, ...payload };
    this.publish("task.create.v1", body);
  }
} 