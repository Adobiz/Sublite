export const BILIBILI_AUDIO_RULE_ID = 1;

export const BILIBILI_AUDIO_REQUEST_DOMAINS = [
  'bilivideo.com',
  'bilivideo.cn',
  'hdslb.com',
] as const;

const BILIBILI_REFERER = 'https://www.bilibili.com/';
const BILIBILI_ORIGIN = 'https://www.bilibili.com';

type DnrRule = chrome.declarativeNetRequest.Rule;
type DnrApi = Pick<typeof chrome.declarativeNetRequest, 'updateSessionRules'>;

// Use string literals cast to the @types/chrome enums so this module stays
// testable without a browser DNR namespace at import time.
const MODIFY_HEADERS = 'modifyHeaders' as chrome.declarativeNetRequest.RuleActionType;
const SET_HEADER = 'set' as chrome.declarativeNetRequest.HeaderOperation;
const XMLHTTPREQUEST = 'xmlhttprequest' as chrome.declarativeNetRequest.ResourceType;

function getDnrApi(): DnrApi | null {
  const api = (globalThis as { chrome?: typeof chrome }).chrome?.declarativeNetRequest;
  return api && typeof api.updateSessionRules === 'function' ? api : null;
}

/**
 * A syntactically valid DNR domain for the extension's own initiator.
 * Chrome uses the 32-char extension ID; Firefox uses the moz-extension UUID host.
 */
export function getExtensionInitiatorDomain(): string | null {
  try {
    const host = new URL(chrome.runtime.getURL('')).hostname;
    return /^[a-z0-9-]+$/i.test(host) ? host : null;
  } catch {
    return null;
  }
}

/**
 * Build a session-scoped DNR rule that only touches this extension's own
 * non-tab Bilibili audio fetch requests. Page requests (including images) can
 * never match: the initiator is restricted to the extension origin and the
 * request must have no associated tab.
 */
export function buildBilibiliAudioHeaderRule(extensionDomain: string): DnrRule {
  if (!/^[a-z0-9-]+$/i.test(extensionDomain)) {
    throw new Error('Invalid extension initiator domain');
  }
  return {
    id: BILIBILI_AUDIO_RULE_ID,
    priority: 1,
    action: {
      type: MODIFY_HEADERS,
      requestHeaders: [
        {
          header: 'Referer',
          operation: SET_HEADER,
          value: BILIBILI_REFERER,
        },
        {
          header: 'Origin',
          operation: SET_HEADER,
          value: BILIBILI_ORIGIN,
        },
      ],
    },
    condition: {
      initiatorDomains: [extensionDomain],
      requestDomains: [...BILIBILI_AUDIO_REQUEST_DOMAINS],
      resourceTypes: [XMLHTTPREQUEST],
      tabIds: [-1],
    },
  };
}

let activeAudioDownloads = 0;
let installPromise: Promise<boolean> | null = null;

async function installBilibiliAudioRule(dnr: DnrApi, extensionDomain: string): Promise<boolean> {
  try {
    await dnr.updateSessionRules({
      removeRuleIds: [BILIBILI_AUDIO_RULE_ID],
      addRules: [buildBilibiliAudioHeaderRule(extensionDomain)],
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Temporarily enable the Bilibili audio header rule for the duration of an
 * extension-initiated audio download, then remove it. Concurrent downloads
 * share a single installed rule until the last one finishes.
 */
export async function withBilibiliAudioHeaderRule<T>(task: () => Promise<T>): Promise<T> {
  const dnr = getDnrApi();
  const extensionDomain = dnr ? getExtensionInitiatorDomain() : null;
  if (!dnr || !extensionDomain) return task();

  activeAudioDownloads += 1;
  if (!installPromise) {
    installPromise = installBilibiliAudioRule(dnr, extensionDomain);
  }
  await installPromise;

  try {
    return await task();
  } finally {
    activeAudioDownloads -= 1;
    if (activeAudioDownloads === 0) {
      const pendingInstall = installPromise;
      installPromise = null;
      await pendingInstall;
      await dnr.updateSessionRules({ removeRuleIds: [BILIBILI_AUDIO_RULE_ID] }).catch(() => {});
    }
  }
}

/** Clean up a session rule possibly left behind if the service worker was killed. */
export async function clearBilibiliAudioHeaderRule(): Promise<void> {
  const dnr = getDnrApi();
  if (!dnr) return;
  await dnr.updateSessionRules({ removeRuleIds: [BILIBILI_AUDIO_RULE_ID] }).catch(() => {});
}
