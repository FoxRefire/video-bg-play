'use strict';

const BUILTIN_DOMAINS = [
  'youtube.com',
  'youtube-nocookie.com',
  'vimeo.com'
];

function normalizeDomain(input) {
  if (typeof input !== 'string') {
    return null;
  }

  let value = input.trim().toLowerCase();
  if (!value) {
    return null;
  }

  if (!/^[a-z][a-z0-9+.-]*:\/\//.test(value)) {
    value = 'https://' + value;
  }

  let url;
  try {
    url = new URL(value);
  } catch (error) {
    return null;
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return null;
  }

  const hostname = url.hostname.replace(/\.$/, '');
  if (!hostname || hostname.indexOf('*') !== -1) {
    return null;
  }

  return hostname;
}

function originsForDomain(domain) {
  const origins = ['*://' + domain + '/*'];
  if (!isIpAddress(domain) && domain.indexOf(':') === -1) {
    origins.push('*://*.' + domain + '/*');
  }
  return origins;
}

function hostMatchesDomain(hostname, domain) {
  if (!hostname || !domain) {
    return false;
  }

  const host = hostname.replace(/\.$/, '').toLowerCase();
  return host === domain || host.endsWith('.' + domain);
}

function isBuiltInDomain(domain) {
  return BUILTIN_DOMAINS.some((builtin) => hostMatchesDomain(domain, builtin));
}

function isIpAddress(hostname) {
  return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname);
}

function normalizeCustomSite(entry) {
  if (typeof entry === 'string') {
    const domain = normalizeDomain(entry) || entry;
    return domain ? {
      domain: domain,
      keepAlive: false,
      blockFullscreenChange: false
    } : null;
  }

  if (!entry || typeof entry.domain !== 'string') {
    return null;
  }

  const domain = normalizeDomain(entry.domain) || entry.domain;
  if (!domain) {
    return null;
  }

  return {
    domain: domain,
    keepAlive: Boolean(entry.keepAlive),
    blockFullscreenChange: Boolean(entry.blockFullscreenChange)
  };
}

function readCustomSites(result) {
  const source = Array.isArray(result && result.customSites)
    ? result.customSites
    : (result && result.customDomains) || [];
  const sites = [];
  const seen = [];

  source.forEach((entry) => {
    const site = normalizeCustomSite(entry);
    if (site && seen.indexOf(site.domain) === -1) {
      seen.push(site.domain);
      sites.push(site);
    }
  });

  return sites;
}

function findCustomSite(sites, hostname) {
  if (!Array.isArray(sites) || !hostname) {
    return null;
  }

  for (let i = 0; i < sites.length; i++) {
    if (hostMatchesDomain(hostname, sites[i].domain)) {
      return sites[i];
    }
  }

  return null;
}
