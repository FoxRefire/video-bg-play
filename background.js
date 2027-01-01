'use strict';

if (typeof readCustomSites !== 'function' && typeof importScripts === 'function') {
  importScripts('domains.js');
}

const BRIDGE_SCRIPT_FILE = 'video-bg-play-bridge.js';
const PAGE_SCRIPT_FILE = 'video-bg-play-page.js';
const registeredScripts = new Map();
let fallbackInjectionEnabled = false;
let syncChain = Promise.resolve();
const timerPorts = new Set();
let keepAliveTimer = 0;

function consumeLastError() {
  void chrome.runtime.lastError;
}

function storageGet(defaults) {
  return new Promise((resolve) => {
    chrome.storage.local.get(defaults, (result) => {
      consumeLastError();
      resolve(result);
    });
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

function scriptingExecute(details) {
  return new Promise((resolve, reject) => {
    chrome.scripting.executeScript(details, (results) => {
      if (chrome.runtime.lastError) {
        reject(chrome.runtime.lastError);
        return;
      }
      resolve(results);
    });
  });
}

function scriptingRegister(scripts) {
  return new Promise((resolve, reject) => {
    chrome.scripting.registerContentScripts(scripts, () => {
      if (chrome.runtime.lastError) {
        reject(chrome.runtime.lastError);
        return;
      }
      resolve();
    });
  });
}

function scriptingUnregister(ids) {
  return new Promise((resolve) => {
    chrome.scripting.unregisterContentScripts({ ids: ids }, () => {
      void chrome.runtime.lastError;
      resolve();
    });
  });
}

function scriptIdsForDomain(domain) {
  const safeDomain = domain.replace(/[^a-zA-Z0-9._-]/g, '_');
  return {
    bridge: 'vbp-' + safeDomain + '-bridge',
    page: 'vbp-' + safeDomain + '-page'
  };
}

async function executeContentScript(tabId) {
  try {
    await scriptingExecute({
      target: { tabId: tabId, allFrames: true },
      files: ['domains.js', BRIDGE_SCRIPT_FILE]
    });
    await scriptingExecute({
      target: { tabId: tabId, allFrames: true },
      files: [PAGE_SCRIPT_FILE],
      world: 'MAIN'
    });
  } catch (error) {
    // Ignore tabs that cannot be scripted, such as discarded or restricted pages.
  }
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
  const ids = [];
  registeredScripts.forEach((scriptIds) => {
    ids.push(scriptIds.bridge, scriptIds.page);
  });
  registeredScripts.clear();

  if (ids.length) {
    await scriptingUnregister(ids);
  }
}

async function registerDomain(domain) {
  const origins = originsForDomain(domain);
  const granted = await permissionsContain(origins);
  if (!granted) {
    return false;
  }

  const scriptIds = scriptIdsForDomain(domain);
  try {
    await scriptingUnregister([scriptIds.bridge, scriptIds.page]);
    await scriptingRegister([
      {
        id: scriptIds.bridge,
        matches: origins,
        js: ['domains.js', BRIDGE_SCRIPT_FILE],
        allFrames: true,
        runAt: 'document_start'
      },
      {
        id: scriptIds.page,
        matches: origins,
        js: [PAGE_SCRIPT_FILE],
        world: 'MAIN',
        allFrames: true,
        runAt: 'document_start'
      }
    ]);
    registeredScripts.set(domain, scriptIds);
    return true;
  } catch (error) {
    fallbackInjectionEnabled = true;
    return true;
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

function refreshServiceWorkerKeepAlive() {
  const hasActiveTimers = Array.from(timerPorts).some((portState) => {
    return portState.handles.size > 0;
  });

  if (hasActiveTimers && !keepAliveTimer) {
    keepAliveTimer = setInterval(() => {
      chrome.runtime.getPlatformInfo(() => {});
    }, 20000);
    return;
  }

  if (!hasActiveTimers && keepAliveTimer) {
    clearInterval(keepAliveTimer);
    keepAliveTimer = 0;
  }
}

function openSettingsPage() {
  chrome.runtime.openOptionsPage(() => {
    consumeLastError();
  });
}

if (chrome.action && chrome.action.onClicked) {
  chrome.action.onClicked.addListener(openSettingsPage);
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

  const portState = { handles: new Map() };
  timerPorts.add(portState);

  function clearHandle(id) {
    const timer = portState.handles.get(id);
    if (!timer) {
      return;
    }
    if (timer.interval) {
      clearInterval(timer.handle);
    } else {
      clearTimeout(timer.handle);
    }
    portState.handles.delete(id);
    refreshServiceWorkerKeepAlive();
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
        portState.handles.delete(message.id);
        refreshServiceWorkerKeepAlive();
      }
      try {
        port.postMessage({ id: message.id });
      } catch (error) {
        consumeLastError();
        clearHandle(message.id);
      }
    };
    const handle = interval ? setInterval(fire, delay) : setTimeout(fire, delay);
    portState.handles.set(message.id, { handle: handle, interval: interval });
    refreshServiceWorkerKeepAlive();
  });

  port.onDisconnect.addListener(() => {
    consumeLastError();
    portState.handles.forEach((timer) => {
      if (timer.interval) {
        clearInterval(timer.handle);
      } else {
        clearTimeout(timer.handle);
      }
    });
    portState.handles.clear();
    timerPorts.delete(portState);
    refreshServiceWorkerKeepAlive();
  });
});

getCustomDomains().then((domains) => {
  syncCustomDomainScripts(domains);
});
