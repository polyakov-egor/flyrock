'use strict';

// Timings and moving parts follow the FLYROCK illustration study (micro.js).
function initStages(row) {
  const unit = (t, a, b) => clamp((t - a) / (b - a));
  const smooth = (t, a, b) => {
    const x = unit(t, a, b);
    return x * x * (3 - 2 * x);
  };
  const pop = (t, a, b) => 1 - (1 - unit(t, a, b)) ** 3;
  const move = (node, y) => node.setAttribute('transform', 'translate(0 ' + y + ')');
  function dash(path, t) {
    path.style.strokeDashoffset = 1 - t;
    path.style.opacity = t > 0 ? 1 : 0;
  }
  function pieces(group) {
    // Animate the individual strokes of a compound path independently.
    for (const path of group.querySelectorAll('path')) {
      const parts = path.getAttribute('d').match(/M[^M]+/g);
      if (!parts || parts.length < 2) continue;
      for (const d of parts) {
        const part = path.cloneNode();
        part.setAttribute('d', d);
        path.before(part);
      }
      path.remove();
    }
    const paths = [...group.querySelectorAll('path,ellipse')];
    for (const path of paths) {
      path.setAttribute('pathLength', '1');
      path.style.strokeDasharray = '1 1';
    }
    return paths;
  }

  function drawing(svg) {
    const groups = [...svg.children];
    const lines = [];
    groups.forEach((group, i) => {
      const start = .54 * i / (groups.length - 1);
      if (group.hasAttribute('stroke-dasharray')) {
        const opacity = Number(group.getAttribute('opacity'));
        lines.push(t => {
          group.style.opacity = opacity * pop(t, start, start + .35);
          group.style.strokeDashoffset = 16 * (1 - smooth(t, start, start + .44));
        });
      } else {
        const paths = pieces(group);
        paths.forEach((path, j) => {
          const delay = start + .11 * j / paths.length;
          lines.push(t => dash(path, smooth(t, delay, delay + (i === 0 ? .68 : .33))));
        });
      }
    });
    return t => lines.forEach(render => render(t));
  }

  function action(svg, index) {
    const get = name => svg.querySelector('[data-part="' + name + '"]');
    if (index === 0 || index === 3) {
      const guide = document.createElementNS(svg.namespaceURI, 'g');
      guide.setAttribute('opacity', '.23');
      for (const group of svg.children) guide.append(group.cloneNode(true));
      svg.append(guide);
    }
    if (index === 0) {
      const flags = pieces(get('Флажки')), posts = pieces(get('Отметки'));
      const target = get('Визир'), grid = get('Разбивка');
      return t => {
        const f = smooth(t, .08, .56);
        grid.style.strokeDashoffset = 24 * (1 - f);
        grid.style.opacity = .42 + .45 * Math.sin(f * Math.PI);
        posts.forEach((p, j) => dash(p, pop(t, .09 + j * .06, .40 + j * .06)));
        flags.forEach((p, j) => dash(p, smooth(t, .34 + .11 * j, .59 + .11 * j)));
        const a = pop(t, .36, .78);
        target.setAttribute('transform', 'translate(128 133) scale(' + (1.45 - .45 * a) + ') translate(-128 -133)');
        target.style.opacity = a;
      };
    }
    if (index === 1 || index === 2) {
      const loading = index === 2;
      const rock = get(loading ? 'Камень' : 'Фрагмент');
      const facets = get('Грани'), arrow = get('Направление');
      const guides = get(loading ? 'Траектория' : 'Проекция');
      const guide = guides.querySelector('path');
      rock.setAttribute('fill', 'var(--stage-background)');
      return t => {
        const drop = loading
          ? smooth(t, .06, .54) - smooth(t, .58, .98)
          : smooth(t, 0, .37) - smooth(t, .39, .94);
        const y = (loading ? 37 : 41) * drop;
        move(rock, y);
        move(facets, y);
        guide.setAttribute('d', loading
          ? 'M77 ' + (57 + y) + 'V119 M147 ' + (55 + y) + 'V129 M110 ' + (67 + y) + 'V135'
          : 'M85 148V' + (65 + y) + ' M171 146V' + (63 + y) + ' M126 172V' + (77 + y));
        guides.style.strokeDashoffset = -8 * drop;
        move(arrow, (loading ? 12 : 13) * drop);
        arrow.style.opacity = 1 - .45 * drop;
      };
    }
    const cuts = pieces(get('Штриховка-откосов')), edges = pieces(get('Бровки'));
    const dims = pieces(get('Перепад')), aux = get('Выносные');
    return t => {
      cuts.forEach((p, j) => {
        const a = .08 + Math.floor(j / 7) * .30 + (j % 7) * .042;
        dash(p, pop(t, a, a + .26));
      });
      edges.forEach((p, j) => dash(p, smooth(t, j * .125, j * .125 + .29)));
      aux.style.opacity = .42 * smooth(t, .42, .65);
      dims.forEach((p, j) => dash(p, smooth(t, .52 + .11 * j, .76 + .11 * j)));
    };
  }

  const cards = [...row.children].map((card, index) => {
    const art = card.querySelector('.stage-art');
    const image = art.querySelector('img');
    let original, frame, ready = false, pending = false;
    function finish() {
      cancelAnimationFrame(frame);
      frame = 0;
      ready = true;
      art.classList.remove('is-pending');
      art.replaceChildren(image);
    }
    function play(entering, start) {
      if (!original || reduced.matches) return;
      const svg = original.cloneNode(true);
      const render = entering ? drawing(svg) : action(svg, index);
      const duration = entering ? 1120 : 1220 * .85;
      render(0);
      art.replaceChildren(svg);
      art.classList.remove('is-pending');
      function tick(now) {
        const t = clamp((now - start) / duration);
        if (t < 1) {
          if (t > 0) render(t);
          frame = requestAnimationFrame(tick);
          return;
        }
        finish();
        if (entering && pending) activate();
      }
      frame = requestAnimationFrame(tick);
    }
    function activate() {
      if (!ready) pending = true;
      else if (!frame) play(false, performance.now());
    }
    card.addEventListener('pointerenter', event => {
      if (event.pointerType === 'mouse') activate();
    });
    card.addEventListener('pointerleave', () => { pending = false; });
    card.addEventListener('focus', () => { if (card.matches(':focus-visible')) activate(); });
    card.addEventListener('blur', () => { pending = false; });

    // Keep the original SVG as a static fallback and animate a fresh copy per run.
    if (!reduced.matches) art.classList.add('is-pending');
    const loaded = fetch(image.src, {signal: AbortSignal.timeout(6000)})
      .then(response => response.text())
      .then(source => {
        const svg = new DOMParser().parseFromString(source, 'image/svg+xml').documentElement;
        if (svg.localName !== 'svg') throw new Error('Invalid stage diagram');
        svg.querySelector('title')?.remove();
        for (const group of svg.querySelectorAll('g[id]')) {
          group.dataset.part = group.id;
          group.removeAttribute('id');
        }
        original = document.importNode(svg, true);
      }).catch(finish);
    return {loaded, finish, start: time => play(true, time + index * 100)};
  });

  const observer = new IntersectionObserver(([entry]) => {
    if (entry.intersectionRatio < .22) return;
    observer.disconnect();
    Promise.all(cards.map(card => card.loaded)).then(() => {
      const start = performance.now();
      for (const card of cards) card.start(start);
    });
  }, {threshold: .22});
  if (!reduced.matches) observer.observe(row);
  else cards.forEach(card => card.finish());
  reduced.addEventListener('change', () => {
    observer.disconnect();
    cards.forEach(card => card.finish());
  });
}
