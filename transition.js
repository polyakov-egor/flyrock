'use strict';

// The native local preview is a separate colour study. The published page uses
// the same session and entrance screen as the main demo.
if (['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname) || location.protocol === 'file:') {
  startTransitions();
} else {
  requestDemoAccess(startTransitions);
}

function startTransitions() {
  const root = document.documentElement;
  root.classList.remove('demo-locked');
  const $ = selector => document.querySelector(selector);
  const toolbar = $('.toolbar');
  const stage = $('#stage');
  const geometry = $('#geometry');
  const outline = $('.outline');
  const boundary = $('#boundary');
  const teeth = $('#teeth');
  const hint = $('#scroll-hint');
  const settings = $('#settings');
  const hillTools = $('#hill-tools');
  const progressBar = $('#progress');
  const play = $('#play');
  const tune = $('#tune');
  const panel = $('#panel');
  const smooth = x => x * x * (3 - 2 * x);
  const unit = x => Math.max(0, Math.min(1, x));
  const number = new Intl.NumberFormat('ru-RU', {maximumFractionDigits: 2});

  const presets = {
    cascade: {distance: 720, columns: 9, stagger: 34, offset: .29},
    outward: {distance: 620, columns: 10, stagger: 28, offset: .16},
    inward: {distance: 880, columns: 8, stagger: 46, offset: .34},
    hill: {distance: 880},
    rows: {distance: 820, upper: 6, lower: 9, height: 100},
  };
  const defaults = {
    sample: {
      title: 'По образцу', start: 52, split: 42.44, step: 72,
      left:  {speed: 1, tilt: 100, wait: 0, smooth: 100, from: 0, to: 100},
      right: {speed: 1, tilt: 100, wait: 28, smooth: 100, from: 0, to: 100},
    },
    top: {
      title: 'Верхний переход', start: 82, split: 42.44, step: 155,
      left:  {speed: 1, tilt: 180, wait: 0, smooth: 100, from: 0, to: 100},
      right: {speed: 1, tilt: 40, wait: 60, smooth: 100, from: 0, to: 100},
    },
    bottom: {
      title: 'Нижний переход', start: 82, split: 42.45, step: 72,
      left:  {speed: .75, tilt: 98, wait: 60, smooth: 100, from: 14, to: 100},
      right: {speed: .7, tilt: 58, wait: 25, smooth: 100, from: 41, to: 100},
    },
  };
  const hills = structuredClone(defaults);
  let edge = 'sample';
  let mode = 'cascade';
  let width, height, distance, noseHeight;
  let columns = [];
  let frame = 0;
  let playback = 0;
  let pausedAt = null;
  let atEnd = false;

  function addRange(parent, target, key, label, min, max, step = 1, suffix = '%') {
    const field = document.createElement('label');
    const id = parent === settings ? key : parent.id.split('-')[0] + '-' + key;
    field.htmlFor = id;
    field.innerHTML = '<span>' + label + ' <output for="' + id + '"></output></span>';
    const input = document.createElement('input');
    const output = field.querySelector('output');
    Object.assign(input, {type: 'range', id, min, max, step, value: target[key]});
    const side = parent.id === 'left-controls' ? ' слева' : parent.id === 'right-controls' ? ' справа' : '';
    input.setAttribute('aria-label', label + side);
    const show = () => {
      output.value = number.format(target[key]) + suffix;
      input.setAttribute('aria-valuetext', output.value);
    };
    input.oninput = () => {
      stop();
      const p = currentProgress();
      // Keep each side's animation interval non-empty during a drag.
      let value = input.valueAsNumber;
      if (key === 'from') value = Math.min(value, target.to - 1);
      if (key === 'to') value = Math.max(value, target.from + 1);
      target[key] = value;
      input.value = value;
      show();
      if (key === 'columns') buildColumns();
      if (key === 'distance' || key === 'columns') measure(p);
      else draw();
    };
    field.append(input);
    parent.append(field);
    show();
  }

  function buildControls() {
    const opts = presets[mode];
    settings.replaceChildren();
    settings.hidden = mode === 'hill';
    hillTools.hidden = mode !== 'hill';
    if (mode === 'hill') {
      const current = hills[edge];
      const common = $('#common-controls');
      const expanding = edge === 'bottom';
      $('#panel-title').textContent = current.title;
      common.replaceChildren();
      addRange(common, current, 'start', 'Начало движения от верха окна', 25, 100);
      addRange(common, current, 'split', 'Положение стыка слева', 20, 80, .01);
      addRange(common, current, 'step', expanding ? 'Высота конечного уступа' : 'Высота начального уступа', 0, 240, 1, ' px');
      for (const key of ['left', 'right']) {
        const container = $('#' + key + '-controls');
        const side = current[key];
        container.replaceChildren();
        addRange(container, side, 'speed', 'Скорость', .5, 2.5, .05, '×');
        addRange(container, side, 'tilt', 'Наклон', 0, 180);
        addRange(container, side, 'wait', 'Задержка', 0, 60);
        addRange(container, side, 'smooth', 'Плавность', 0, 100);
        addRange(container, side, 'from', expanding ? 'Наклон от' : 'Распрямление от', 0, 95);
        addRange(container, side, 'to', 'До', 1, 100);
      }
    } else {
      addRange(settings, opts, 'distance', 'Длина прокрутки', 360, 1200, 20, ' px');
      if (mode === 'rows') {
        addRange(settings, opts, 'upper', 'Верхний ряд', 3, 12, 1, '');
        addRange(settings, opts, 'lower', 'Нижний ряд', 4, 18, 1, '');
        addRange(settings, opts, 'height', 'Высота фигур', 40, 150);
      } else {
        addRange(settings, opts, 'columns', 'Колонки', 6, 15, 1, '');
        addRange(settings, opts, 'stagger', 'Разброс старта', 0, 65);
      }
    }
  }

  // A single outline keeps the two slopes joined at any scroll position.
  // These are the slopes of the two paths in the original 4624-wide Figma vector.
  function drawHill(p) {
    const opts = hills[edge];
    const split = width * opts.split / 100;
    const left = split * (236.998 / (4624 - 2078.19)) * opts.left.tilt / 100;
    const right = (width - split) * (224.127 / 2078.19) * opts.right.tilt / 100;
    const step = opts.step * width / 1920;
    const depth = Math.max(step + left, right);
    const limit = Math.min(width * 150 / 1920, height * .32);
    const scale = depth > limit ? limit / depth : 1;
    const y = height - (height + depth * scale) * p;
    const start = opts.start / 100;
    const phase = unit((start - y / height) / (start - .08));

    function slope(side) {
      const delay = side.wait / 100;
      const rate = side.speed < 1 ? .52 + .96 * side.speed : 1.48 * side.speed;
      const t = unit((phase - delay) / Math.min(1 / rate, 1 - delay));
      const motion = t + (smooth(t) - t) * side.smooth / 100;
      const part = unit((100 * motion - side.from) / (side.to - side.from));
      return scale * (edge === 'bottom' ? part : 1 - part);
    }
    const a = slope(opts.left);
    const b = slope(opts.right);
    const joint = y + step * (a + b) / 2;
    const base = edge === 'top' ? height : 0;
    boundary.setAttribute('d', `M0 ${base} V${joint + left * a} L${split} ${joint} V${y} L${width} ${y + right * b} V${base} Z`);
  }

  // Both combs share one horizontal seam. The upper teeth cut into the
  // yellow surface, the lower ones project out over the white dot grid.
  function drawRows(p) {
    const opts = presets.rows;
    const big = width / opts.upper;
    const small = width / opts.lower;
    const topDepth = big * .625 * opts.height / 100;
    const bottomDepth = small * .678 * opts.height / 100;
    const fit = Math.min(1, height * .68 / (topDepth + bottomDepth));
    const top = topDepth * fit;
    const bottom = bottomDepth * fit;
    const seam = height / 2 + (.5 - p) * (height + 2 * Math.max(top, bottom));
    const y = Math.round(seam * devicePixelRatio) / devicePixelRatio;
    // Keep the full reference profile around the middle, retract it at the ends.
    const rise = smooth(unit((p - .025) / .40)) * smooth(unit((1 - p) / .36));
    const drop = smooth(unit((p - .11) / .36)) * smooth(unit((1 - p) / .44));
    let cut = `M0 0 H${width} V${y}`;
    for (let i = opts.upper; i >= 0; --i) {
      const x = i * big;
      const h = top * rise;
      cut += ` H${x + .113 * big} v${-h * .74} L${x} ${y - h * .56} V${y - h} L${x - big * .817} ${y}`;
    }
    boundary.setAttribute('d', cut + ' Z');
    let tips = '';
    for (let i = 0; i < opts.lower; i++) {
      const x = i * small;
      const h = bottom * drop;
      tips += `M${x} ${y} v${h * .407} l${.113 * small} ${-h * .113} V${y + h} L${(i + 1) * small} ${y} Z`;
    }
    teeth.setAttribute('d', tips);
  }

  function makePart(className, mirrored) {
    const part = document.createElement('div');
    part.className = className;
    part.classList.toggle('mirrored', mirrored);
    const image = new Image();
    image.src = 'assets/transition-module.svg';
    image.alt = '';
    part.append(image);
    return {part, image};
  }

  function buildColumns() {
    const count = presets[mode].columns;
    const middle = Math.floor((count - 1) / 2);
    columns = Array.from({length: count || 0}, (_, index) => {
      const column = document.createElement('div');
      column.className = 'column';
      const edgeDistance = Math.min(index, count - 1 - index) / middle;
      const order = {cascade: index / (count - 1), outward: 1 - edgeDistance, inward: edgeDistance}[mode];
      const mirrored = mode === 'inward' && index >= count / 2;
      const nose = makePart('nose', mirrored);
      const tail = document.createElement('div');
      tail.className = 'tail';
      column.append(nose.part, tail);
      const fragment = index % 3 === 1 ? makePart('fragment', !mirrored) : null;
      if (fragment) column.append(fragment.part);
      return {column, order, nose, tail, fragment};
    });
    geometry.replaceChildren(...columns.map(({column}) => column));
    outline.toggleAttribute('hidden', Boolean(count));
    stage.classList.toggle('dotted', !count);
    stage.classList.toggle('starts-yellow', mode === 'rows' || (mode === 'hill' && edge !== 'top'));
    teeth.removeAttribute('d');
  }

  function drawColumns(p) {
    const stagger = presets[mode].stagger / 100;
    for (const {column, order, fragment} of columns) {
      const local = unit((p - order * stagger) / (1 - stagger));
      const y = height + 2 - smooth(local) * (height + noseHeight + 4);
      column.style.transform = `translateY(${y}px)`;
      if (fragment) {
        const separation = Math.sin(local * Math.PI);
        fragment.part.style.top = `${-noseHeight * .8 * separation}px`;
        fragment.part.style.opacity = String(unit(separation * 3));
      }
    }
  }

  function currentProgress() {
    return unit(window.scrollY / distance);
  }

  function draw() {
    const p = currentProgress();
    if (mode === 'hill') {
      drawHill(p);
      progressBar.value = p * 100;
      progressBar.parentElement.querySelector('output').value = Math.round(p * 100) + '%';
    } else if (mode === 'rows') drawRows(p);
    else drawColumns(p);

    const complete = p >= .999;
    stage.classList.toggle('is-complete', complete);
    if (complete !== atEnd) {
      atEnd = complete;
      hint.firstChild.nodeValue = complete ? 'Прокрутите вверх ' : 'Прокрутите вниз ';
      hint.querySelector('span').textContent = complete ? '↑' : '↓';
    }
    hint.style.opacity = unit(1 - Math.min(p, 1 - p) * 10);
  }

  function seek(p) {
    window.scrollTo({top: p * distance, behavior: 'instant'});
    draw();
  }

  function measure(p) {
    distance = presets[mode].distance;
    root.style.setProperty('--toolbar-height', toolbar.offsetHeight + 'px');
    root.style.setProperty('--scroll-distance', distance + 'px');
    width = stage.clientWidth;
    height = stage.clientHeight;
    if (columns.length) {
      const columnWidth = width / columns.length;
      const moduleWidth = columnWidth + 2;
      noseHeight = moduleWidth * 291.064 / 213.436;
      columns.forEach(({column, nose, tail, fragment}, index) => {
        column.style.left = index * columnWidth + 'px';
        column.style.width = moduleWidth + 'px';
        nose.part.style.height = noseHeight + 'px';
        nose.image.style.width = noseHeight + 'px';
        tail.style.top = noseHeight * (1 - 33.0071 / 291.064) - 1 + 'px';
        tail.style.height = height + noseHeight + 4 + 'px';
        if (fragment) {
          fragment.part.style.width = '55%';
          fragment.part.style.height = noseHeight * .55 + 'px';
          fragment.part.style.left = columnWidth * presets[mode].offset + 'px';
          fragment.image.style.width = noseHeight * .55 + 'px';
        }
      });
    }
    seek(p);
  }

  function showPanel(open) {
    panel.hidden = !open;
    tune.setAttribute('aria-expanded', String(open));
  }

  function stop(pause = false) {
    cancelAnimationFrame(playback);
    playback = 0;
    pausedAt = pause ? currentProgress() : null;
    play.textContent = pause ? 'Продолжить' : 'Проиграть';
    play.classList.remove('playing');
  }

  play.onclick = () => {
    if (playback) return stop(true);
    play.textContent = 'Пауза';
    play.classList.add('playing');
    const start = performance.now() - (pausedAt ?? 0) * 2600;
    pausedAt = null;
    function tick(time) {
      const p = unit((time - start) / 2600);
      seek(p);
      if (p < 1) playback = requestAnimationFrame(tick);
      else stop();
    }
    playback = requestAnimationFrame(tick);
  };

  function select(name, initial = false) {
    stop();
    mode = name;
    if (mode !== 'hill') showPanel(false);
    for (const option of document.querySelectorAll('[name=preset]')) option.checked = option.value === mode;
    buildControls();
    buildColumns();
    const preview = mode === 'hill' ? (edge === 'bottom' ? .64 : .35) : mode === 'rows' ? .5 : 0;
    measure(preview);
    if (!initial) history.replaceState(null, '', '#' + mode);
  }

  for (const option of document.querySelectorAll('[name=preset]')) {
    option.onchange = () => select(option.value);
  }
  for (const option of document.querySelectorAll('[name=edge]')) {
    option.onchange = () => {
      edge = option.value;
      select('hill');
    };
  }
  tune.onclick = () => showPanel(panel.hidden);
  $('#close').onclick = () => { showPanel(false); tune.focus({preventScroll: true}); };
  $('#reset').onclick = () => {
    hills[edge] = structuredClone(defaults[edge]);
    select('hill');
  };
  progressBar.oninput = () => { stop(); seek(progressBar.valueAsNumber / 100); };
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !panel.hidden) $('#close').click();
    if (event.target !== play && ['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown', ' '].includes(event.key)) stop();
  });
  for (const type of ['wheel', 'touchstart', 'pointerdown']) {
    window.addEventListener(type, event => {
      if ((playback || pausedAt !== null) && !play.contains(event.target)) stop();
    }, {passive: true});
  }
  window.addEventListener('scroll', () => {
    if (!frame && !playback) frame = requestAnimationFrame(() => { frame = 0; draw(); });
  }, {passive: true});
  function openLink() {
    const name = location.hash.slice(1);
    select(Object.hasOwn(presets, name) ? name : 'cascade', true);
  }
  history.scrollRestoration = 'manual';
  openLink();
  window.addEventListener('hashchange', openLink);
  const observer = new ResizeObserver(() => measure(currentProgress()));
  observer.observe(toolbar);
  observer.observe(stage);
}
