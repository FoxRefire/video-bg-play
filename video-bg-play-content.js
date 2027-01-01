'use strict';

function startVideoBackgroundPlayFix() {
  if (!document.documentElement ||
      document.documentElement.hasAttribute('data-video-bg-play-fix')) {
    return;
  }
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

  installBackgroundTimerShim();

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

  function isActuallyHidden() {
    try {
      const descriptor = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden');
      if (descriptor && descriptor.get) {
        return Boolean(descriptor.get.call(document.wrappedJSObject || document));
      }
    } catch (error) {
      return false;
    }
    return false;
  }

  function installBackgroundTimerShim() {
    if (typeof exportFunction !== 'function') {
      return;
    }

    const nativeSetTimeout = window.setTimeout.bind(window);
    const nativeClearTimeout = window.clearTimeout.bind(window);
    const nativeSetInterval = window.setInterval.bind(window);
    const nativeClearInterval = window.clearInterval.bind(window);
    const nativeRequestAnimationFrame = window.requestAnimationFrame.bind(window);
    const nativeCancelAnimationFrame = window.cancelAnimationFrame.bind(window);
    const pageWindow = window.wrappedJSObject || window;

    let nextId = 1;
    let timerPort = null;
    const timers = new Map();
    const frames = new Map();

    function allocateId() {
      const id = nextId;
      nextId += 1;
      return id;
    }

    function onTimerMessage(message) {
      const id = message && message.id;
      if (frames.has(id)) {
        runFrame(id);
        return;
      }
      const timer = timers.get(id);
      if (!timer) {
        return;
      }
      if (!timer.interval) {
        timers.delete(id);
      }
      invoke(timer.fn, timer.args);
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
          timerPort = null;
        });
      } catch (error) {
        timerPort = null;
      }
      return timerPort;
    }

    function invoke(fn, args) {
      if (typeof fn !== 'function') {
        return;
      }
      try {
        fn.apply(pageWindow, args || []);
      } catch (error) {
        nativeSetTimeout(function() { throw error; }, 0);
      }
    }

    function scheduleBackgroundTimer(id, delay, interval) {
      const port = ensureTimerPort();
      if (!port) {
        return false;
      }
      try {
        port.postMessage({
          type: interval ? 'interval' : 'set',
          id: id,
          delay: delay
        });
        return true;
      } catch (error) {
        timerPort = null;
        return false;
      }
    }

    function clearBackgroundTimer(id) {
      if (!timerPort) {
        return;
      }
      try {
        timerPort.postMessage({ type: 'clear', id: id });
      } catch (error) {
        timerPort = null;
      }
    }

    function clearScheduled(id) {
      const timer = timers.get(id);
      if (!timer) {
        return false;
      }
      timers.delete(id);
      if (timer.kind === 'worker-timeout' || timer.kind === 'worker-interval') {
        clearBackgroundTimer(id);
      } else if (timer.kind === 'native-interval') {
        nativeClearInterval(timer.nativeId);
      } else {
        nativeClearTimeout(timer.nativeId);
      }
      return true;
    }

    function scheduleTimer(id) {
      const timer = timers.get(id);
      if (!timer) {
        return;
      }

      timer.started = Date.now();
      if (isActuallyHidden() && scheduleBackgroundTimer(id, timer.delay, timer.interval)) {
        timer.kind = timer.interval ? 'worker-interval' : 'worker-timeout';
        timer.nativeId = 0;
        return;
      }

      timer.kind = timer.interval ? 'native-interval' : 'native-timeout';
      const schedule = timer.interval ? nativeSetInterval : nativeSetTimeout;
      timer.nativeId = schedule(function() {
        if (!timers.has(id)) {
          return;
        }
        if (!timer.interval) {
          timers.delete(id);
        }
        invoke(timer.fn, timer.args);
      }, timer.delay);
    }

    function patchedSetTimeout(fn, delay) {
      if (typeof fn !== 'function') {
        return nativeSetTimeout.apply(null, arguments);
      }

      const id = allocateId();
      timers.set(id, {
        kind: 'native-timeout',
        fn: fn,
        args: Array.prototype.slice.call(arguments, 2),
        delay: Math.max(0, Number(delay) || 0),
        interval: false,
        nativeId: 0,
        started: Date.now()
      });
      scheduleTimer(id);
      return id;
    }

    function patchedSetInterval(fn, delay) {
      if (typeof fn !== 'function') {
        return nativeSetInterval.apply(null, arguments);
      }

      const id = allocateId();
      timers.set(id, {
        kind: 'native-interval',
        fn: fn,
        args: Array.prototype.slice.call(arguments, 2),
        delay: Math.max(0, Number(delay) || 0),
        interval: true,
        nativeId: 0,
        started: Date.now()
      });
      scheduleTimer(id);
      return id;
    }

    function patchedClearTimeout(id) {
      if (!clearScheduled(id)) {
        nativeClearTimeout(id);
      }
    }

    function patchedClearInterval(id) {
      if (!clearScheduled(id)) {
        nativeClearInterval(id);
      }
    }

    function runFrame(id) {
      const frame = frames.get(id);
      if (!frame) {
        return;
      }
      frames.delete(id);
      invoke(frame.fn, [pageWindow.performance.now()]);
    }

    function scheduleFrame(id) {
      const frame = frames.get(id);
      if (!frame) {
        return;
      }

      if (isActuallyHidden() && scheduleBackgroundTimer(id, 16, false)) {
        frame.kind = 'worker-raf';
        return;
      }

      frame.kind = 'native-raf';
      frame.nativeId = nativeRequestAnimationFrame(function() {
        runFrame(id);
      });
    }

    function patchedRequestAnimationFrame(fn) {
      if (typeof fn !== 'function') {
        return nativeRequestAnimationFrame(fn);
      }
      const id = allocateId();
      frames.set(id, { kind: 'native-raf', fn: fn });
      scheduleFrame(id);
      return id;
    }

    function patchedCancelAnimationFrame(id) {
      const frame = frames.get(id);
      if (!frame) {
        nativeCancelAnimationFrame(id);
        return;
      }
      frames.delete(id);
      if (frame.kind === 'worker-raf') {
        clearBackgroundTimer(id);
      } else if (frame.nativeId) {
        nativeCancelAnimationFrame(frame.nativeId);
      }
    }

    function migrateAnimationFrames() {
      frames.forEach(function(frame, id) {
        if (isActuallyHidden()) {
          if (frame.kind === 'native-raf' && frame.nativeId) {
            nativeCancelAnimationFrame(frame.nativeId);
            frame.nativeId = 0;
            scheduleFrame(id);
          }
        } else if (frame.kind === 'worker-raf') {
          clearBackgroundTimer(id);
          scheduleFrame(id);
        }
      });
    }

    function migrateTimers() {
      timers.forEach(function(timer, id) {
        const hidden = isActuallyHidden();
        const usingWorker = timer.kind === 'worker-timeout' || timer.kind === 'worker-interval';
        if (hidden === usingWorker) {
          return;
        }

        if (timer.kind === 'native-interval') {
          nativeClearInterval(timer.nativeId);
        } else if (timer.kind === 'native-timeout') {
          nativeClearTimeout(timer.nativeId);
          const elapsed = Date.now() - timer.started;
          timer.delay = Math.max(0, timer.delay - elapsed);
        } else {
          clearBackgroundTimer(id);
          if (!timer.interval) {
            const elapsed = Date.now() - timer.started;
            timer.delay = Math.max(0, timer.delay - elapsed);
          }
        }

        scheduleTimer(id);
      });
    }

    window.addEventListener('visibilitychange', function() {
      migrateAnimationFrames();
      migrateTimers();
    }, true);

    ensureTimerPort();

    exportFunction(patchedSetTimeout, window, { defineAs: 'setTimeout' });
    exportFunction(patchedSetInterval, window, { defineAs: 'setInterval' });
    exportFunction(patchedClearTimeout, window, { defineAs: 'clearTimeout' });
    exportFunction(patchedClearInterval, window, { defineAs: 'clearInterval' });
    exportFunction(patchedRequestAnimationFrame, window, { defineAs: 'requestAnimationFrame' });
    exportFunction(patchedCancelAnimationFrame, window, { defineAs: 'cancelAnimationFrame' });
  }
}

if (document.documentElement) {
  startVideoBackgroundPlayFix();
} else {
  const readyObserver = new MutationObserver(function() {
    if (document.documentElement) {
      readyObserver.disconnect();
      startVideoBackgroundPlayFix();
    }
  });
  readyObserver.observe(document, { childList: true });
}
