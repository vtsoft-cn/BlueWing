export const purposes = {long:'长任务',download:'视频下载',upload:'文件上传'} as const;
export type Purpose = keyof typeof purposes;
export type QualityInput = {kind:Purpose; ids:string[]};
export type QualitySample = {stage:string;failure?:string;ms?:number;bytes?:number;status?:number};
export type Candidate = {id:string;name:string;samples:QualitySample[];running:boolean};
export type Comparison = {
  id:string; kind:Purpose; startedAt:number; endedAt?:number; cancelled?:boolean; networkChanged?:boolean; rows:Candidate[];
};
export type ComparisonAPI = {
  start(input:QualityInput):Promise<Comparison>;
  read(id:string):Promise<Comparison>;
  cancel(id:string):Promise<Comparison>;
};
