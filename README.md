# Video Background Play Fix  <img width=48px src=icon128.png>

Firefox for Android can continue playing video even if you switch to another tab or app.
However, sites can detect these user actions with the [Page Visibility API](https://developer.mozilla.org/en-US/docs/Web/API/Page_Visibility_API) and the [Fullscreen API](https://developer.mozilla.org/en-US/docs/Web/API/Fullscreen_API).
This add-on is designed to block events and properties exposed by the APIs.

## License

Add-on code: MIT.

"[Glasses](https://thenounproject.com/term/glasses/1473422)" icon used in the logo by rahmatmasiv from [the Noun Project](https://thenounproject.com/)  under the [CC BY 3.0 US](https://creativecommons.org/licenses/by/3.0/us/).

## Technical detail

The add-on injects a content script to replace the properties exposed, and stops events from propagating when applicable.

The page script runs in the page's main world so it can patch timers and visibility properties on Chromium and Firefox. A separate isolated bridge talks to the extension background for storage and unthrottled timers.

### Page Visibility API

The add-on blocks `visibilitychange` event, and set `document.hidden` to be always `false` and `document.visibilityState` to be forever `visible`.

Hiding those properties does not stop the browser from pausing `requestAnimationFrame()` or throttling `setTimeout()` / `setInterval()` in a background tab. While the tab is actually in the background, the add-on runs those timers in the extension background page so page countdowns and animation loops can continue even when the site blocks Web Workers. This applies on every site where the content script is injected. The settings page can turn this background timer workaround on or off for every site.

### Fullscreen API

The add-on doesn't generally override the Fullscreen API because at the moment this is not required and the original implementation caused some broken UI after existing fullscreen.
As a site-specific workaround, we do however block `fullscreenchange` events on Vimeo to prevent playback from stopping when exiting fullscreen.

### User activity tracking

Some pages stop playback if they don't detect any user activity for a certain amount of time. To avoid this, the add-on ensures that the time of the last user activity is regularly updated.

## Sites

The content script is always injected on the following sites:

* youtube.com and youtube-nocookie.com
* vimeo.com

Additional domains can be added from the add-on settings page. When a domain is added, the extension requests host permission with `chrome.permissions.request()` and then injects the content script on that domain and its subdomains.

For each added domain, the settings page can also enable the site-specific workarounds used on YouTube and Vimeo:

* Keep playback running when idle by periodically sending a key event
* Block `fullscreenchange` events so playback does not stop after leaving fullscreen

The settings page can also turn the background timer workaround on or off for every site.
