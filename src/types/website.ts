export const websiteModes = ['rule', 'global'] as const;
export type WebsiteMode = typeof websiteModes[number];
export type WebsiteInput = { url: string; seconds: 0 | 60 | 300 };
export const websiteStages = ['prepare', 'dns', 'connect', 'tls', 'response', 'idle', 'reuse', 'done'] as const;
export const websiteFailures = ['config', 'invalid', 'blocked', 'private', 'timeout', 'network', 'certificate',
  'closed', 'serverClose', 'core', 'cancelled'] as const;

export interface WebsiteSample {
  stage: typeof websiteStages[number];
  failure?: typeof websiteFailures[number];
  outlet?: string;
  direct?: boolean;
  protocol?: string;
  dns?: number;
  connect?: number;
  tls?: number;
  wait?: number;
  status?: number;
  idleMs?: number;
  reuseMs?: number;
  reuseStatus?: number;
  remaining?: number;
}

export interface WebsiteRun extends WebsiteInput {
  id: string;
  startedAt: number;
  node: string;
  rule: WebsiteSample;
  global: WebsiteSample;
}

export interface WebsiteAPI {
  start(input: WebsiteInput): Promise<WebsiteRun>;
  read(id: string): Promise<WebsiteRun>;
  cancel(id: string): Promise<WebsiteRun>;
}
export const finished = (s: WebsiteSample) => s.stage === 'done' || !!s.failure;
export const runningWebsite = (run?: WebsiteRun) => !!run && websiteModes.some(mode => !finished(run[mode]));
export const firstByte = (s: WebsiteSample) => s.status && s.wait !== undefined
  ? (s.dns ?? 0) + (s.connect ?? 0) + (s.tls ?? 0) + s.wait : undefined;
