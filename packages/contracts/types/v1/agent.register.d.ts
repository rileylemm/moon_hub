export interface AgentRegister {
  id: string;
  name: string;
  version?: string;
  /**
   * @minItems 1
   */
  caps: [string, ...string[]];
  namespace: string;
  env?: {
    [k: string]: string;
  };
  meta?: {
    [k: string]: unknown;
  };
  registeredAt?: string;
}
