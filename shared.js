'use strict';

const desktop = matchMedia('(min-width: 1280px)');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const clamp = x => Math.max(0, Math.min(1, x));

function mountDesktop(start) {
  function mount() {
    requestDemoAccess(() => {
      const template = document.getElementById('desktop-demo');
      template.replaceWith(template.content);
      setupButtons();
      start();
    });
  }
  if (desktop.matches) mount();
  else desktop.addEventListener('change', mount, {once: true});
}

function animateCurtain(curtain, opening) {
  const shade = document.createElement('div');
  shade.className = 'page-shade';
  curtain.before(shade);
  const duration = opening ? 520 : 650;
  const timing = {duration, easing: 'cubic-bezier(.76,0,.2,1)', fill: 'both'};
  const positions = opening
    ? ['translateX(0)', 'translateX(var(--travel))']
    : ['translateX(calc(-1 * var(--travel)))', 'translateX(0)'];
  const wipe = curtain.animate({transform: positions}, timing);
  shade.animate({opacity: opening ? [1, 0] : [0, 1]}, timing);
  return {wipe, shade, duration};
}

async function playIntro(loader, heroReady, showText, beforeReveal) {
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const logo = loader.querySelector('.preloader-logo');
  const name = logo.querySelector('.preloader-mask img');
  const assets = Promise.race([heroReady, wait(8000)]);
  if (!reduced.matches) {
    const artwork = Promise.allSettled([...logo.querySelectorAll('img')].map(img => img.decode()));
    await Promise.race([artwork, wait(1500)]);
    // The mask travels with the mark. Double the travel inside it for equal
    // and opposite movement of the two parts relative to the viewport.
    const timing = {delay: 160, duration: 490, endDelay: 130, easing: 'cubic-bezier(.65,0,.2,1)', fill: 'forwards'};
    const slide = part => part.animate([{transform: 'translateX(0)'}], timing).finished;
    await Promise.allSettled([slide(logo), slide(name)]);
  }
  await assets;
  beforeReveal?.();
  if (reduced.matches) {
    showText();
    return;
  }
  const {wipe, shade, duration} = animateCurtain(loader, true);
  try {
    // Start counting from the first rendered frame, even on a cold load.
    await wipe.ready;
    await wait(duration * .55);
    showText();
    await wipe.finished;
  } finally {
    shade.remove();
  }
}

function setupPageCurtain(loader, getScroll) {
  let leaving = false;
  document.addEventListener('click', async event => {
    const link = event.target.closest('a[href]');
    if (!link || link.target || link.hasAttribute('download') ||
        event.defaultPrevented || event.button !== 0 || event.metaKey ||
        event.ctrlKey || event.shiftKey || event.altKey ||
        !desktop.matches || reduced.matches || loader.isConnected) return;

    const url = new URL(link.href);
    if (url.origin !== location.origin || url.pathname === location.pathname ||
        !['http:', 'https:', 'file:'].includes(url.protocol)) return;
    event.preventDefault();
    if (leaving) return;
    leaving = true;

    // A clean copy matches the first frame of the destination preloader.
    const curtain = loader.cloneNode(true);
    getScroll()?.stop();
    document.body.append(curtain);
    const {wipe, shade} = animateCurtain(curtain, false);

    // Restore the page on Back, or if the navigation gets cancelled.
    let fallback;
    function restore() {
      clearTimeout(fallback);
      window.removeEventListener('pageshow', restore);
      shade.remove();
      curtain.remove();
      getScroll()?.start();
      leaving = false;
    }
    await wipe.finished;
    window.addEventListener('pageshow', restore);
    fallback = setTimeout(restore, 12000);
    location.assign(url.href);
  });
}


// Decode ahead of the viewport. Only uncover a group once both conditions are met.
function setupPhotoReveal(group, images, rootMargin = '0px') {
  const lastFrame = images[images.length - 1].parentElement;
  function release(event) {
    if (event.target !== lastFrame || event.pseudoElement !== '::before') return;
    group.classList.remove('preparing');
    lastFrame.removeEventListener('transitionend', release);
    lastFrame.removeEventListener('transitioncancel', release);
  }
  const prepare = new IntersectionObserver(entries => {
    if (!entries.some(entry => entry.isIntersecting)) return;
    prepare.disconnect();
    if (!reduced.matches) {
      group.classList.add('preparing');
      lastFrame.addEventListener('transitionend', release);
      lastFrame.addEventListener('transitioncancel', release);
    }
    Promise.allSettled(Array.from(images, image => image.decode()))
      .then(() => group.classList.add('loaded'));
  }, {rootMargin: '0px 0px 2200px'});
  const visibility = new IntersectionObserver(entries => {
    if (!entries.some(entry => entry.isIntersecting)) return;
    visibility.disconnect();
    group.classList.add('in-view');
  }, {rootMargin});
  prepare.observe(group);
  visibility.observe(group);
}

function setupButtons() {
  // Keep the label in the markup as the single source for both frames.
  for (const button of document.querySelectorAll('.nav-link, .footer-link, .pill, .disc, .more, .selector > *')) {
    for (const node of [...button.childNodes]) {
      const isText = node.nodeType === Node.TEXT_NODE && node.textContent.trim();
      const isArrow = node.nodeName === 'IMG' && !button.hasAttribute('data-machine');
      if (!isText && !isArrow) continue;
      const mask = document.createElement('span');
      mask.className = isArrow ? 'button-roll arrow-roll' : 'button-roll';
      node.replaceWith(mask);
      const original = document.createElement('span');
      original.append(node);
      const copy = original.cloneNode(true);
      copy.setAttribute('aria-hidden', 'true');
      mask.append(original, copy);
    }
  }
}

function createHeader(header) {
  let lastY = scrollY;
  function updateHeader() {
    const y = Math.max(0, scrollY);
    // Keep the current opacity while the header slides out.
    if (y > lastY) {
      header.classList.add('is-hidden');
    } else if (y < lastY || !y || !header.classList.contains('is-hidden')) {
      header.classList.remove('is-hidden');
      const fade = clamp(y / 240);
      header.style.setProperty('--backdrop-opacity', fade * fade * (3 - 2 * fade));
    }
    lastY = y;
  }
  return updateHeader;
}

function createScroll(updateScroll, loader) {
  // Keep the header and parallax on the same frame as the scroll position.
  let lenis;
  function configureScroll() {
    lenis?.destroy();
    lenis = null;
    window.removeEventListener('scroll', updateScroll);
    if (!desktop.matches || loader?.isConnected) return;
    if (reduced.matches || !window.Lenis) {
      window.addEventListener('scroll', updateScroll, {passive: true});
    } else {
      lenis = new window.Lenis({
        autoRaf: true,
        lerp: .1,
        smoothKeyboard: true
      });
      lenis.on('scroll', updateScroll);
    }
  }
  desktop.addEventListener('change', configureScroll);
  reduced.addEventListener('change', configureScroll);
  setupPageCurtain(loader, () => lenis);
  return {
    configure: configureScroll,
    get instance() { return lenis; }
  };
}

function createReveals(getScale) {
  const reveals = new Map();
  function finishReveal(element) {
    clearTimeout(reveals.get(element));
    reveals.delete(element);
    element.querySelectorAll('.letter-mask').forEach(mask => mask.remove());
    element.classList.remove('reveal-pending');
  }
  function reveal(...elements) {
    if (reduced.matches) return;
    // Measure the whole service in a single layout pass before adding masks.
    for (const element of elements) element.classList.add('reveal-pending');
    const masks = elements.map(measureReveal);
    for (const {element, letters, delay} of masks) {
      element.append(letters);
      reveals.set(element, setTimeout(() => finishReveal(element), 790 + delay));
    }
  }
  function measureReveal(element) {
    const scale = getScale();
    const origin = element.getBoundingClientRect();
    const range = document.createRange();
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const letters = document.createDocumentFragment();
    let index = 0, delay = 0;
    // Keep the stagger based on character count, but share a mask per word
    // when several footer labels or long descriptions enter together.
    const byWord = element.matches('.service-copy p, .fleet h2') || !!element.closest('.footer');
    const stagger = element.classList.contains('number')
      ? 60
      : Math.min(12, 470 / element.textContent.trim().length);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const {color, fontWeight} = getComputedStyle(node.parentElement);
      for (const match of node.data.matchAll(byWord ? /[^\s-]+-?/gu : /\S/gu)) {
        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        const rect = range.getBoundingClientRect();
        if (!rect.width) continue;
        const mask = document.createElement('i');
        mask.className = 'letter-mask';
        mask.setAttribute('aria-hidden', 'true');
        mask.dataset.letter = match[0];
        mask.style.color = color;
        mask.style.fontWeight = fontWeight;
        mask.style.left = (rect.left - origin.left) / scale + 'px';
        mask.style.top = (rect.top - origin.top) / scale + 'px';
        delay = index * stagger;
        index += match[0].length;
        mask.style.setProperty('--delay', delay + 'ms');
        letters.append(mask);
      }
    }
    return {element, letters, delay};
  }
  function onEnter(entries, source) {
    const entering = [];
    for (const {target, isIntersecting} of entries) {
      if (!isIntersecting) continue;
      source.unobserve(target);
      if (target.classList.contains('reveal-pending')) entering.push(target);
    }
    if (entering.length) reveal(...entering);
  }
  const observer = new IntersectionObserver(onEnter, {rootMargin: '0px 0px -6% 0px'});
  // The final row cannot scroll past the usual reveal threshold on tall screens.
  const bottomObserver = new IntersectionObserver(onEnter);
  function prepare(copy) {
    if (!reduced.matches) for (const element of copy) element.classList.add('reveal-pending');
    reduced.addEventListener('change', () => {
      observer.disconnect();
      bottomObserver.disconnect();
      copy.forEach(finishReveal);
    });
    return () => {
      if (reduced.matches) return;
      for (const element of copy) {
        (element.closest('.footer-bottom') ? bottomObserver : observer).observe(element);
      }
    };
  }
  function finishAll() {
    for (const element of reveals.keys()) finishReveal(element);
  }
  return {prepare, observer, reveal, finishReveal, finishAll};
}
