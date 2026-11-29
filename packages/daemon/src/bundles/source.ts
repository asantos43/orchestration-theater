// SPDX-License-Identifier: MPL-2.0
import { lstat, readFile, realpath } from 'node:fs/promises';
import { basename, dirname, join, sep } from 'node:path';
import type { BundlesSettings } from './config.js';
import { BundleRejection } from './errors.js';
import {
  BUNDLE_MANIFEST_FILE,
  BUNDLE_MANIFEST_MAX_BYTES,
  BUNDLE_SIGNATURE_SUFFIX,
  parseBundleManifest,
  sha256Hex,
  sha256Of,
  type BundleHeader,
} from './manifest.js';
import type { BundleSectionRegistry, LoadedBundleFile } from './sections.js';

/**
 * Reading a bundle from a folder on disk (N298; plans of Phase 11b P9 and 11c P5). Nothing here
 * runs or interprets what it reads beyond YAML as data; every file is a regular file of the bundle
 * (no symbolic link, nothing outside the folder) and is bound by the limits of
 * `bundles.packages.max_files` and `max_bytes`. A bundle is a folder with `bundle.yaml`: the old
 * single-file package of Phase 11b is gone.
 */

/** A section of a bundle as read from disk: what the manifest says and the files it lists, checked. */
export interface LoadedSection {
  readonly name: string;
  readonly files: readonly LoadedBundleFile[];
  /** What the manifest says under the key of the section (`PrepareContext.value`). */
  readonly value: unknown;
}

/** A bundle as read from disk, before its sections are checked. */
export interface LoadedBundle {
  readonly header: BundleHeader;
  /** The bytes the author signed: `bundle.yaml`. */
  readonly signedBytes: Buffer;
  /** The text of `bundle.yaml.sshsig`, or `null` when the bundle has none. */
  readonly signatureText: string | null;
  /** `sha256:<hex>` of `signedBytes`: the hash recorded for the bundle. */
  readonly hash: string;
  readonly sections: readonly LoadedSection[];
}

const MAX_SIGNATURE_FILE_BYTES = 64 * 1024;
const decoder = new TextDecoder('utf-8', { fatal: true });

async function readRegularFile(
  path: string,
  label: string,
  maxBytes: number,
  reason: 'manifest' | 'limits' = 'manifest',
): Promise<Buffer> {
  let info;
  try {
    info = await lstat(path);
  } catch (error) {
    throw new BundleRejection('manifest', label, `${label} does not exist`, { cause: error });
  }
  if (info.isSymbolicLink() || !info.isFile()) {
    throw new BundleRejection(
      'manifest',
      label,
      `${label} is not a regular file (a link or a folder is not accepted)`,
    );
  }
  if (info.size > maxBytes) {
    throw new BundleRejection(
      reason,
      label,
      reason === 'limits'
        ? `${label} has ${String(info.size)} bytes and only ${String(maxBytes)} are left of bundles.packages.max_bytes`
        : `${label} has ${String(info.size)} bytes; the limit is ${String(maxBytes)}`,
    );
  }
  return readFile(path);
}

/** Decodes the bytes of a file as UTF-8 text; a file that is not text is refused with its path. */
export function decodeUtf8(bytes: Uint8Array, path: string): string {
  try {
    return decoder.decode(bytes);
  } catch (error) {
    throw new BundleRejection('section_invalid', path, `${path} is not UTF-8 text`, {
      cause: error,
    });
  }
}

async function readSignature(path: string): Promise<string | null> {
  let info;
  try {
    info = await lstat(path);
  } catch {
    return null;
  }
  if (info.isSymbolicLink() || !info.isFile()) {
    throw new BundleRejection(
      'manifest',
      basename(path),
      `${basename(path)} is not a regular file`,
    );
  }
  const bytes = await readRegularFile(path, basename(path), MAX_SIGNATURE_FILE_BYTES);
  try {
    return decoder.decode(bytes);
  } catch (error) {
    throw new BundleRejection('manifest', basename(path), `${basename(path)} is not UTF-8 text`, {
      cause: error,
    });
  }
}

/**
 * Reads the bundle at `path`: a folder with `bundle.yaml`, or that file itself. Throws
 * `BundleRejection` for a missing file, a link, a path that leaves the folder, a section the
 * registry does not know (`unknown_section`, with the path `bundle.yaml: <name>`), a file over the
 * limits, a manifest that is not valid, and a file whose bytes do not match the SHA-256 of the
 * manifest.
 */
export async function readBundle(
  path: string,
  sections: BundleSectionRegistry,
  settings: BundlesSettings,
): Promise<LoadedBundle> {
  let info;
  try {
    info = await lstat(path);
  } catch (error) {
    throw new BundleRejection('manifest', path, `${path} does not exist`, { cause: error });
  }
  const real = info.isSymbolicLink() ? await realpath(path) : path;
  const target = await lstat(real);
  if (target.isDirectory()) return readFolder(real, sections, settings);
  if (target.isFile() && basename(real) === BUNDLE_MANIFEST_FILE) {
    return readFolder(dirname(real), sections, settings);
  }
  throw new BundleRejection(
    'manifest',
    path,
    `${path} is not a bundle: a bundle is a folder with ${BUNDLE_MANIFEST_FILE}`,
  );
}

async function readFolder(
  root: string,
  sections: BundleSectionRegistry,
  settings: BundlesSettings,
): Promise<LoadedBundle> {
  const limits = settings.packages;
  const manifestPath = join(root, BUNDLE_MANIFEST_FILE);
  const manifestBytes = await readRegularFile(
    manifestPath,
    BUNDLE_MANIFEST_FILE,
    BUNDLE_MANIFEST_MAX_BYTES,
  );
  let manifestText: string;
  try {
    manifestText = decoder.decode(manifestBytes);
  } catch (error) {
    throw new BundleRejection(
      'manifest',
      BUNDLE_MANIFEST_FILE,
      `${BUNDLE_MANIFEST_FILE} is not UTF-8 text`,
      { cause: error },
    );
  }
  const manifest = parseBundleManifest(manifestText);

  // The sections first: a bundle with a section this daemon does not know is refused before any
  // file of it is read.
  const listed: {
    name: string;
    value: unknown;
    entries: readonly { path: string; sha256: string }[];
  }[] = [];
  const seen = new Set<string>();
  let count = 0;
  for (const [name, value] of manifest.sections) {
    const section = sections.get(name);
    if (section === undefined) {
      throw new BundleRejection(
        'unknown_section',
        `${BUNDLE_MANIFEST_FILE}: ${name}`,
        `${BUNDLE_MANIFEST_FILE}: ${name} is a section this OTheater does not know (it knows ${sections.names().join(', ')})`,
      );
    }
    const entries = section.files(value, settings);
    for (const entry of entries) {
      if (seen.has(entry.path)) {
        throw new BundleRejection(
          'manifest',
          entry.path,
          `${BUNDLE_MANIFEST_FILE} lists ${entry.path} twice`,
        );
      }
      seen.add(entry.path);
    }
    count += entries.length;
    listed.push({ name, value, entries });
  }
  if (count > limits.max_files) {
    throw new BundleRejection(
      'limits',
      BUNDLE_MANIFEST_FILE,
      `${BUNDLE_MANIFEST_FILE} lists ${String(count)} files; bundles.packages.max_files is ${String(limits.max_files)}`,
    );
  }

  const realRoot = await realpath(root);
  let bytesLeft = limits.max_bytes - manifestBytes.length;
  const loadedSections: LoadedSection[] = [];
  for (const { name, value, entries } of listed) {
    const files: LoadedBundleFile[] = [];
    for (const entry of entries) {
      const file = join(root, ...entry.path.split('/'));
      let realFile: string;
      try {
        realFile = await realpath(file);
      } catch (error) {
        throw new BundleRejection('manifest', entry.path, `${entry.path} does not exist`, {
          cause: error,
        });
      }
      if (!realFile.startsWith(realRoot + sep)) {
        throw new BundleRejection(
          'manifest',
          entry.path,
          `${entry.path} is outside the bundle folder`,
        );
      }
      const bytes = await readRegularFile(file, entry.path, Math.max(bytesLeft, 0), 'limits');
      bytesLeft -= bytes.length;
      if (sha256Hex(bytes) !== entry.sha256) {
        throw new BundleRejection(
          'manifest',
          entry.path,
          `${entry.path} does not match the sha256 in ${BUNDLE_MANIFEST_FILE}: the file changed after the manifest was written`,
        );
      }
      files.push({ path: entry.path, bytes });
    }
    loadedSections.push({ name, files, value });
  }
  return {
    header: manifest.header,
    signedBytes: manifestBytes,
    signatureText: await readSignature(manifestPath + BUNDLE_SIGNATURE_SUFFIX),
    hash: sha256Of(manifestBytes),
    sections: loadedSections,
  };
}
