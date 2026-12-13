// Zeigt, wie Links auf die Schwammhirn-Seiten bei verschiedenen Plattformen aussehen.
// Die Vorschauen kommen aus @automattic/social-previews (WordPress/Jetpack), die Daten aus den Meta-Tags in web/*.html.
import '@automattic/social-previews/style.css';

import {
  BlueskyPostPreview,
  FacebookLinkPreview,
  GoogleSearchPreview,
  LinkedInLinkPreview,
  MastodonLinkPreview,
} from '@automattic/social-previews';
import { createElement as h, Fragment } from 'react';
import { createRoot } from 'react-dom/client';

const SITE = 'https://schwammhirn.c3fl.de';
const PAGES = ['index.html', 'code.html', 'bon.html'];

const sources = import.meta.glob('../../web/*.html', { query: '?raw', import: 'default', eager: true });

const readMeta = (html) => {
  const document = new DOMParser().parseFromString(html, 'text/html');
  const get = (selector) => document.querySelector(selector)?.getAttribute('content') ?? '';
  const image = get('meta[property="og:image"]');
  return {
    title: get('meta[property="og:title"]') || document.title,
    description: get('meta[property="og:description"]') || get('meta[name="description"]'),
    url: get('meta[property="og:url"]') || SITE,
    siteName: get('meta[property="og:site_name"]'),
    // Bild lokal laden, solange es noch nicht deployt ist.
    image: image.startsWith(SITE) ? image.slice(SITE.length) : image,
  };
};

const user = { displayName: 'Chaos Computer Club Flensburg e. V.', avatarUrl: '/favicon.svg' };
const text = 'Schaut mal, unser neues Badge!';

const platforms = [
  ['Google', (m) => h(GoogleSearchPreview, { ...m, siteTitle: m.siteName, siteIcon: '/favicon.svg' })],
  ['Mastodon', (m) => h(MastodonLinkPreview, { ...m, customText: text, user: { ...user, address: '@c3fl@chaos.social' } })],
  ['Bluesky', (m) => h(BlueskyPostPreview, { ...m, customText: text, user: { ...user, address: 'c3fl.de' } })],
  ['LinkedIn', (m) => h(LinkedInLinkPreview, { ...m, name: user.displayName, profileImage: user.avatarUrl })],
  ['Facebook', (m) => h(FacebookLinkPreview, { ...m, customText: text, user })],
];

const page = (file) => {
  const meta = readMeta(sources[`../../web/${file}`]);
  return h(
    Fragment,
    { key: file },
    h('h2', null, `${file} → ${meta.url}`),
    h(
      'div',
      { className: 'grid' },
      platforms.map(([name, render]) =>
        h('section', { key: name, className: 'platform' }, h('h3', null, name), render(meta)),
      ),
    ),
  );
};

createRoot(document.getElementById('root')).render(
  h(Fragment, null, h('h1', null, 'Link-Vorschau'), PAGES.map(page)),
);
