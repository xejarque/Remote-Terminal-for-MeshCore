/**
 * Optional look at the firmware releases on GitHub. Off unless switched on; the
 * request comes from this browser and says nothing about the node.
 */
export const FIRMWARE_SOURCES = {
  zephtacore: {
    repo: 'xejarque/ZephtaCore',
    flasher: 'https://xejarque.github.io/ZephtaCore/flasher.html',
  },
  meshtacore: {
    repo: 'xejarque/meshtacore-firmware',
    flasher: 'https://xejarque.github.io/meshtacore-firmware/',
  },
} as const;

const STORAGE_KEY = 'remoteterm-firmware-updates';

export function getCheckUpdates(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setCheckUpdates(enabled: boolean) {
  try {
    if (enabled) localStorage.setItem(STORAGE_KEY, '1');
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Kept for this page only.
  }
}

/** `meshtacore-beta-2.8.303.abc` and `v1.19.1-ztc.2` both name a version. */
export const releaseVersion = (tag: string) => tag.replace(/^(meshtacore-beta-|v)/, '');

/** Newest published release; both projects publish pre-releases, so not "latest". */
export async function latestRelease(repo: string): Promise<string | null> {
  const res = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=5`, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
  });
  if (!res.ok) throw new Error(`GitHub: ${res.status}`);
  const releases = (await res.json()) as { tag_name: string; draft: boolean }[];
  const found = releases.find((release) => !release.draft);
  return found ? releaseVersion(found.tag_name) : null;
}
