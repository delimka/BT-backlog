export declare const SUMMARY_TEXT: string;
export declare const HANDOFF_DRAFT: Record<'done' | 'inProgress' | 'nextSteps' | 'howToVerify' | 'openQuestions', string>;

export interface FakeOllama {
  url: string;
  requests: Record<string, unknown>[];
  release(): void;
  holding(): boolean;
  close(): Promise<void>;
}

export declare function startFakeOllama(port?: number): Promise<FakeOllama>;
