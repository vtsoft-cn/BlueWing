const desktop = typeof window === 'undefined' ? undefined : window.electronAPI;
export const linux = desktop?.platform === 'linux';
export const osName = linux ? 'Linux' : 'Windows';
export const desktopLabel = osName + ' ' + (desktop?.architecture || 'x64');
export const proxyAvailable = !linux || desktop?.systemProxyAvailable === true;
export const proxyLabel = linux ? 'GNOME' : 'Windows';
export const processKey = (file: string) => linux ? file : file.toLowerCase();
