
export interface HostClientResult {
  ok: boolean;
  command?: string;
  revision?: number | null;
  refusal?: {
    code?: string;
    message?: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface HostClient {
  execute(id: string, args?: unknown[]): Promise<HostClientResult>;
  query(id: string): Promise<unknown>;
  ping(): Promise<unknown>;
  describe(): Promise<unknown>;
  identify(identity: unknown): Promise<HostClientResult>;
  dispose(): void;
  inFlight(): number;
  on(
    name: string,
    listener: (event: { event: string; detail: unknown }) => void,
  ): () => void;
  off(
    name: string,
    listener: (event: { event: string; detail: unknown }) => void,
  ): void;
}

export function createHostClient(options: {
  frame: HTMLIFrameElement | Window;
  editorOrigin: string;
  view?: Window;
  timeout?: number;
}): HostClient;
