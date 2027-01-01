'use strict';

const form = document.getElementById('add-domain-form');
const input = document.getElementById('domain-input');
const statusEl = document.getElementById('status');
const builtinList = document.getElementById('builtin-sites');
const customList = document.getElementById('custom-sites');
const timerFixToggle = document.getElementById('timer-fix-toggle');

let customSites = [];
let renderGeneration = 0;
let addInProgress = false;

function t(key) {
  return chrome.i18n.getMessage(key) || key;
}

function applyI18n() {
  document.title = t('optionsTitle');
  document.querySelectorAll('[data-i18n]').forEach((element) => {
    element.textContent = t(element.getAttribute('data-i18n'));
  });
  document.querySelectorAll('[data-i18n-placeholder]').forEach((element) => {
    element.setAttribute('placeholder', t(element.getAttribute('data-i18n-placeholder')));
  });
}

function setStatus(message, isError) {
  statusEl.textContent = message || '';
  statusEl.classList.toggle('error', Boolean(isError));
}

function storageGet(defaults) {
  return new Promise((resolve) => {
    chrome.storage.local.get(defaults, resolve);
  });
}

function storageSet(values) {
  return new Promise((resolve) => {
    chrome.storage.local.set(values, resolve);
  });
}

function permissionsContains(origins) {
  return new Promise((resolve) => {
    chrome.permissions.contains({ origins: origins }, (granted) => {
      resolve(Boolean(granted) && !chrome.runtime.lastError);
    });
  });
}

function permissionsRemove(origins) {
  return new Promise((resolve) => {
    chrome.permissions.remove({ origins: origins }, () => {
      void chrome.runtime.lastError;
      resolve();
    });
  });
}

function customDomainNames(sites) {
  return sites.map((site) => site.domain);
}

async function loadTimerFixEnabled() {
  const result = await storageGet({ timerFixEnabled: true });
  timerFixToggle.checked = result.timerFixEnabled !== false;
  return timerFixToggle.checked;
}

async function saveTimerFixEnabled(enabled) {
  await storageSet({ timerFixEnabled: Boolean(enabled) });
}

async function loadCustomSites() {
  const result = await storageGet({ customSites: null, customDomains: [] });
  customSites = readCustomSites(result);
  if (!Array.isArray(result.customSites)) {
    await storageSet({ customSites: customSites });
  }
  return customSites;
}

async function saveCustomSites(sites) {
  customSites = readCustomSites({ customSites: sites });
  await storageSet({ customSites: customSites });
  return customSites;
}

function renderBuiltinSites() {
  builtinList.textContent = '';
  BUILTIN_DOMAINS.forEach((domain) => {
    const item = document.createElement('li');
    const name = document.createElement('div');
    name.className = 'site-name';
    name.textContent = domain;
    item.appendChild(name);
    builtinList.appendChild(item);
  });
}

function createOptionToggle(domain, key, labelKey, checked) {
  const label = document.createElement('label');
  label.className = 'site-option';

  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.checked = checked;
  checkbox.addEventListener('change', () => {
    updateSiteOption(domain, key, checkbox.checked);
  });

  const text = document.createElement('span');
  text.textContent = t(labelKey);

  label.appendChild(checkbox);
  label.appendChild(text);
  return label;
}

async function renderCustomSites() {
  const generation = ++renderGeneration;
  const sites = await loadCustomSites();
  if (generation !== renderGeneration) {
    return;
  }

  const items = [];

  if (!sites.length) {
    const empty = document.createElement('li');
    empty.className = 'empty';
    empty.textContent = t('noCustomSites');
    items.push(empty);
  } else {
    for (const site of sites) {
      const domain = site.domain;
      const origins = originsForDomain(domain);
      const granted = await permissionsContains(origins);
      if (generation !== renderGeneration) {
        return;
      }

      const item = document.createElement('li');
      item.className = 'custom-site';

      const header = document.createElement('div');
      header.className = 'site-header';

      const meta = document.createElement('div');
      meta.className = 'site-meta';

      const name = document.createElement('div');
      name.className = 'site-name';
      name.textContent = domain;
      meta.appendChild(name);

      if (!granted) {
        const note = document.createElement('div');
        note.className = 'site-note';
        note.textContent = t('permissionMissing');
        meta.appendChild(note);
      }

      const actions = document.createElement('div');
      actions.className = 'site-actions';

      if (!granted) {
        const grantButton = document.createElement('button');
        grantButton.type = 'button';
        grantButton.textContent = t('grantPermission');
        grantButton.addEventListener('click', () => {
          requestDomainPermission(domain, origins, () => {
            renderCustomSites();
          });
        });
        actions.appendChild(grantButton);
      }

      const removeButton = document.createElement('button');
      removeButton.type = 'button';
      removeButton.className = 'secondary';
      removeButton.textContent = t('removeDomain');
      removeButton.addEventListener('click', () => {
        removeDomain(domain, origins);
      });
      actions.appendChild(removeButton);

      header.appendChild(meta);
      header.appendChild(actions);

      const options = document.createElement('div');
      options.className = 'site-options';
      options.appendChild(createOptionToggle(
        domain, 'keepAlive', 'keepAliveOption', site.keepAlive));
      options.appendChild(createOptionToggle(
        domain, 'blockFullscreenChange', 'blockFullscreenOption', site.blockFullscreenChange));

      item.appendChild(header);
      item.appendChild(options);
      items.push(item);
    }
  }

  if (generation !== renderGeneration) {
    return;
  }

  customList.textContent = '';
  items.forEach((item) => {
    customList.appendChild(item);
  });
}

function requestDomainPermission(domain, origins, onGranted) {
  // Must be called directly from a user gesture.
  chrome.permissions.request({ origins: origins }, (granted) => {
    if (chrome.runtime.lastError) {
      addInProgress = false;
      setStatus(chrome.runtime.lastError.message, true);
      return;
    }

    if (!granted) {
      addInProgress = false;
      setStatus(t('permissionDenied'), true);
      return;
    }

    setStatus(t('permissionGranted'), false);
    onGranted(domain);
  });
}

function addDomain(rawValue) {
  const domain = normalizeDomain(rawValue);
  if (!domain) {
    setStatus(t('invalidDomain'), true);
    return;
  }

  if (isBuiltInDomain(domain)) {
    setStatus(t('builtinDomain'), true);
    return;
  }

  if (addInProgress || customDomainNames(customSites).indexOf(domain) !== -1) {
    if (customDomainNames(customSites).indexOf(domain) !== -1) {
      setStatus(t('duplicateDomain'), true);
    }
    return;
  }

  const origins = originsForDomain(domain);
  addInProgress = true;
  requestDomainPermission(domain, origins, async () => {
    try {
      const current = await loadCustomSites();
      if (customDomainNames(current).indexOf(domain) === -1) {
        current.push({
          domain: domain,
          keepAlive: false,
          blockFullscreenChange: false
        });
        await saveCustomSites(current);
      }
      input.value = '';
      await renderCustomSites();
    } finally {
      addInProgress = false;
    }
  });
}

async function updateSiteOption(domain, key, value) {
  const sites = await loadCustomSites();
  const next = sites.map((site) => {
    if (site.domain !== domain) {
      return site;
    }
    return {
      domain: site.domain,
      keepAlive: key === 'keepAlive' ? Boolean(value) : site.keepAlive,
      blockFullscreenChange: key === 'blockFullscreenChange'
        ? Boolean(value)
        : site.blockFullscreenChange
    };
  });
  await saveCustomSites(next);
}

async function removeDomain(domain, origins) {
  const sites = await loadCustomSites();
  await saveCustomSites(sites.filter((site) => site.domain !== domain));
  await permissionsRemove(origins);
  setStatus('', false);
  await renderCustomSites();
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  addDomain(input.value);
});

timerFixToggle.addEventListener('change', () => {
  saveTimerFixEnabled(timerFixToggle.checked);
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local') {
    return;
  }

  if (changes.timerFixEnabled) {
    timerFixToggle.checked = changes.timerFixEnabled.newValue !== false;
  }

  if (!changes.customSites && !changes.customDomains) {
    return;
  }

  const previousDomains = customDomainNames(customSites);
  const nextSites = readCustomSites({
    customSites: changes.customSites ? changes.customSites.newValue : customSites,
    customDomains: changes.customDomains ? changes.customDomains.newValue : []
  });
  const nextDomains = customDomainNames(nextSites);
  customSites = nextSites;

  if (previousDomains.join('\n') !== nextDomains.join('\n')) {
    renderCustomSites();
  }
});

chrome.permissions.onAdded.addListener(() => {
  renderCustomSites();
});

chrome.permissions.onRemoved.addListener(() => {
  renderCustomSites();
});

applyI18n();
renderBuiltinSites();
form.querySelector('button').disabled = true;
loadTimerFixEnabled();
renderCustomSites().then(() => {
  form.querySelector('button').disabled = false;
});
