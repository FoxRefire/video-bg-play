'use strict';

(function() {
  const CHANNEL = 'video-bg-play';
  if (window.__videoBgPlayBridgeInstalled) {
    return;
  }
  window.__videoBgPlayBridgeInstalled = true;

  let timerPort = null;
  let lastOptionsSite = null;
  let lastTimerFixEnabled = true;

  function consumeLastError() {
    if (chrome.runtime) {
      void chrome.runtime.lastError;
    }
  }

  function postToPage(message) {
    window.postMessage(Object.assign({ channel: CHANNEL }, message), '*');
  }

  function onTimerMessage(message) {
    postToPage({
      type: 'timer-fire',
      id: message && message.id
    });
  }

  function ensureTimerPort() {
    if (timerPort) {
      return timerPort;
    }
    if (!chrome.runtime || typeof chrome.runtime.connect !== 'function') {
      return null;
    }

    try {
      timerPort = chrome.runtime.connect({ name: 'video-bg-play-timers' });
      timerPort.onMessage.addListener(onTimerMessage);
      timerPort.onDisconnect.addListener(function() {
        consumeLastError();
        timerPort = null;
        postToPage({ type: 'port-reset' });
      });
    } catch (error) {
      consumeLastError();
      timerPort = null;
    }
    return timerPort;
  }

  function sendTimerCommand(data) {
    const port = ensureTimerPort();
    if (!port) {
      return;
    }

    try {
      if (data.action === 'clear') {
        port.postMessage({ type: 'clear', id: data.id });
        return;
      }
      port.postMessage({
        type: data.action === 'interval' ? 'interval' : 'set',
        id: data.id,
        delay: data.delay
      });
    } catch (error) {
      consumeLastError();
      timerPort = null;
    }
  }

  function publishOptions(site, timerFixEnabled) {
    lastOptionsSite = site || null;
    lastTimerFixEnabled = timerFixEnabled !== false;
    postToPage({
      type: 'options',
      site: lastOptionsSite,
      timerFixEnabled: lastTimerFixEnabled
    });
  }

  function loadCustomSiteOptions() {
    if (!chrome.storage || !chrome.storage.local) {
      publishOptions(null, true);
      return;
    }

    chrome.storage.local.get({
      customSites: null,
      customDomains: [],
      timerFixEnabled: true
    }, (result) => {
      consumeLastError();
      const sites = readCustomSites(result);
      publishOptions(
        findCustomSite(sites, window.location.hostname),
        result.timerFixEnabled !== false
      );
    });
  }

  function reconnectAfterPageShow() {
    timerPort = null;
    ensureTimerPort();
    loadCustomSiteOptions();
    postToPage({ type: 'port-reset' });
  }

  window.addEventListener('message', function(event) {
    if (event.source !== window || !event.data || event.data.channel !== CHANNEL) {
      return;
    }

    if (event.data.type === 'hello') {
      postToPage({ type: 'ready' });
      postToPage({
        type: 'options',
        site: lastOptionsSite,
        timerFixEnabled: lastTimerFixEnabled
      });
      return;
    }

    if (event.data.type === 'timer') {
      sendTimerCommand(event.data);
    }
  });

  ensureTimerPort();
  loadCustomSiteOptions();
  window.addEventListener('pageshow', reconnectAfterPageShow);
  document.addEventListener('resume', reconnectAfterPageShow);

  if (chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === 'local' &&
          (changes.customSites || changes.customDomains || changes.timerFixEnabled)) {
        loadCustomSiteOptions();
      }
    });
  }
})();
