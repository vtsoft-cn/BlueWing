import { useSyncExternalStore } from 'react';
import { glassAreas, photoOptions, type PhotoOptions, type Transparency } from '../../utils/windowPhoto';
import { toast } from '../components/Toast';

// A single installation-local image, separate from proxy settings, backups
// and the saved theme list. Do not put base64 strings on the settings IPC.
const store = 'background';
function access(change?: Blob | null) {
  return new Promise<Blob | undefined>((resolve, reject) => {
    const request = indexedDB.open('BlueWingAppearance', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(store);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction(store, change === undefined ? 'readonly' : 'readwrite');
      const images = tx.objectStore(store);
      const read = change === undefined ? images.get('window') : undefined;
      if (change === null) images.delete('window');
      else if (change) images.put(change, 'window');
      tx.oncomplete = () => { db.close(); resolve(read?.result); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  });
}

const key = 'bluewing.window-photo';
function loadOptions() {
  try { return photoOptions(JSON.parse(localStorage.getItem(key) || '{}')); }
  catch { return photoOptions(); }
}

function persist(next: PhotoOptions) {
  try { localStorage.setItem(key, JSON.stringify(next)); }
  catch { toast.error('本次更改仅在当前窗口生效，本机存储不可用'); }
}

const listeners = new Set<() => void>();
function state(url: string, options: PhotoOptions, busy = false) {
  const active = !!url && options.enabled;
  return { url, options, busy, active, hideArt: active && !options.illustrated };
}
let current = state('', loadOptions());
let initialized = false;

function emit(next: typeof current) {
  const previous = current;
  current = next;
  for (const update of listeners) update();
  if (previous.url && previous.url !== current.url) URL.revokeObjectURL(previous.url);
}

function observe(listener: () => void) {
  listeners.add(listener);
  if (!initialized) {
    initialized = true;
    const start = current;
    void access().then(image => {
      if (start === current && image instanceof Blob) emit(state(URL.createObjectURL(image), current.options));
    }).catch(() => { /* A session without local storage still has all presets. */ });
  }
  return () => { listeners.delete(listener); };
}
const snapshot = () => current;
export const useWindowPhoto = () => useSyncExternalStore(observe, snapshot);

export function updatePhoto(change: Partial<PhotoOptions>) {
  const options = photoOptions({ ...current.options, ...change });
  persist(options);
  emit(state(current.url, options, current.busy));
}

// While dragging a slider update only CSS and the editor's readout.
// No image processing, settings IPC or dashboard render on pointer moves.
export function paintTransparency(glass: Transparency) {
  const el = document.querySelector<HTMLElement>('.bw-layout');
  if (!el) return;
  for (const [area] of glassAreas) {
    const prop = '--photo-' + area;
    const amount = glass[area] + '%';
    if (el.style.getPropertyValue(prop) !== amount) el.style.setProperty(prop, amount);
  }
}

// Decode on selection only. Large photos are reduced once, not on every
// resize. Saving the raster also keeps EXIF and local file names out of storage.
async function prepare(file: File) {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error('请选择 PNG、JPG 或 WebP 图片');
  if (file.size > 24 * 1024 * 1024) throw new Error('请选择小于 24 MB 的图片');
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error('图片无法打开，请重新选择'); });
  try {
    const fit = Math.min(1, 3200 / Math.max(bitmap.width,bitmap.height));
    const canvas = new OffscreenCanvas(Math.max(1,Math.round(bitmap.width*fit)), Math.max(1,Math.round(bitmap.height*fit)));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('无法处理图片');
    context.drawImage(bitmap,0,0,canvas.width,canvas.height);
    return await canvas.convertToBlob({type:'image/webp',quality:.91});
  } finally { bitmap.close(); }
}
export async function setPhoto(file: File | null) {
  if (current.busy) return;
  emit({ ...current, busy: true });
  try {
    const image = file && await prepare(file);
    await access(image);
    const options = { ...current.options, enabled: !!image };
    persist(options);
    emit(state(image ? URL.createObjectURL(image) : '', options));
  } catch (error) {
    emit({ ...current, busy: false });
    toast.error(error instanceof Error && !(error instanceof DOMException) ? error.message : '未能保存本机背景，请重试');
  }
}
