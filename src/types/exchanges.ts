export interface ExchangeIndex {
  name:string;
  attempt:string;
  generation:number;
  timestamp:string;
  method:string;
  status?:number;
  durationMs:number;
  responseBytes?:number;
  route:string;
}
type HeaderMap = Record<string,string[]>;
export interface HttpExchange {
  startedAt:string;
  method:string;
  url:string;
  protocol?:string;
  host?:string;
  requestHeaders?: HeaderMap;
  requestBody?:string;
  requestBytes?:number;
  requestNote?:string;
  responseProtocol?:string;
  status?:number;
  statusText?:string;
  responseHeaders?:HeaderMap;
  responseBody?:string;
  responseBytes?:number;
  responseNote?:string;
  responseEOF?:boolean;
  responseReadError?:string;
  requestReadError?:string;
  uncompressed?:boolean;
  trailers?:HeaderMap;
  durationMs:number;
  firstByteMs?:number;
  remoteAddress?:string;
  error?:string;
}
