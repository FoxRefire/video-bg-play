'use strict';

if (!document.documentElement.hasAttribute('data-video-bg-play-fix')) {
  document.documentElement.setAttribute('data-video-bg-play-fix', '');

  const IS_YOUTUBE = window.location.hostname.search(/(?:^|.+\.)youtube\.com/) > -1 ||
                     window.location.hostname.search(/(?:^|.+\.)youtube-nocookie\.com/) > -1;
  const IS_MOBILE_YOUTUBE = window.location.hostname == 'm.youtube.com';
  const IS_DESKTOP_YOUTUBE = IS_YOUTUBE && !IS_MOBILE_YOUTUBE;
  const IS_VIMEO = window.location.hostname.search(/(?:^|.+\.)vimeo\.com/) > -1;

  const IS_ANDROID = window.navigator.userAgent.indexOf('Android') > -1;

  let keepAliveEnabled = IS_YOUTUBE;
  let keepAliveStarted = false;
  let blockFullscreenChange = IS_VIMEO;

  // Page Visibility API
  if (IS_ANDROID || !IS_DESKTOP_YOUTUBE) {
    Object.defineProperties(document.wrappedJSObject,
      { 'hidden': {value: false}, 'visibilityState': {value: 'visible'} });
  }

  window.addEventListener(
    'visibilitychange', evt => evt.stopImmediatePropagation(), true);

  function onFullscreenChange(evt) {
    if (blockFullscreenChange) {
      evt.stopImmediatePropagation();
    }
  }

  function syncFullscreenBlocking() {
    if (blockFullscreenChange) {
      window.addEventListener('fullscreenchange', onFullscreenChange, true);
    } else if (!IS_VIMEO) {
      window.removeEventListener('fullscreenchange', onFullscreenChange, true);
    }
  }

  function applyCustomSiteOptions(site) {
    keepAliveEnabled = IS_YOUTUBE || Boolean(site && site.keepAlive);
    blockFullscreenChange = IS_VIMEO || Boolean(site && site.blockFullscreenChange);
    syncFullscreenBlocking();
    if (keepAliveEnabled) {
      startKeepAlive();
    }
  }

  function loadCustomSiteOptions() {
    if (!chrome.storage || !chrome.storage.local) {
      applyCustomSiteOptions(null);
      return;
    }

    chrome.storage.local.get({ customSites: null, customDomains: [] }, (result) => {
      const sites = readCustomSites(result);
      applyCustomSiteOptions(findCustomSite(sites, window.location.hostname));
    });
  }

  // Fullscreen API
  syncFullscreenBlocking();

  // User activity tracking
  function startKeepAlive() {
    if (keepAliveStarted) {
      return;
    }
    keepAliveStarted = true;
    loop(pressKey, 60 * 1000, 10 * 1000); // every minute +/- 5 seconds
  }

  if (IS_YOUTUBE) {
    startKeepAlive();
  }

  loadCustomSiteOptions();

  if (chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === 'local' && (changes.customSites || changes.customDomains)) {
        loadCustomSiteOptions();
      }
    });
  }

  function pressKey() {
    if (!keepAliveEnabled) {
      return;
    }
    const keyCodes = [18];
    let key = keyCodes[getRandomInt(0, keyCodes.length)];
    sendKeyEvent("keydown", key);
    sendKeyEvent("keyup", key);
  }

  function sendKeyEvent (aEvent, aKey) {
    document.dispatchEvent(new KeyboardEvent(aEvent, {
      bubbles: true,
      cancelable: true,
      keyCode: aKey,
      which: aKey,
    }));
  }

  function loop(aCallback, aDelay, aJitter) {
    let jitter = getRandomInt(-aJitter/2, aJitter/2);
    let delay = Math.max(aDelay + jitter, 0);

    window.setTimeout(() => {
                        aCallback();
                        loop(aCallback, aDelay, aJitter);
                      }, delay);
  }

  function getRandomInt(aMin, aMax) {
    let min = Math.ceil(aMin);
    let max = Math.floor(aMax);
    return Math.floor(Math.random() * (max - min)) + min;
  }
}
