import type { WebContents } from 'electron';

// Only the trusted main frame can request a short video-only capture window.
// No microphone, webview or external navigation gains media permission.
export function installScanPermissions(view:WebContents, page:()=>string) {
  let until = 0;
  const armed = (url?:string) => until > Date.now() && url?.split('#')[0] === page().split('#')[0];
  view.session.setPermissionCheckHandler((contents,permission,_origin,details) =>
    contents === view && (permission === 'clipboard-sanitized-write' ||
      permission === 'media' && details.isMainFrame && details.mediaType === 'video' && armed(details.requestingUrl)));
  view.session.setPermissionRequestHandler((contents,permission,callback,details) => {
    const video = permission === 'media' && details.isMainFrame && 'mediaTypes' in details &&
      details.mediaTypes?.length === 1 && details.mediaTypes[0] === 'video' && armed(details.requestingUrl);
    callback(contents === view && (permission === 'clipboard-sanitized-write' || video));
  });
  view.on('did-start-navigation',()=>{until=0;});
  return (enabled:boolean) => { until = enabled === true ? Date.now()+15000 : 0; };
}
