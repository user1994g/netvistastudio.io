'use strict';

// Authored content/accessibility contracts only. Browser QA checks actual layout.
// No palette, typography choice or decorative copy is treated as a test oracle.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const css = fs.readFileSync(path.join(root, 'fibre-concept/assets/fibre.css'), 'utf8');
const js = fs.readFileSync(path.join(root, 'fibre-concept/assets/fibre.js'), 'utf8');

for (const [filename, audience, expected] of [
  ['fibre-concept/index.html', 'Home', new Map([['500', '25'], ['1000', '35'], ['2000', '49'], ['5000', '65'], ['8000', '85'], ['10000', '99']])],
  ['fibre-concept/high-speed/index.html', 'Business', new Map([['12000', '109'], ['15000', '129'], ['20000', '149']])]
]) {
const html = fs.readFileSync(path.join(root, filename), 'utf8');

function attrs(tag) {
  return Object.fromEntries([...tag.matchAll(/([^\s=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)]
    .map(match => [match[1].toLowerCase(), match[2] ?? match[3] ?? match[4] ?? '']));
}
function tagForId(id) {
  const tag = html.match(new RegExp(`<[^>]+\\bid=["']${id}["'][^>]*>`))?.[0];
  assert.ok(tag, `Missing #${id}`);
  return attrs(tag);
}
function text(fragment) {
  return fragment.replace(/<[^>]+>/g, ' ').replace(/&(?:nbsp|#160);/g, ' ').replace(/\s+/g, ' ').trim();
}
function section(id) {
  const fragment = html.match(new RegExp(`<section\\b[^>]*\\bid=["']${id}["'][^>]*>[\\s\\S]*?<\\/section>`))?.[0];
  assert.ok(fragment, `Missing section #${id}`);
  return fragment;
}

const gate = tagForId('concept-gate');
assert.equal(gate.role, 'dialog');
assert.equal(gate['aria-modal'], 'true');
assert.equal(Object.hasOwn(gate, 'hidden'), false, 'The warning is visible before JavaScript');
assert.match(text(section('concept-gate')), /not\s+a real ISP/i, 'The initial warning states this is not an ISP');
assert.match(text(section('concept-gate')), /prices?.{0,40}(?:made up|illustrative|examples|fictional)/i, 'The warning identifies the prices as fictional');
const page = tagForId('site-content');
assert.ok(Object.hasOwn(page, 'hidden') && Object.hasOwn(page, 'inert'), 'The concept is initially hidden and inert');
assert.ok(Object.hasOwn(tagForId('enter-concept'), 'disabled'), 'Acknowledgement stays disabled until the controller initializes');
assert.match(html, /<noscript\b/i, 'There is a usable no-JavaScript explanation');

assert.match(html, /<title>[^<]*NetVista Fibre[^<]*<\/title>/i);
const planSection = section('plans');
const disclosure = text(planSection);
assert.match(planSection, new RegExp(`<h2\\b[^>]*>\\s*${audience}\\b`, 'i'), 'The plan heading identifies its audience');
assert.match(disclosure, /(?:over|above) 10 Gig.{0,30}business[- ]only/i, 'Tiers above 10 Gig are Business only');
assert.match(disclosure, /fictional|concept|design examples/i, 'The plans are clearly fictional');
assert.match(disclosure, /not for sale|not available|unavailable/i, 'Plans are not available to order');
if (audience === 'Home') assert.match(disclosure, /same speed up and down|symmetr(?:ic|ical)/i);
const plans = [...planSection.matchAll(/<article\b[^>]*>[\s\S]*?<\/article>/g)]
  .map(match => match[0]).filter(fragment => /\bdata-plan-speed=/.test(fragment));
assert.equal(plans.length, expected.size, `${filename}: exactly the requested fictional plan cards`);
const seen = new Set();
for (const card of plans) {
  const button = card.match(/<button\b[^>]*\bdata-plan-speed=[^>]*>/)?.[0];
  assert.ok(button, 'Each plan has a preview button, not checkout');
  const plan = attrs(button);
  const speed = plan['data-plan-speed'];
  assert.ok(expected.has(speed) && !seen.has(speed), `Unexpected or duplicate tier ${speed}`);
  seen.add(speed);
  assert.equal(plan['data-plan-id'], speed);
  assert.equal(plan.type, 'button');
  assert.equal(plan['aria-controls'], 'play', 'A plan preview targets only the local speed comparison');
  const copy = text(card);
  const label = speed === '500' ? '500 Mbps' : `${Number(speed) / 1000} Gig`;
  assert.match(plan['aria-label'] || '', new RegExp(`^(try|compare|preview) ${label} ${audience} plan$`, 'i'), 'The button names the correct plan and action');
  assert.ok(copy.includes(label), `The ${speed} tier displays ${label}`);
  const seconds = Math.ceil(80000 / Number(speed));
  const estimate = (seconds >= 60 ? Math.floor(seconds / 60) + ' min ' : '') + seconds % 60 + ' sec';
  assert.ok(copy.includes('10 GB transfer: ' + estimate), `The ${speed} comparison uses the calculator's 10 GB estimate`);
  assert.match(copy, new RegExp(`£\\s*${expected.get(speed)}(?!\\d)`), `The ${speed} tier keeps its example price`);
}
assert.deepEqual([...seen].sort((a, b) => Number(a) - Number(b)), [...expected.keys()]);
assert.equal(tagForId('selected-plan-status').role, 'status');

const network = text(section('network'));
assert.match(network, /50G\s*-?\s*PON/i);
assert.match(network, /shared.{0,80}(?:line|rate|fibre|network)/i, '50G PON is described as a shared network, not a per-home promise');
assert.match(network, /(?:not|isn[’']t).{0,100}(?:dedicated|guarantee|promised)/i, 'The shared line rate is not a dedicated speed guarantee');
assert.match(text(section('questions')), /(?:does not|do not|don[’']t).{0,80}(?:operate|own) a network/i, 'The FAQ explains NetVista does not operate a network');
assert.match(section('network'), /https:\/\/www\.itu\.int\//, 'The real technology explanation retains its primary reference');
assert.match(text(section('questions')), /does not place an order|no.{0,40}(?:orders|payments)|not.{0,40}(?:order|contract)/i, 'FAQ distinguishes the preview from an order');

const ids = [...html.matchAll(/\sid=["']([^"']+)["']/g)].map(match => match[1]);
assert.equal(ids.length, new Set(ids).size, 'IDs remain unique');
for (const match of html.matchAll(/\b(?:aria-labelledby|aria-describedby|aria-controls|for)=["']([^"']+)["']/g)) {
  for (const id of match[1].split(/\s+/)) assert.ok(ids.includes(id), `Broken accessible reference #${id}`);
}
assert.match(html, /<h1\b[^>]*\bid=["']page-title["']/i, 'The visible concept has its own primary heading');
assert.equal(tagForId('menu-toggle')['aria-controls'], 'primary-nav');
assert.equal(tagForId('menu-toggle')['aria-expanded'], 'false');
const menu = html.match(/<nav\b[^>]*id="primary-nav"[^>]*>([\s\S]*?)<\/nav>/i)?.[1] || '';
const studioHome = [...menu.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)]
  .find(link => text(link[2]) === 'NetVista Studio home');
assert.equal(studioHome && attrs(studioHome[1]).href, 'https://netvistastudio.com/', 'Menu returns to the main NetVista site');

const resources = new Set();
const allowedResources = new Set([
  './assets/fibre-icon.svg', './assets/fibre-loop.svg', './assets/fibre.css', './assets/fibre.js',
  './assets/city-of-london.jpg', './assets/optical-rack.jpg',
  audience === 'Home' ? './assets/terraces.jpg' : './assets/canary-wharf.jpg'
]);
for (const match of html.matchAll(/<(?:script|img|link)\b[^>]*>/g)) {
  const item = attrs(match[0]);
  const address = item.src || (['stylesheet', 'icon'].includes(item.rel) ? item.href : null);
  if (!address) continue;
  assert.ok(/^\.\.?\/assets\//.test(address), 'No new remote script, stylesheet or image dependency');
  const resource = address.split('?')[0].replace('../assets/', './assets/');
  assert.ok(allowedResources.has(resource), `Unexpected resource outside the existing local asset allowlist: ${resource}`);
  const assetPath = path.resolve(root, path.dirname(filename), address.split('?')[0]);
  assert.ok(fs.existsSync(assetPath) && fs.statSync(assetPath).isFile(), `Declared local asset exists: ${resource}`);
  resources.add(resource);
}
for (const resource of allowedResources) {
  assert.ok(resources.has(resource), `Required local site resource is retained: ${resource}`);
}
assert.equal([...html.matchAll(/<script\b/g)].length, 1, 'Only the existing local controller script is loaded');
assert.ok(!/<form\b|\son[a-z]+\s*=/i.test(html), 'No checkout/form or inline event handler is introduced');
assert.ok(!/clarity\.ms|googletagmanager|googlesyndication|google-analytics|stripe\.com/i.test(html + css + js), 'No tracking or payment integration is added');
assert.ok(!/@import\b|url\(\s*["']?https?:/i.test(css), 'The redesign has no remote CSS dependencies');
const policyTag = [...html.matchAll(/<meta\b[^>]*>/g)].map(match => attrs(match[0]))
  .find(item => item['http-equiv']?.toLowerCase() === 'content-security-policy');
assert.ok(policyTag, 'The local page retains its CSP');
const directives = new Map(policyTag.content.split(';').map(value => value.trim().split(/\s+/)).filter(value => value[0]).map(([name, ...values]) => [name, values]));
for (const name of ['default-src', 'script-src', 'style-src', 'img-src']) assert.deepEqual(directives.get(name), ["'self'"], `${name} stays local-only`);
for (const name of ['connect-src', 'object-src', 'base-uri', 'form-action']) assert.deepEqual(directives.get(name), ["'none'"], `${name} remains disabled`);

assert.match(css, /:focus-visible\b/, 'Keyboard focus is explicitly styled');
assert.match(css, /@media\s*\([^)]*prefers-reduced-motion\s*:\s*reduce[^)]*\)/, 'Reduced-motion preferences remain supported');
assert.match(css, /scroll-behavior\s*:\s*auto\b/, 'Reduced-motion users can avoid animated page scrolling');
assert.match(css, /(?:animation|transition)\s*:\s*none\b/, 'Decorative motion can be disabled');
// The photographed hero must remain responsive without requiring a specific layout.
const smallScreenRules = [...css.matchAll(/@media\s*[^{}]*(?:max-width|width\s*<=?)[^{}]*\{((?:[^{}]|\{[^{}]*\})*)\}/gi)]
  .map(match => match[1]).join('\n');
assert.match(smallScreenRules, /\.hero\b[^{}]*\{/, 'The photographed hero adapts to small screens');
assert.match(smallScreenRules, /\.plan-grid\b[^{}]*\{[^{}]*grid-template-columns\s*:\s*(?:1fr\b|minmax\(\s*0\s*,\s*1fr\s*\)|repeat\(\s*1\s*,)/i, 'Plans have a single-column fallback');

console.log(`PASS: ${audience} tiers and example pricing, shared 50G PON caveat, mandatory notice, local-only resources, accessibility and responsive/reduced-motion authoring`);
}
