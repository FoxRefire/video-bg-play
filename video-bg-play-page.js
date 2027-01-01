'use strict';

(function() {
  const CHANNEL = 'video-bg-play';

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

    const hiddenDescriptor = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden');

    let keepAliveEnabled = IS_YOUTUBE;
    let keepAliveStarted = false;
    let blockFullscreenChange = IS_VIMEO;
    let bridgeReady = false;
    let helloAttempts = 0;
    let helloRetryId = 0;
    let onTimerMessage = function() {};
    let rescheduleBackgroundWork = function() {};
    let hiddenSince = 0;
    let recoverTimer = 0;
    let timerFixEnabled = true;
    let migrateTimerMode = function() {};
    const pendingBridgeMessages = [];

    installBackgroundTimerShim();
    installYouTubeNetworkRetry();

    // Page Visibility API
    if (IS_ANDROID || !IS_DESKTOP_YOUTUBE) {
      Object.defineProperty(document, 'hidden', {
        configurable: true,
        get: function() { return false; }
      });
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: function() { return 'visible'; }
      });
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

    function postToBridge(message) {
      const payload = Object.assign({ channel: CHANNEL }, message);
      if (!bridgeReady && message.type !== 'hello') {
        pendingBridgeMessages.push(payload);
        return;
      }
      window.postMessage(payload, '*');
    }

    function flushPendingBridgeMessages() {
      while (pendingBridgeMessages.length) {
        window.postMessage(pendingBridgeMessages.shift(), '*');
      }
    }

    function announceBridge() {
      if (bridgeReady) {
        return;
      }
      window.postMessage({ channel: CHANNEL, type: 'hello' }, '*');
    }

    window.addEventListener('message', function(event) {
      if (event.source !== window || !event.data || event.data.channel !== CHANNEL) {
        return;
      }

      if (event.data.type === 'ready') {
        bridgeReady = true;
        if (helloRetryId) {
          window.clearInterval(helloRetryId);
          helloRetryId = 0;
        }
        flushPendingBridgeMessages();
        return;
      }

      if (event.data.type === 'options') {
        applyCustomSiteOptions(event.data.site || null);
        applyTimerFixEnabled(event.data.timerFixEnabled);
        return;
      }

      if (event.data.type === 'timer-fire') {
        onTimerMessage(event.data);
        return;
      }

      if (event.data.type === 'port-reset') {
        rescheduleBackgroundWork();
      }
    });

    window.addEventListener('pageshow', function(event) {
      if (event.persisted) {
        bridgeReady = false;
        helloAttempts = 0;
        announceBridge();
        rescheduleBackgroundWork();
      }
      scheduleYouTubeRecover();
    });

    document.addEventListener('resume', scheduleYouTubeRecover);
    window.addEventListener('online', scheduleYouTubeRecover);

    announceBridge();
    helloRetryId = window.setInterval(function() {
      helloAttempts += 1;
      if (bridgeReady || helloAttempts > 40) {
        window.clearInterval(helloRetryId);
        helloRetryId = 0;
        return;
      }
      announceBridge();
    }, 50);

    // Fullscreen API
    syncFullscreenBlocking();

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

    function pressKey() {
      if (!keepAliveEnabled) {
        return;
      }
      const keyCodes = [18];
      let key = keyCodes[getRandomInt(0, keyCodes.length)];
      sendKeyEvent('keydown', key);
      sendKeyEvent('keyup', key);
    }

    function sendKeyEvent(aEvent, aKey) {
      document.dispatchEvent(new KeyboardEvent(aEvent, {
        bubbles: true,
        cancelable: true,
        keyCode: aKey,
        which: aKey,
      }));
    }

    function loop(aCallback, aDelay, aJitter) {
      let jitter = getRandomInt(-aJitter / 2, aJitter / 2);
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
        if (hiddenDescriptor && hiddenDescriptor.get) {
          return Boolean(hiddenDescriptor.get.call(document));
        }
      } catch (error) {
        return false;
      }
      return false;
    }

    function shouldUseBackgroundTimers() {
      return timerFixEnabled && isActuallyHidden();
    }

    function applyTimerFixEnabled(enabled) {
      const nextEnabled = enabled !== false;
      if (timerFixEnabled === nextEnabled) {
        return;
      }
      timerFixEnabled = nextEnabled;
      migrateTimerMode();
    }

    function isYouTubeWatchPage() {
      return IS_YOUTUBE && (location.pathname === '/watch' || /(?:^|[?&])v=/.test(location.search));
    }

    function isYouTubePlayerApi(url) {
      return typeof url === 'string' &&
        (url.indexOf('/youtubei/v1/get_watch') !== -1 ||
         url.indexOf('/youtubei/v1/player') !== -1 ||
         url.indexOf('/youtubei/v1/next') !== -1);
    }

    function retryDelay(attempt) {
      return Math.min(8000, 500 * Math.pow(2, attempt));
    }

    function waitMs(delay) {
      return new Promise(function(resolve) {
        window.setTimeout(resolve, delay);
      });
    }

    function installYouTubeNetworkRetry() {
      if (!IS_YOUTUBE || window.__videoBgPlayFetchWrapped || typeof window.fetch !== 'function') {
        return;
      }
      window.__videoBgPlayFetchWrapped = true;

      const nativeFetch = window.fetch.bind(window);
      window.fetch = function(input, init) {
        const url = typeof input === 'string' ? input : (input && input.url) || '';
        if (!isYouTubePlayerApi(url)) {
          return nativeFetch(input, init);
        }
        const retryInput = (typeof Request !== 'undefined' && input instanceof Request)
          ? input.clone()
          : input;
        return retryPlayerFetch(nativeFetch, retryInput, init, 0);
      };
    }

    function retryPlayerFetch(nativeFetch, input, init, attempt) {
      const nextInput = (typeof Request !== 'undefined' && input instanceof Request)
        ? input.clone()
        : input;
      return nativeFetch(nextInput, init).then(function(response) {
        if (response && (response.ok || (response.status > 0 && response.status < 500))) {
          return response;
        }
        if (attempt >= 6) {
          return response;
        }
        return waitMs(retryDelay(attempt)).then(function() {
          return retryPlayerFetch(nativeFetch, input, init, attempt + 1);
        });
      }, function(error) {
        if (attempt >= 6) {
          throw error;
        }
        return waitMs(retryDelay(attempt)).then(function() {
          return retryPlayerFetch(nativeFetch, input, init, attempt + 1);
        });
      });
    }

    function videoIsHealthy(video) {
      return Boolean(video && !video.paused && !video.ended && video.readyState >= 2);
    }

    function videoEnded(video) {
      return Boolean(video && (video.ended ||
        (video.duration > 0 && video.currentTime >= video.duration - 0.75)));
    }

    function clickNextVideo() {
      const nextButton = document.querySelector(
        '.ytp-next-button, [aria-label="Play next video"], [aria-label="Next video"], [aria-label="次の動画"]'
      );
      if (!nextButton) {
        return false;
      }
      nextButton.click();
      return true;
    }

    function recoverYouTubePlayback() {
      recoverTimer = 0;
      if (!isYouTubeWatchPage() || isActuallyHidden()) {
        return;
      }

      const video = document.querySelector('video');
      if (videoIsHealthy(video)) {
        hiddenSince = 0;
        return;
      }

      if (!hiddenSince) {
        return;
      }

      if (videoEnded(video) && clickNextVideo()) {
        hiddenSince = 0;
        recoverTimer = window.setTimeout(function() {
          const nextVideo = document.querySelector('video');
          if (!videoIsHealthy(nextVideo)) {
            location.reload();
          }
        }, 1500);
        return;
      }

      if (!video || video.readyState < 2 || videoEnded(video)) {
        hiddenSince = 0;
        location.reload();
      }
    }

    function scheduleYouTubeRecover() {
      if (!IS_YOUTUBE) {
        return;
      }
      if (recoverTimer) {
        window.clearTimeout(recoverTimer);
      }
      recoverTimer = window.setTimeout(recoverYouTubePlayback, 800);
    }

    function installBackgroundTimerShim() {
      const nativeSetTimeout = window.setTimeout.bind(window);
      const nativeClearTimeout = window.clearTimeout.bind(window);
      const nativeSetInterval = window.setInterval.bind(window);
      const nativeClearInterval = window.clearInterval.bind(window);
      const nativeRequestAnimationFrame = window.requestAnimationFrame.bind(window);
      const nativeCancelAnimationFrame = window.cancelAnimationFrame.bind(window);

      let nextId = 1;
      const timers = new Map();
      const frames = new Map();

      function allocateId() {
        const id = nextId;
        nextId += 1;
        return id;
      }

      onTimerMessage = function(message) {
        const id = message && message.id;
        if (id === RAF_FLUSH_ID) {
          flushAnimationFrames(window.performance.now());
          return;
        }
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
      };

      const RAF_FLUSH_ID = -1;
      let rafFlushScheduled = false;
      let rafFlushKind = '';
      let rafFlushNativeId = 0;

      rescheduleBackgroundWork = function() {
        timers.forEach(function(timer, id) {
          if (timer.kind === 'worker-timeout' || timer.kind === 'worker-interval') {
            scheduleBackgroundTimer(id, timer.delay, timer.interval);
          }
        });
        if (rafFlushScheduled && rafFlushKind === 'worker-raf') {
          scheduleBackgroundTimer(RAF_FLUSH_ID, 16, false);
        }
      };

      function invoke(fn, args) {
        if (typeof fn !== 'function') {
          return;
        }
        try {
          fn.apply(window, args || []);
        } catch (error) {
          nativeSetTimeout(function() { throw error; }, 0);
        }
      }

      function scheduleBackgroundTimer(id, delay, interval) {
        postToBridge({
          type: 'timer',
          action: interval ? 'interval' : 'set',
          id: id,
          delay: delay
        });
        return true;
      }

      function clearBackgroundTimer(id) {
        postToBridge({
          type: 'timer',
          action: 'clear',
          id: id
        });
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
        if (shouldUseBackgroundTimers() && scheduleBackgroundTimer(id, timer.delay, timer.interval)) {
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
        invoke(frame.fn, [window.performance.now()]);
      }

      function cancelRafFlush() {
        if (!rafFlushScheduled) {
          return;
        }
        if (rafFlushKind === 'worker-raf') {
          clearBackgroundTimer(RAF_FLUSH_ID);
        } else if (rafFlushNativeId) {
          nativeCancelAnimationFrame(rafFlushNativeId);
        }
        rafFlushScheduled = false;
        rafFlushKind = '';
        rafFlushNativeId = 0;
      }

      function flushAnimationFrames(timestamp) {
        rafFlushScheduled = false;
        rafFlushKind = '';
        rafFlushNativeId = 0;
        const pending = Array.from(frames.keys());
        pending.forEach(function(id) {
          const frame = frames.get(id);
          if (!frame) {
            return;
          }
          frames.delete(id);
          invoke(frame.fn, [timestamp || window.performance.now()]);
        });
      }

      function scheduleRafFlush() {
        if (rafFlushScheduled || frames.size === 0) {
          return;
        }
        rafFlushScheduled = true;
        if (shouldUseBackgroundTimers() && scheduleBackgroundTimer(RAF_FLUSH_ID, 16, false)) {
          rafFlushKind = 'worker-raf';
          return;
        }
        rafFlushKind = 'native-raf';
        rafFlushNativeId = nativeRequestAnimationFrame(function(timestamp) {
          flushAnimationFrames(timestamp);
        });
      }

      function patchedRequestAnimationFrame(fn) {
        if (typeof fn !== 'function') {
          return nativeRequestAnimationFrame(fn);
        }
        const id = allocateId();
        frames.set(id, { fn: fn });
        scheduleRafFlush();
        return id;
      }

      function patchedCancelAnimationFrame(id) {
        if (!frames.has(id)) {
          nativeCancelAnimationFrame(id);
          return;
        }
        frames.delete(id);
        if (frames.size === 0) {
          cancelRafFlush();
        }
      }

      function migrateAnimationFrames() {
        if (!rafFlushScheduled) {
          if (frames.size) {
            scheduleRafFlush();
          }
          return;
        }
        const hidden = shouldUseBackgroundTimers();
        const usingWorker = rafFlushKind === 'worker-raf';
        if (hidden === usingWorker) {
          return;
        }
        cancelRafFlush();
        scheduleRafFlush();
      }

      function migrateTimers() {
        timers.forEach(function(timer, id) {
          const hidden = shouldUseBackgroundTimers();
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

      migrateTimerMode = function() {
        migrateAnimationFrames();
        migrateTimers();
      };

      window.addEventListener('visibilitychange', function() {
        migrateTimerMode();
        if (isActuallyHidden()) {
          if (!hiddenSince) {
            hiddenSince = Date.now();
          }
        } else {
          scheduleYouTubeRecover();
        }
      }, true);

      window.setTimeout = patchedSetTimeout;
      window.setInterval = patchedSetInterval;
      window.clearTimeout = patchedClearTimeout;
      window.clearInterval = patchedClearInterval;
      window.requestAnimationFrame = patchedRequestAnimationFrame;
      window.cancelAnimationFrame = patchedCancelAnimationFrame;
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
})();
