'use strict';

history.scrollRestoration = 'manual';
mountDesktop(startDemo);

function startDemo() {
  const main = document.querySelector('main');
  const header = document.querySelector('header');
  const page = main.querySelector('.layout');
  const about = document.getElementById('about');
  const services = document.getElementById('services');
  const hero = page.querySelector('.hero');
  const heroPhoto = hero.querySelector('.hero-photo');
  const heroProjects = page.querySelector('.hero-projects');
  const heroStop = 150; // Shared viewport-pixel inset for the rule and the released CTA.
  const loader = document.querySelector('.preloader');
  header.inert = main.inert = true;
  const heroReady = Promise.allSettled([
    heroPhoto.decode(),
    header.querySelector('.brand img').decode(),
    document.fonts.load('400 16px Aeonik'),
    document.fonts.load('500 16px Aeonik')
  ]);
  const fleet = document.getElementById('fleet');
  const geography = document.getElementById('geography');
  const quarry = geography.querySelector('.geography-photo');
  const intro = geography.querySelector('.geography-copy');
  const region = geography.querySelector('.region-card');
  const radius = region.querySelector('.map-radius');
  const mobile = matchMedia('(max-width: 760px)');
  const canvas = services.querySelector('canvas');
  // Leave the visible canvas unbound so it can be transferred to a worker.
  const canDraw = !!document.createElement('canvas').getContext?.('2d');

  const updateHeader = createHeader(header);
  let scale, heroRow, aboutTop, aboutHeight, servicesTop, servicesHeight, servicesWidth;
  const rocks = about.querySelector('.rocks');
  const terrain = page.querySelector('.footer-terrain');
  // Compile during idle time after the hero assets, even on a direct jump to the footer.
  heroReady.then(() => {
    const prepareTerrain = () => import('./vendor/topography.js?v=light75')
      .then(({mountTerrain}) => mountTerrain(terrain));
    if (window.requestIdleCallback) requestIdleCallback(prepareTerrain, {timeout: 1000});
    else setTimeout(prepareTerrain, 0);
  });
  heroReady.then(() => Promise.allSettled(
    Array.from(geography.querySelectorAll('img'), image => image.decode())
  ));
  let geographyTop, geographyHeight, pinStart, pinTravel;
  function positionGeography() {
    // The entire page is scaled, so limit the pinned column in design coordinates.
    const travel = Math.max(0, Math.min(pinTravel, (scrollY - pinStart) / scale));
    intro.style.translate = '0 ' + travel + 'px';
    // Keep moving past the first sight of the footer, until the quarry leaves the viewport.
    const end = geographyTop + geographyHeight;
    const anchor = Math.max(geographyTop, end - innerHeight);
    const shift = (Math.min(Math.max(scrollY, geographyTop - innerHeight), end) - anchor) * .5 / scale;
    quarry.style.translate = reduced.matches ? 'none' : '0 ' + shift + 'px';
  }
  function positionHero() {
    // Pin to the viewport until the button reaches its stop inside the hero.
    const gap = aboutTop - heroStop - (Math.max(0, scrollY) + heroRow);
    heroProjects.style.translate = '0 ' + Math.min(0, -gap / scale) + 'px';
    if (reduced.matches) {
      heroPhoto.style.removeProperty('translate');
      return;
    }
    // The layout is scaled as a whole. Convert viewport pixels back to artwork units.
    const offset = Math.min(aboutTop, Math.max(0, scrollY)) * .5 / scale;
    heroPhoto.style.translate = '0 ' + offset + 'px';
  }
  function positionRocks() {
    if (reduced.matches) return;
    const localY = scrollY - aboutTop;
    if (localY >= -innerHeight && localY <= aboutHeight) {
      rocks.style.setProperty('--travel', -Math.min(1, Math.max(-1, localY / aboutHeight)));
    }
  }
  function followPointer(section, layer) {
    function drift(x, y) {
      layer.style.setProperty('--mx', x);
      layer.style.setProperty('--my', y);
    }
    const settle = () => drift(0, 0);
    section.addEventListener('pointermove', event => {
      if (event.pointerType !== 'mouse' || reduced.matches) return;
      drift(2 * event.clientX / innerWidth - 1, 2 * event.clientY / innerHeight - 1);
    });
    section.addEventListener('pointerleave', settle);
    window.addEventListener('blur', settle);
    reduced.addEventListener('change', settle);
  }
  followPointer(about, rocks);

  function layout() {
    if (!desktop.matches) return;
    const width = document.documentElement.clientWidth;
    scale = mobile.matches ? 1 : width / 1920;
    document.documentElement.style.setProperty('--scale', scale);
    // Keep the description, arrow and pinned CTA on the same baseline.
    const heroInset = innerHeight * 0.04;
    heroRow = innerHeight - heroInset;
    hero.style.setProperty('--hero-row', heroRow / scale + 'px');
    hero.style.setProperty('--hero-stop', heroStop / scale + 'px');
    main.style.height = Math.ceil(page.getBoundingClientRect().height) + 'px';
    const bounds = about.getBoundingClientRect();
    aboutTop = bounds.top + scrollY;
    aboutHeight = bounds.height;
    const serviceBounds = services.getBoundingClientRect();
    servicesTop = serviceBounds.top + scrollY;
    servicesHeight = serviceBounds.height;
    servicesWidth = serviceBounds.width;
    const fleetBounds = fleet.getBoundingClientRect();
    main.style.setProperty('--about-top', aboutTop + 'px');
    main.style.setProperty('--about-height', aboutHeight + 'px');
    main.style.setProperty('--fleet-top', fleetBounds.top + scrollY + 'px');
    main.style.setProperty('--fleet-height', fleetBounds.height + 'px');
    const geoBounds = geography.getBoundingClientRect();
    geographyTop = geoBounds.top + scrollY;
    geographyHeight = geoBounds.height;
    const pinY = Math.min(intro.offsetTop, Math.max(100, (innerHeight / scale - intro.offsetHeight) / 2));
    pinStart = geographyTop + (intro.offsetTop - pinY) * scale;
    // Preserve the 80 px gap on screen even though the entire layout is scaled.
    pinTravel = region.offsetTop + region.offsetHeight - intro.offsetTop - intro.offsetHeight - 80 / scale;
    updateHeader();
    positionRocks();
    positionHero();
    positionGeography();
  }
  layout();
  function updateScroll() {
    if (!desktop.matches) return;
    updateHeader();
    positionRocks();
    positionHero();
    positionGeography();
  }

  const scrolling = createScroll(updateScroll, loader);

  // All machines share one three-quarter view and the same pointer offsets.
  const view = serviceView;
  const entrance = serviceEntrance;

  // Keep the original text in flow for wrapping, selection and screen readers.
  // Only the temporary, clipped letters move.
  const serviceTitle = services.querySelector('h2');
  const serviceCopies = services.querySelectorAll('.service-copy');
  const {prepare, observer, reveal, finishReveal, finishAll} = createReveals(() => scale);
  // Reveal only original labels, leaving the rolling hover copies untouched.
  const copy = page.querySelectorAll(`
    h1, h2, .hero-copy p, .note p, .service-copy:not([hidden]) p,
    .geography-copy p, .region-card h3, .region-result p, .project-count,
    .footer-intro p, .footer-label, .footer-contacts p,
    .footer-bottom > p, .footer-credit > span:first-child,
    .footer .button-roll:not(.arrow-roll) > span:first-child
  `);
  const mapObserver = new IntersectionObserver(([entry]) => {
    if (entry.intersectionRatio < .15) return;
    radius.classList.add('is-visible');
    mapObserver.disconnect();
  }, {threshold: .15});
  mapObserver.observe(region.querySelector('.region-map'));
  const showText = prepare(copy);
  playIntro(loader, heroReady, showText)
    .catch(showText)
    .finally(() => {
      loader.remove();
      header.inert = main.inert = false;
      scrolling.configure();
      const section = document.getElementById(location.hash.slice(1));
      if (section && page.contains(section)) {
        window.scrollTo(0, section.getBoundingClientRect().top + scrollY);
        updateScroll();
      }
    });

  const stats = about.querySelector('.stats');
  const slides = [...stats.children];
  const meter = about.querySelector('.progress');
  const fill = meter.firstElementChild.animate(
    [{transform: 'scaleX(0)'}, {transform: 'scaleX(1)'}],
    {duration: 5000, fill: 'both'}
  );
  fill.pause();
  let slide = 0, visible = false, started = false, paused = false;

  function syncMeter() {
    const automatic = !paused && !reduced.matches;
    if (automatic && visible && !document.hidden) fill.play();
    else fill.pause();
    meter.disabled = reduced.matches;
    meter.setAttribute('aria-label', paused ? 'Продолжить смену показателей' : 'Приостановить смену показателей');
    stats.setAttribute('aria-live', automatic ? 'off' : 'polite');
  }
  function showStat(step) {
    const previous = slides[slide];
    // A quick second click can catch both the incoming and outgoing digits.
    for (const part of stats.querySelectorAll('.reveal-pending')) finishReveal(part);
    previous.setAttribute('aria-hidden', 'true');
    if (started) reveal(previous.querySelector('.number'));
    slide = (slide + step + slides.length) % slides.length;
    const current = slides[slide];
    current.removeAttribute('aria-hidden');
    for (const part of current.children) reveal(part);
    started = true;
    fill.currentTime = 0;
    syncMeter();
  }
  fill.onfinish = () => showStat(1);
  about.querySelectorAll('[data-step]').forEach(button => {
    button.addEventListener('click', () => showStat(Number(button.dataset.step)));
  });
  meter.addEventListener('click', () => {
    paused = !paused;
    syncMeter();
  });
  document.addEventListener('visibilitychange', syncMeter);
  reduced.addEventListener('change', () => {
    for (const part of slides[slide].children) finishReveal(part);
    syncMeter();
  });
  if (!reduced.matches) {
    for (const part of slides[0].children) part.classList.add('reveal-pending');
  }
  const statObserver = new IntersectionObserver(([entry]) => {
    visible = entry.intersectionRatio >= .2;
    if (visible && !started) showStat(0);
    else syncMeter();
  }, {threshold: .2});
  document.fonts.ready.then(() => statObserver.observe(stats));

  const equipment = canDraw && createEquipmentView(canvas);
  const machines = {
    rig: {
      title: 'Буровзрывные\nработы', alt: 'Буровая установка', still: 'rig.png'
    },
    excavator: {
      title: 'Экскавация\nгорной массы', alt: 'Гусеничный экскаватор', still: 'excavator.webp'
    },
    truck: {
      title: 'Транспортировка\nгорной массы', alt: 'Карьерный самосвал с поднятым кузовом',
      still: 'tipping-truck.webp'
    }
  };
  let active, frame, lastTime, yaw, pitch, targetYaw, targetPitch;
  let aimYaw, aimPitch;
  let entranceStart = null;
  function paint(t = 1, moving = false) {
    // Blend into the live pointer angle so moving the mouse never snaps the model.
    const blend = 1 - (1 - t) ** 3;
    const heading = entrance.angle * (1 - blend) + yaw * blend;
    const pose = active === machines.truck && yaw === 0 && pitch === 0
      ? Math.min(Math.round(t * entrance.steps), moving ? entrance.steps - 1 : entrance.steps)
      : undefined;
    equipment.render((view.yaw + heading) * radians, (view.pitch + pitch * blend) * radians, moving, pose);
  }
  function animate(now) {
    const dt = Math.max(0, Math.min(64, now - lastTime));
    lastTime = now;
    // Ease acceleration on the boom and the truck, with a shorter truck response.
    const smooth = active !== machines.rig;
    const response = active === machines.truck ? 52 : smooth ? 76 : 105;
    const k = 1 - Math.exp(-dt / response);
    aimYaw = smooth ? aimYaw + (targetYaw - aimYaw) * k : targetYaw;
    aimPitch = smooth ? aimPitch + (targetPitch - aimPitch) * k : targetPitch;
    yaw += (aimYaw - yaw) * k;
    pitch += (aimPitch - pitch) * k;
    const done = Math.abs(targetYaw - yaw) + Math.abs(targetPitch - pitch)
      + Math.abs(targetYaw - aimYaw) + Math.abs(targetPitch - aimPitch) < .025;
    if (done) {
      yaw = aimYaw = targetYaw;
      pitch = aimPitch = targetPitch;
    }
    const t = entranceStart === null ? 1
      : Math.min(1, Math.max(0, now - entranceStart) / entrance.duration);
    if (t === 1) entranceStart = null;
    const moving = !done || t < 1;
    paint(t, moving);
    frame = moving ? requestAnimationFrame(animate) : 0;
  }
  function turn(x, y) {
    if (!canDraw || reduced.matches) return;
    targetYaw = x * 85;
    targetPitch = y * 6;
    if (!frame) {
      lastTime = performance.now() - 8;
      frame = requestAnimationFrame(animate);
    }
  }
  function select(id) {
    const entering = active && active !== machines[id] && !reduced.matches;
    active = machines[id];
    cancelAnimationFrame(frame);
    entranceStart = null;
    frame = yaw = pitch = aimYaw = aimPitch = targetYaw = targetPitch = 0;
    main.classList.toggle('static', !canDraw);
    main.dataset.active = id;
    const changed = [];
    if (serviceTitle.textContent !== active.title) {
      if (entering) finishReveal(serviceTitle);
      serviceTitle.textContent = active.title;
      if (entering) {
        observer.unobserve(serviceTitle);
        changed.push(serviceTitle);
      }
    }
    for (const copy of serviceCopies) {
      const hide = copy.dataset.service !== id;
      if (copy.hidden === hide) continue;
      copy.hidden = hide;
      for (const paragraph of copy.children) {
        observer.unobserve(paragraph);
        if (hide) finishReveal(paragraph);
        else if (entering) changed.push(paragraph);
      }
    }
    for (const button of services.querySelectorAll('[data-machine]')) {
      button.setAttribute('aria-pressed', String(button.dataset.machine === id));
    }
    if (!canDraw) {
      const img = services.querySelector('.still img');
      img.src = 'assets/' + active.still;
      img.alt = active.alt;
    }
    if (canDraw) {
      equipment.select(id, active.alt);
      paint(entering ? 0 : 1, entering);
    }
    if (changed.length) reveal(...changed);
    if (canDraw && entering) {
      entranceStart = lastTime = performance.now();
      frame = requestAnimationFrame(animate);
    }
  }
  main.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    const {machine} = button.dataset;
    if (machine && active !== machines[machine]) select(machine);
  });
  initCards();

  function initCards() {
    const row = fleet.querySelector('.fleet-cards');
    setupPhotoReveal(row, row.querySelectorAll('.machine-image'), '0px 0px -10% 0px');

    // Keep the text at its natural size. Only the caption's transform animates.
    const sizes = new ResizeObserver(entries => {
      for (const {target, contentRect} of entries) {
        target.parentElement.style.setProperty('--detail-height', contentRect.height + 'px');
      }
    });
    row.querySelectorAll('.machine-description').forEach(el => sizes.observe(el));

    // Scrolling under a stationary mouse should not trigger zoom on every card.
    let timer;
    function settle() {
      clearTimeout(timer);
      timer = 0;
      row.classList.remove('scrolling');
    }
    function pauseHover() {
      if (!timer) row.classList.add('scrolling');
      clearTimeout(timer);
      timer = setTimeout(settle, 120);
    }
    const nearby = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        window.addEventListener('scroll', pauseHover, {passive: true});
      } else {
        window.removeEventListener('scroll', pauseHover);
        settle();
      }
    }, {rootMargin: '400px 0px'});
    nearby.observe(row);
  }

  header.querySelector('.brand').addEventListener('click', () => {
    window.location.reload();
  });
  document.addEventListener('click', event => {
    const button = event.target.closest('[data-jump]');
    if (!button) return;
    const target = document.getElementById(button.dataset.jump);
    const lenis = scrolling.instance;
    if (lenis) {
      lenis.scrollTo(target);
      return;
    }
    window.scrollTo({
      top: target.getBoundingClientRect().top + scrollY,
      behavior: reduced.matches ? 'instant' : 'smooth'
    });
  });
  const reset = () => turn(0, 0);
  services.addEventListener('pointermove', event => {
    if (event.pointerType === 'touch' || event.target.closest('.selector')) return;
    turn(2 * event.clientX / servicesWidth - 1,
         2 * (event.pageY - servicesTop) / servicesHeight - 1);
  });
  services.addEventListener('pointerleave', reset);
  window.addEventListener('blur', reset);
  function refresh() {
    if (!desktop.matches) return;
    finishAll();
    layout();
    // Keep anchor targets in sync before Lenis' debounced resize runs.
    scrolling.instance?.resize();
    select(main.dataset.active || 'rig');
  }
  select('rig');
  reduced.addEventListener('change', refresh);
  window.addEventListener('resize', refresh);
  document.fonts.ready.then(layout);
}
