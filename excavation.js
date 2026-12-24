'use strict';

mountDesktop(startExcavation);

function startExcavation() {
  const main = document.querySelector('main');
  const page = main.querySelector('.layout');
  const hero = page.querySelector('.service-hero');
  const quarry = hero.querySelector('.quarry-photo');
  const dock = hero.querySelector('.service-dock');
  const photos = Array.from(page.querySelectorAll('.service-photo'), frame => ({
    frame, image: frame.querySelector('img')
  }));
  const header = document.querySelector('header');
  const loader = document.querySelector('.preloader');
  header.inert = main.inert = true;
  const heroReady = Promise.allSettled([
    quarry.decode(),
    header.querySelector('.brand img').decode(),
    document.fonts.load('400 16px Aeonik'),
    document.fonts.load('500 16px Aeonik')
  ]);
  const updateHeader = createHeader(header);
  const scrolling = createScroll(updateScroll, loader);
  for (const link of document.querySelectorAll('[data-service-top]')) {
    link.addEventListener('click', event => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      if (scrolling.instance) scrolling.instance.scrollTo(0);
      else window.scrollTo(0, 0);
    });
  }
  let scale, heroHeight;
  const {prepare, finishAll} = createReveals(() => scale);
  const showText = prepare(page.querySelectorAll(
    'h1, .service-summary p, h2, .service-figure > *, .service-details p, .stages-intro'
  ));
  initStages(page.querySelector('.stage-list'));
  for (const {frame, image} of photos) setupPhotoReveal(frame, [image]);

  function updateScroll() {
    if (!desktop.matches) return;
    updateHeader();
    const y = Math.max(0, scrollY);
    // Offset only the part of the hero still below the viewport. Once its
    // bottom enters the window the dock travels with the section.
    dock.style.translate = '0 ' + Math.min(0, (y + innerHeight - heroHeight) / scale) + 'px';
    if (reduced.matches) return;
    quarry.style.translate = '0 ' + Math.min(y, heroHeight) * .18 / scale + 'px';
    for (const {image, top, height, from, travel} of photos) {
      const progress = clamp((y + innerHeight - top) / (innerHeight + height));
      image.style.translate = '0 ' + (from + progress * travel) + 'px';
    }
  }

  function layout() {
    if (!desktop.matches) return;
    finishAll();
    scale = document.documentElement.clientWidth / 1920;
    document.documentElement.style.setProperty('--scale', scale);
    heroHeight = hero.getBoundingClientRect().height;
    main.style.height = Math.ceil(page.getBoundingClientRect().height) + 'px';
    main.style.setProperty('--about-top', heroHeight + 'px');
    // Measure the extra space after scaling, excluding any previous translation.
    for (const photo of photos) {
      const {frame, image} = photo;
      image.style.translate = 'none';
      const box = frame.getBoundingClientRect();
      const bounds = image.getBoundingClientRect();
      photo.top = box.top + scrollY;
      photo.height = box.height;
      photo.from = (box.bottom - bounds.bottom) / scale;
      photo.travel = (bounds.height - box.height) / scale;
    }
    if (reduced.matches) quarry.style.translate = 'none';
    updateScroll();
    scrolling.instance?.resize();
  }

  layout();
  window.addEventListener('resize', layout);
  reduced.addEventListener('change', layout);
  playIntro(loader, heroReady, showText, layout)
    .catch(showText)
    .finally(() => {
      loader.remove();
      header.inert = main.inert = false;
      scrolling.configure();
    });
}
