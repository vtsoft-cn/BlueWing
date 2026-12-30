// Shared presentation helpers also run in a browser with no preload bridge.
type DesktopHost = Pick<typeof import('../preload').api, 'platform' | 'architecture' | 'systemProxyAvailable'>;
const desktop = typeof window === 'undefined' ? undefined : (window as Window & { electronAPI?: DesktopHost }).electronAPI;
export const linux = desktop?.platform === 'linux';
export const osName = linux ? 'Linux' : 'Windows';
export const desktopLabel = osName + ' ' + (desktop?.architecture || 'x64');
export const proxyAvailable = !linux || desktop?.systemProxyAvailable === true;
export const proxyLabel = linux ? 'GNOME' : 'Windows';
export const processKey = (file: string) => linux ? file : file.toLowerCase();
