export interface AppUpdateState {
  phase: 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'ready' | 'installing' | 'opened' | 'error';
  version?: string;
  notes?: string;
  size?: number;
  received?: number;
  error?: string;
}
