import { HttpError } from '../utils/http.js';

const MAX_BYTES = 200 * 1024;
const PNG = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/;

/** A signature drawn with the mouse / finger is a PNG data URL: check it and return it (throws a 422 otherwise). */
export function validSignaturePng(image, field = 'image') {
  const bad = (msg) => new HttpError(422, msg, { [field]: [msg] });
  const m = PNG.exec(String(image ?? ''));
  if (!m) throw bad('The signature must be a PNG image.');
  const bytes = Buffer.from(m[1], 'base64');
  if (bytes.length > MAX_BYTES) throw bad('The signature image is too big (200 KB at most).');
  if (bytes.length < 8 || bytes.readUInt32BE(0) !== 0x89504e47) throw bad('The signature must be a PNG image.');
  return String(image);
}
