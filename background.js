'use strict';

const CONTENT_SCRIPT_FILE = 'video-bg-play-content.js';
const registeredScripts = new Map();
let fallbackInjectionEnabled = false;
let syncChain = Promise.resolve();

function storageGet(defaults) {
  return new Promise((resolve) => {
    chrome.storage.local.get(defaults, resolve);
  });
}

function permissionsContain(origins) {
  return new Promise((resolve) => {
    chrome.permissions.contains({ origins: origins }, (granted) => {
      resolve(Boolean(granted) && !chrome.runtime.lastError);
    });
  });
}

function queryTabs() {
  return new Promise((resolve) => {
    chrome.tabs.query({}, resolve);
  });
}

function executeContentScript(tabId) {
  return new Promise((resolve) => {
    chrome.tabs.executeScript(tabId, {
      file: 'domains.js',
      allFrames: true
    }, () => {
      void chrome.runtime.lastError;
      chrome.tabs.executeScript(tabId, {
        file: CONTENT_SCRIPT_FILE,
        allFrames: true
      }, () => {
        void chrome.runtime.lastError;
        resolve();
      });
    });
  });
}

function getContentScriptsApi() {
  if (typeof browser !== 'undefined' && browser.contentScripts) {
    return browser.contentScripts;
  }
  if (chrome.contentScripts) {
    return chrome.contentScripts;
  }
  return null;
}

async function getCustomSites() {
  const result = await storageGet({ customSites: null, customDomains: [] });
  return readCustomSites(result);
}

async function getCustomDomains() {
  const sites = await getCustomSites();
  return sites.map((site) => site.domain);
}

async function unregisterAll() {
  const handles = Array.from(registeredScripts.values());
  registeredScripts.clear();

  for (const handle of handles) {
    try {
      await handle.unregister();
    } catch (error) {
      // Ignore stale registration handles after reloads.
    }
  }
}

async function registerDomain(domain) {
  const origins = originsForDomain(domain);
  const granted = await permissionsContain(origins);
  if (!granted) {
    return false;
  }

  const contentScripts = getContentScriptsApi();
  if (!contentScripts) {
    fallbackInjectionEnabled = true;
    return true;
  }

  try {
    const handle = await contentScripts.register({
      matches: origins,
      js: [{ file: '/domains.js' }, { file: '/' + CONTENT_SCRIPT_FILE }],
      allFrames: true,
      runAt: 'document_start'
    });
    registeredScripts.set(domain, handle);
    return true;
  } catch (error) {
    return false;
  }
}

async function injectIntoOpenTabs(domains) {
  if (!domains.length) {
    return;
  }

  const tabs = await queryTabs();
  for (const tab of tabs) {
    if (!tab.id || !tab.url) {
      continue;
    }

    let hostname;
    try {
      hostname = new URL(tab.url).hostname;
    } catch (error) {
      continue;
    }

    if (!domains.some((domain) => hostMatchesDomain(hostname, domain))) {
      continue;
    }

    await executeContentScript(tab.id);
  }
}

function syncCustomDomainScripts(injectDomains) {
  const run = () => syncCustomDomainScriptsNow(injectDomains);
  syncChain = syncChain.then(run, run);
  return syncChain;
}

async function syncCustomDomainScriptsNow(injectDomains) {
  const domains = await getCustomDomains();
  fallbackInjectionEnabled = false;
  await unregisterAll();

  const grantedDomains = [];
  for (const domain of domains) {
    const registered = await registerDomain(domain);
    if (registered) {
      grantedDomains.push(domain);
    }
  }

  const domainsToInject = (injectDomains || []).filter((domain) => {
    return grantedDomains.indexOf(domain) !== -1;
  });
  await injectIntoOpenTabs(domainsToInject);
}

chrome.runtime.onInstalled.addListener(() => {
  getCustomDomains().then((domains) => {
    syncCustomDomainScripts(domains);
  });
});

chrome.runtime.onStartup.addListener(() => {
  getCustomDomains().then((domains) => {
    syncCustomDomainScripts(domains);
  });
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local' || (!changes.customSites && !changes.customDomains)) {
    return;
  }

  const oldSites = readCustomSites({
    customSites: changes.customSites ? changes.customSites.oldValue : null,
    customDomains: changes.customDomains ? changes.customDomains.oldValue : []
  });
  const newSites = readCustomSites({
    customSites: changes.customSites ? changes.customSites.newValue : null,
    customDomains: changes.customDomains ? changes.customDomains.newValue : []
  });
  const oldDomains = oldSites.map((site) => site.domain);
  const addedDomains = newSites
    .map((site) => site.domain)
    .filter((domain) => oldDomains.indexOf(domain) === -1);
  syncCustomDomainScripts(addedDomains);
});

chrome.permissions.onAdded.addListener(() => {
  getCustomDomains().then((domains) => {
    syncCustomDomainScripts(domains);
  });
});

chrome.permissions.onRemoved.addListener(() => {
  syncCustomDomainScripts([]);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (!fallbackInjectionEnabled || changeInfo.status !== 'loading' || !tab.url) {
    return;
  }

  let hostname;
  try {
    hostname = new URL(tab.url).hostname;
  } catch (error) {
    return;
  }

  getCustomDomains().then((domains) => {
    const matched = domains.filter((domain) => hostMatchesDomain(hostname, domain));
    if (!matched.length) {
      return;
    }

    permissionsContain(originsForDomain(matched[0])).then((granted) => {
      if (granted) {
        executeContentScript(tabId);
      }
    });
  });
});

chrome.runtime.onConnect.addListener((port) => {
  if (!port || port.name !== 'video-bg-play-timers') {
    return;
  }

  const handles = new Map();

  function clearHandle(id) {
    const timer = handles.get(id);
    if (!timer) {
      return;
    }
    if (timer.interval) {
      clearInterval(timer.handle);
    } else {
      clearTimeout(timer.handle);
    }
    handles.delete(id);
  }

  port.onMessage.addListener((message) => {
    if (!message || typeof message.id !== 'number') {
      return;
    }

    if (message.type === 'clear') {
      clearHandle(message.id);
      return;
    }

    if (message.type !== 'set' && message.type !== 'interval') {
      return;
    }

    clearHandle(message.id);
    const delay = Math.max(0, Number(message.delay) || 0);
    const interval = message.type === 'interval';
    const fire = () => {
      if (!interval) {
        handles.delete(message.id);
      }
      try {
        port.postMessage({ id: message.id });
      } catch (error) {
        clearHandle(message.id);
      }
    };
    const handle = interval ? setInterval(fire, delay) : setTimeout(fire, delay);
    handles.set(message.id, { handle: handle, interval: interval });
  });

  port.onDisconnect.addListener(() => {
    handles.forEach((timer) => {
      if (timer.interval) {
        clearInterval(timer.handle);
      } else {
        clearTimeout(timer.handle);
      }
    });
    handles.clear();
  });
});

getCustomDomains().then((domains) => {
  syncCustomDomainScripts(domains);
});
