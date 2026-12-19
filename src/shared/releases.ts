export const releasesUrl = 'https://github.com/Adobiz/Sublite/releases';
export const autoKey = 'sublite.autoUpdates';
export const day = 24 * 60 * 60 * 1000;

export interface Release {
  tag: string;
  version: string;
  notes: string;
  assets: string[];
}

export function newer(candidate: string, installed: string) {
  const local = installed.split('.').map(Number);
  for (const [i, value] of candidate.split('.').entries()) {
    const difference = Number(value) - (local[i] ?? 0);
    if (difference) return difference > 0;
  }
  return false;
}

export function parseRelease(data: any): Release {
  const tag = data?.tag_name;
  if (typeof tag !== 'string' || !/^v?\d+\.\d+\.\d+$/.test(tag) || data.draft || data.prerelease) {
    throw new Error('无法识别 GitHub 正式版本');
  }
  return {
    tag, version: tag.replace(/^v/, ''),
    notes: typeof data.body === 'string' ? data.body.slice(0, 6000) : '',
    assets: Array.isArray(data.assets) ? data.assets.map((a: {name: string}) => a.name) : [],
  };
}

export function browserPackage(agent: string, protocol: string) {
  if (protocol === 'moz-extension:') return 'firefox';
  return /Edg\//.test(agent) ? 'edge' : 'chrome';
}

export function downloadUrl(release: Release, platform: string) {
  const name = `sublite-${release.version}-${platform}.zip`;
  return release.assets.includes(name) ? `${releasesUrl}/download/${release.tag}/${name}` : null;
}
