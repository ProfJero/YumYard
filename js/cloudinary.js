// js/cloudinary.js — Cloudinary is Yum Yard's media storage (menu images, business logo).
// Uploads go straight from the browser to Cloudinary using an UNSIGNED upload preset, so no secret is needed here.
// Setup: Cloudinary console → Settings → Upload → Upload presets → add an unsigned preset named below,
// restricted to images (jpg, png, webp), max ~5 MB, and optionally a folder such as "yumyard".
export const CLOUDINARY_CLOUD_NAME = 'your-cloud-name'; // ← replace with your Cloudinary cloud name
export const CLOUDINARY_UPLOAD_PRESET = 'yumyard';
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

export function cloudinaryConfigured() {
  return !!CLOUDINARY_CLOUD_NAME && CLOUDINARY_CLOUD_NAME !== 'your-cloud-name';
}

/** Upload an image file and return its https URL. `folder` keeps assets organised (e.g. "menu", "branding"). */
export async function uploadImage(file, folder = 'yumyard') {
  if (!cloudinaryConfigured()) throw new Error('Image uploads are not set up yet (Cloudinary cloud name missing in js/cloudinary.js).');
  if (!file || !/^image\/(jpeg|png|webp|gif)$/.test(file.type)) throw new Error('Please choose a JPG, PNG, WebP or GIF image.');
  if (file.size > MAX_IMAGE_BYTES) throw new Error('Image is too large (max 5 MB).');
  const form = new FormData();
  form.append('file', file);
  form.append('upload_preset', CLOUDINARY_UPLOAD_PRESET);
  form.append('folder', `yumyard/${folder}`);
  const res = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(CLOUDINARY_CLOUD_NAME)}/image/upload`, { method: 'POST', body: form });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.secure_url) throw new Error(data.error?.message || 'Image upload failed. Please try again.');
  return data.secure_url;
}

/** Cloudinary delivery URL with automatic format/quality and a max width (smaller, faster images). */
export function optimizedImage(url, width = 600) {
  if (typeof url !== 'string' || !url.includes('res.cloudinary.com') || !url.includes('/upload/')) return url;
  return url.replace('/upload/', `/upload/f_auto,q_auto,c_limit,w_${width}/`);
}
