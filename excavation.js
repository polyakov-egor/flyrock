'use strict';

mountDesktop(startExcavation);

function startExcavation() {
  const main = document.querySelector('main');
  const page = main.querySelector('.layout');
  const hero = page.querySelector('.service-hero');
  const quarry = hero.querySelector('.quarry-photo');
  const dock = hero.querySelector('.service-dock');
  const photos = Array.from(page.querySelectorAll('.service-photos .service-photo'), frame => ({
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
    'h1, .service-summary p, h2, .service-figure > *, .service-details p, .stages-intro, .tech-summary p'
  ));
  initStages(page.querySelector('.stage-list'));
  initTechGallery(page.querySelector('.tech-gallery'));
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

function initTechGallery(gallery) {
  const buttons = [...gallery.querySelectorAll('button')];
  const slides = [...gallery.querySelectorAll('.tech-slide')];
  const images = slides.map(slide => slide.querySelector('img'));
  setupPhotoReveal(slides[0], [images[0]]);
  let active = 0, request = 0, visible = false, timer;

  function updatePlayback() {
    if (!timer) return;
    if (visible && !document.hidden && !reduced.matches) timer.play();
    else timer.pause();
  }

  function restart() {
    timer?.cancel();
    const next = (active + 1) % images.length;
    images[next].loading = 'eager';
    const progress = buttons[active].querySelector('.tech-progress');
    timer = progress.animate({transform: ['scaleY(0)', 'scaleY(1)']}, {
      duration: 5000, fill: 'forwards'
    });
    timer.onfinish = () => select(next);
    updatePlayback();
  }

  function display(index) {
    const previous = slides[active];
    const current = slides[index];
    for (const [i, slide] of slides.entries()) {
      slide.getAnimations({subtree: true}).forEach(animation => animation.cancel());
      slide.hidden = i !== index;
      buttons[i].setAttribute('aria-pressed', String(i === index));
    }
    active = index;
    if (reduced.matches) return;

    previous.hidden = false;
    const timing = {duration: 950, easing: 'cubic-bezier(.76,0,.2,1)'};
    previous.animate({filter: ['brightness(1)', 'brightness(.8)']}, timing);
    images[index].animate({transform: ['scale(1.09)', 'scale(1)']}, timing);
    // Sweep the preloader's leading edge across the photo, independent of zoom.
    const mask = x => `polygon(0 0, ${x} 0, calc(${x} + var(--step)) 37%,
      calc(${x} + var(--step)) 47.6%, calc(${x} + var(--tip)) 47.6%, ${x} 100%, 0 100%)`;
    const reveal = current.animate({
      clipPath: [mask('calc(-1 * var(--tip))'), mask('100%')], zIndex: [1, 1]
    }, {...timing, fill: 'forwards'});
    reveal.onfinish = () => {
      previous.hidden = true;
      reveal.cancel();
    };
  }

  async function select(index) {
    const id = ++request;
    if (timer) {
      timer.onfinish = null;
      timer.pause();
    }
    const image = images[index];
    image.loading = 'eager';
    // Keep the previous photo visible until the most recent selection is ready.
    await image.decode().catch(() => {});
    if (id !== request) return;
    if (index !== active && image.naturalWidth) display(index);
    restart();
  }

  buttons.forEach((button, index) => {
    button.addEventListener('click', () => select(index));
  });
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.intersectionRatio >= .15;
    if (visible && !request) select(active);
    else updatePlayback();
  }, {threshold: .15});
  observer.observe(gallery);
  document.addEventListener('visibilitychange', updatePlayback);
  reduced.addEventListener('change', updatePlayback);
}
