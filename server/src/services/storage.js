import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config.js';

const MEDIA_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,180}$/;

export function cloudStorageEnabled() {
  return config.storage.driver === 'supabase';
}

export function isMediaName(name) {
  return MEDIA_NAME_RE.test(String(name || '')) && !String(name).includes('..');
}

export function mediaObjectKey(name) {
  return path.basename(String(name || ''));
}

export function publicMediaUrl(name) {
  const { supabaseUrl, bucket } = config.storage;
  return `${supabaseUrl}/storage/v1/object/public/${encodeURIComponent(bucket)}/${encodeURIComponent(mediaObjectKey(name))}`;
}

function objectEndpoint(name) {
  const { supabaseUrl, bucket } = config.storage;
  return `${supabaseUrl}/storage/v1/object/${encodeURIComponent(bucket)}/${encodeURIComponent(mediaObjectKey(name))}`;
}

function authHeaders(extra = {}) {
  const key = config.storage.supabaseKey;
  // Storage API always requires Authorization; secret keys work as Bearer token too.
  return { apikey: key, Authorization: `Bearer ${key}`, ...extra };
}

function networkErrorDetail(error) {
  const cause = error?.cause;
  return [error?.message || 'fetch failed', cause?.code, cause?.message].filter(Boolean).join(' | ');
}

export async function checkStorageBucket() {
  const { supabaseUrl, bucket } = config.storage;
  const res = await fetch(`${supabaseUrl}/storage/v1/bucket/${encodeURIComponent(bucket)}`, {
    headers: authHeaders(),
    signal: AbortSignal.timeout(15000),
  });
  return { ok: res.ok, status: res.status, body: (await res.text().catch(() => '')).slice(0, 300) };
}

export async function listMediaObjects() {
  const { supabaseUrl, bucket } = config.storage;
  const res = await fetch(`${supabaseUrl}/storage/v1/object/list/${encodeURIComponent(bucket)}`, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ prefix: '', limit: 1000, offset: 0, sortBy: { column: 'name', order: 'asc' } }),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`List failed (${res.status})${detail ? `: ${detail.slice(0, 200)}` : ''}`);
  }
  const rows = await res.json();
  return new Set((Array.isArray(rows) ? rows : []).map((row) => row?.name).filter(Boolean));
}

export async function uploadMedia(name, buffer, contentType = 'application/octet-stream') {
  const size = buffer?.length || buffer?.byteLength || 0;
  // Slow uplinks need more than 60s for big videos (~128 KB/s allowance).
  const timeoutMs = Math.max(90000, Math.ceil(size / (128 * 1024)) * 1000);
  let lastError = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const res = await fetch(objectEndpoint(name), {
        method: 'POST',
        headers: authHeaders({
          'Content-Type': contentType || 'application/octet-stream',
          'Cache-Control': 'max-age=604800',
          'x-upsert': 'true',
        }),
        body: buffer,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.ok) return;
      const detail = await res.text().catch(() => '');
      const message = `Cloud storage upload failed (${res.status})${detail ? `: ${detail.slice(0, 200)}` : ''}`;
      if (res.status >= 400 && res.status < 500 && res.status !== 429) throw new Error(message);
      lastError = new Error(message);
    } catch (error) {
      if (String(error?.message || '').startsWith('Cloud storage upload failed (4') && !String(error.message).startsWith('Cloud storage upload failed (429')) {
        throw error;
      }
      lastError = new Error(`Network error: ${networkErrorDetail(error)}`);
    }
    await new Promise((resolve) => { setTimeout(resolve, attempt * 1200); });
  }
  throw lastError || new Error('Cloud storage upload failed.');
}

export async function deleteMedia(name) {
  if (!cloudStorageEnabled() || !isMediaName(name)) return;
  await fetch(objectEndpoint(name), {
    method: 'DELETE',
    headers: authHeaders(),
    signal: AbortSignal.timeout(30000),
  }).catch(() => {});
}

export async function persistUploadedFile(file) {
  if (!cloudStorageEnabled()) return;
  const buffer = await fs.readFile(file.path);
  await uploadMedia(file.filename, buffer, file.mimetype);
  await fs.unlink(file.path).catch(() => {});
}

export async function persistUploadedFiles(files) {
  if (!cloudStorageEnabled() || !files.length) return [];
  const uploaded = [];
  try {
    for (const file of files) {
      await persistUploadedFile(file);
      uploaded.push(file.filename);
    }
    return uploaded;
  } catch (error) {
    await Promise.all(uploaded.map((name) => deleteMedia(name)));
    throw error;
  }
}

export async function deleteMediaByUrl(url) {
  if (!cloudStorageEnabled() || typeof url !== 'string' || !url.startsWith('/uploads/')) return;
  await deleteMedia(path.basename(url));
}
