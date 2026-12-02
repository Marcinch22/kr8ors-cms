// Checks before a photo is sent (the gateway checks again, including the file's real content).

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'avif'];
export const ACCEPT = IMAGE_EXTENSIONS.map((e) => `.${e}`).join(',');

export function imageFileProblem(file) {
  const name = String(file?.name ?? '');
  const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
  if (!IMAGE_EXTENSIONS.includes(ext)) return 'Ten plik nie jest zdjęciem. Wybierz plik PNG, JPG, WEBP albo AVIF.';
  if ((file?.size ?? 0) > MAX_IMAGE_BYTES) return 'To zdjęcie jest za duże. Wybierz plik mniejszy niż 10 MB.';
  if ((file?.size ?? 0) === 0) return 'Ten plik jest pusty. Wybierz inne zdjęcie.';
  return null;
}

// "data:image/png;base64,AAAA" -> "AAAA"
export function stripDataUrl(dataUrl) {
  const text = String(dataUrl ?? '');
  const comma = text.indexOf(',');
  return comma === -1 ? text : text.slice(comma + 1);
}

export function fileNameOf(path) {
  return String(path ?? '').split('/').pop();
}
