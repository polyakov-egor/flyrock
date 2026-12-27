
  'use strict';

  // Model space: X across the vehicle, Y upwards, Z towards the front bumper.
  const radians = Math.PI / 180;
  const tau = 2 * Math.PI;
  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  const add = (a, b) => a.map((v, i) => v + b[i]);
  const scaled = (v, s) => v.map(n => n * s);
  const cross = ([x,y,z], [u,v,w]) => [y*w-z*v, z*u-x*w, x*v-y*u];
  const unit = v => scaled(v, 1 / Math.hypot(...v));
  const fine = 0, normal = 1, heavy = 2, tube = 3, bar = 4, hose = 5;

  class Drawing {
    centerY = 3.45;
    zoom = 1;
    offsetY = 0.38;
    points = [];
    triangles = [];
    lines = [];
    vertices = new Map();

    point(coords) {
      const key = coords.join(',');
      let point = this.vertices.get(key);
      if (!point) {
        point = { coords, x: 0, y: 0, z: 0 };
        this.points.push(point);
        this.vertices.set(key, point);
      }
      return point;
    }

    line(a, b, pen = normal, adjacent = null) {
      this.lines.push({ a: this.point(a), b: this.point(b), pen, adjacent });
    }

    path(points, pen = normal, closed = false) {
      for (let i = 1; i < points.length; i++) this.line(points[i-1], points[i], pen);
      if (closed) this.line(points.at(-1), points[0], pen);
    }

    // Convex panels occlude the drawing behind them. Only intentional seams get ink.
    panel(points, pen = null) {
      const v = points.map(p => this.point(p));
      for (let i = 2; i < v.length; ++i) {
        this.triangles.push({
          a: v[0], b: v[i-1], c: v[i], last: -1, oneSided: false, front: false,
          ux: 0, uy: 0, vx: 0, vy: 0, zx: 0, zy: 0,
          left: 0, right: 0, low: 0, high: 0, depth: 0
        });
      }
      if (pen !== null) this.path(points, pen, true);
    }

    loft(a, b, pen = normal) {
      this.panel(a, pen);
      this.panel(b, pen);
      a.forEach((p, i) => {
        const next = (i + 1) % a.length;
        this.panel([p, a[next], b[next], b[i]]);
        this.line(p, b[i], pen);
      });
    }

    // A profile in the longitudinal (Z,Y) plane, extruded across the chassis.
    slab(x0, x1, profile, pen = normal) {
      const side = x => profile.map(([z,y]) => [x,y,z]);
      this.loft(side(x0), side(x1), pen);
    }

    box(x0, x1, y0, y1, z0, z1, pen = normal) {
      this.slab(x0, x1, [[z0,y0], [z1,y0], [z1,y1], [z0,y1]], pen);
    }

    // Round corners in space so a bent guard rail keeps its shape in every view.
    bend(points, radius, pen = tube, closed = false) {
      const curve = [];
      const count = points.length;
      points.forEach((p, i) => {
        if (!closed && (i === 0 || i === count-1)) {
          curve.push(p);
          return;
        }
        const trim = end => {
          const d = Math.hypot(...end.map((x, j) => x-p[j]));
          return mix(p, end, Math.min(0.48, radius / d));
        };
        const a = trim(points[(i+count-1)%count]), b = trim(points[(i+1)%count]);
        for (let j = 0; j <= 5; j++) {
          const t = j/5;
          curve.push(mix(mix(a, p, t), mix(p, b, t), t));
        }
      });
      this.path(curve, pen, closed);
    }

    // Turn an axial profile. Outline curved parts only where the visible side changes.
    lathe(origin, axis, profile, segments = 32, contour = normal, capped = true) {
      if (this.motionMesh) {
        // Keep every ring and tread, but bound the chord error of circular parts
        // to about 0.4 px at design size while the six wheels are moving.
        const radius = Math.max(...profile.map(point => point[1]));
        segments = Math.min(segments, Math.max(12, 4 * Math.ceil(6 * Math.sqrt(radius))));
      }
      const n = unit(axis);
      const u = unit(cross(n, Math.abs(n[1]) < 0.9 ? [0,1,0] : [1,0,0]));
      const v = cross(n, u);
      const rings = profile.map(([distance, radius, pen]) => {
        const center = add(origin, scaled(n, distance));
        const ring = Array.from({length: segments}, (_, i) => {
          const t = i*tau/segments;
          return add(center, add(scaled(u, radius*Math.cos(t)), scaled(v, radius*Math.sin(t))));
        });
        if (pen != null) this.path(ring, pen, true);
        return ring;
      });
      if (capped) {
        this.panel(rings[0]);
        this.panel(rings.at(-1));
      }
      let previous;
      for (let k = 1; k < rings.length; k++) {
        const a = rings[k-1], b = rings[k], faces = [];
        for (let j = 0; j < segments; j++) {
          const next = (j+1) % segments;
          this.panel([a[j], a[next], b[next], b[j]]);
          // A turned surface is oriented consistently, so only its near side can occlude.
          this.triangles.at(-2).oneSided = true;
          this.triangles.at(-1).oneSided = true;
          faces.push(this.triangles.at(-1));
          if (previous && profile[k-1][2] == null) {
            this.line(a[j], a[next], contour, [previous[j], faces[j]]);
          }
        }
        for (let j = 0; j < segments; j++) {
          this.line(a[j], b[j], contour, [faces[(j+segments-1)%segments], faces[j]]);
        }
        previous = faces;
      }
    }

    cylinder(start, end, radius, pen = normal, count = 20) {
      const axis = end.map((v, i) => v-start[i]);
      this.lathe(start, axis, [[0,radius,pen], [Math.hypot(...axis),radius,pen]], count, pen);
    }
  }

  // Vector hidden-line rendering. Clip each stroke against the faces ahead of it,
  // then draw the surviving spans at the display's native pixel ratio.
  class Plotter {
    constructor(canvas, drawing, camera, {ink, paper}) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.drawing = drawing;
      this.camera = camera;
      this.ink = ink;
      this.paper = paper;
      this.cells = Array.from({length: 64*64}, () => ({ faces: [], count: 0 }));
      this.spans = new Float64Array(256);
      this.pens = Array.from({length: 6}, () => []);
      this.serial = 0;
    }

    resize(width, density) {
      const size = Math.round(width * density);
      if (this.canvas.width !== size) this.canvas.width = size;
      if (this.canvas.height !== size) this.canvas.height = size;
      const {zoom} = this.drawing;
      const {x,y,pixelsPerUnit} = this.camera;
      const scale = pixelsPerUnit * width / 1000;
      const weight = Math.max(0.66, width/810) / scale;
      this.widths = [weight*.78, weight*1.14, weight*1.65];
      this.cores = [];
      for (const diameter of [.038,.055,.146]) {
        const core = Math.max(.6/scale, diameter*zoom - .8*weight);
        this.cores.push(core);
        this.widths.push(core + 1.8*weight);
      }
      const s = scale * density;
      this.ctx.setTransform(s, 0, 0, -s, this.canvas.width*x/1000, this.canvas.height*y/1000);
      this.ctx.lineJoin = this.ctx.lineCap = 'round';
    }

    // A spatial index keeps the number of face/line comparisons local to each detail.
    indexFaces() {
      for (const cell of this.cells) cell.count = 0;
      for (const face of this.drawing.triangles) {
        const {a,b,c} = face;
        const u = b.x-a.x, v = b.y-a.y, w = c.x-a.x, h = c.y-a.y;
        const area = u*h-v*w;
        face.front = area > 0;
        if ((face.oneSided && !face.front) || Math.abs(area) < 1e-10) continue;
        face.ux = h / area;
        face.uy = -w / area;
        face.vx = -v / area;
        face.vy = u / area;
        face.zx = (b.z-a.z)*face.ux + (c.z-a.z)*face.vx;
        face.zy = (b.z-a.z)*face.uy + (c.z-a.z)*face.vy;
        face.left = Math.min(a.x,b.x,c.x);
        face.right = Math.max(a.x,b.x,c.x);
        face.low = Math.min(a.y,b.y,c.y);
        face.high = Math.max(a.y,b.y,c.y);
        face.depth = Math.max(a.z,b.z,c.z);
        const x0 = cellAt(face.left), x1 = cellAt(face.right);
        const y0 = cellAt(face.low), y1 = cellAt(face.high);
        for (let y = y0; y <= y1; y++) {
          for (let x = x0; x <= x1; x++) {
            const cell = this.cells[64*y+x];
            cell.faces[cell.count++] = face;
          }
        }
      }
    }

    trace({a,b,pen,adjacent}) {
      if (adjacent && adjacent[0].front === adjacent[1].front) return;
      const dx = b.x-a.x, dy = b.y-a.y, dz = b.z-a.z;
      if (dx*dx + dy*dy < 1e-10) return;
      const left = Math.min(a.x,b.x), right = Math.max(a.x,b.x);
      const low = Math.min(a.y,b.y), high = Math.max(a.y,b.y);
      const x0 = cellAt(left), x1 = cellAt(right), y0 = cellAt(low), y1 = cellAt(high);
      const depth = Math.min(a.z, b.z) + 0.0001;
      const spans = this.spans;
      let count = 2;
      spans[0] = 0;
      spans[1] = 1;
      const serial = ++this.serial;
      // Walk only the cells crossed by a diagonal stroke, not its entire box.
      const slope = y1 === y0 ? 0 : dx / dy;
      for (let y = y0; y <= y1; y++) {
        let start = x0, end = x1;
        if (x1 > x0 && y1 > y0) {
          const atLow = a.x + ((y - 32) / 4 - a.y) * slope;
          const atHigh = atLow + slope / 4;
          // Outer cells also contain coordinates beyond the index's extent.
          if (y !== (slope >= 0 ? y0 : y1)) start = cellAt(Math.min(atLow, atHigh) - 1e-8);
          if (y !== (slope >= 0 ? y1 : y0)) end = cellAt(Math.max(atLow, atHigh) + 1e-8);
        }
        for (let x = start; x <= end; x++) {
          const cell = this.cells[64*y+x];
          for (let f = 0; f < cell.count; ++f) {
            const face = cell.faces[f];
            if (face.last === serial || face.depth <= depth || face.left > right ||
                face.right < left || face.low > high || face.high < low) continue;
            face.last = serial;
            const px = a.x - face.a.x, py = a.y - face.a.y;
            // A covered span is inside all three sides AND behind the panel.
            const z = face.a.z + face.zx*px + face.zy*py - a.z - 0.0001;
            const zd = face.zx*dx + face.zy*dy - dz;
            if (z <= 0 && z+zd <= 0) continue;
            let lo = z <= 0 ? -z/zd : 0;
            let hi = z+zd <= 0 ? -z/zd : 1;
            const u = face.ux*px + face.uy*py, du = face.ux*dx + face.uy*dy;
            if (u < 0 && u+du < 0) continue;
            if (u < 0) lo = Math.max(lo, -u/du);
            else if (u+du < 0) hi = Math.min(hi, -u/du);
            if (lo >= hi) continue;
            const v = face.vx*px + face.vy*py, dv = face.vx*dx + face.vy*dy;
            if (v < 0 && v+dv < 0) continue;
            if (v < 0) lo = Math.max(lo, -v/dv);
            else if (v+dv < 0) hi = Math.min(hi, -v/dv);
            const w = 1-u-v, dw = -du-dv;
            if (w < 0 && w+dw < 0) continue;
            if (w < 0) lo = Math.max(lo, -w/dw);
            else if (w+dw < 0) hi = Math.min(hi, -w/dw);
            if (hi-lo < 1e-9) continue;
            for (let i = count-2; i >= 0; i-=2) {
              const start = spans[i], end = spans[i+1];
              if (end <= lo || start >= hi) continue;
              if (start < lo-1e-8) {
                spans[i+1] = lo;
                if (end > hi+1e-8) {
                  spans[count++] = hi;
                  spans[count++] = end;
                }
              } else if (end > hi+1e-8) {
                spans[i] = hi;
              } else {
                count -= 2;
                if (!count) return;
                spans[i] = spans[count];
                spans[i+1] = spans[count+1];
              }
            }
          }
        }
      }
      const strokes = this.pens[pen];
      for (let i = 0; i < count; i+=2) {
        const s = spans[i], t = spans[i+1];
        strokes.push(a.x+dx*s, a.y+dy*s, a.x+dx*t, a.y+dy*t);
      }
    }

    project(yaw, pitch) {
      const cos = Math.cos(yaw), sin = Math.sin(yaw);
      const up = Math.cos(pitch), tilt = Math.sin(pitch);
      const {zoom, centerY, offsetY} = this.drawing;
      let bottom = Infinity;
      for (const p of this.drawing.points) {
        const [x,y,z] = p.coords;
        const along = z*cos - x*sin;
        const depth = (along*up + (y-centerY)*tilt) * zoom;
        const perspective = 1 / (1 - depth/54);
        p.x = (x*cos + z*sin) * zoom * perspective;
        p.y = ((y-centerY)*up - along*tilt) * zoom * perspective + offsetY;
        bottom = Math.min(bottom, p.y);
        p.z = depth * perspective;
      }
      this.indexFaces();
      for (const strokes of this.pens) strokes.length = 0;
      for (const line of this.drawing.lines) this.trace(line);
      return bottom;
    }

    addStrokes(path, strokes) {
      for (let i = 0; i < strokes.length; i+=4) {
        path.moveTo(strokes[i], strokes[i+1]);
        path.lineTo(strokes[i+2], strokes[i+3]);
      }
    }

    capture(yaw, pitch) {
      const bottom = this.project(yaw, pitch);
      const paths = this.pens.map(strokes => {
        const path = new Path2D();
        this.addStrokes(path, strokes);
        return path;
      });
      return {bottom, paths};
    }

    paint(bottom, paths) {
      const ctx = this.ctx;
      ctx.clearRect(-100,-100,200,200);
      const {y, pixelsPerUnit} = this.camera;
      ctx.save();
      // Only guard against clipping. Never rescale a turn from the moving silhouette.
      ctx.translate(0, Math.max(0, (y - 960) / pixelsPerUnit - bottom));
      this.pens.forEach((strokes, pen) => {
        if (!paths) {
          ctx.beginPath();
          this.addStrokes(ctx, strokes);
        }
        ctx.lineWidth = this.widths[pen];
        ctx.strokeStyle = this.ink;
        if (paths) ctx.stroke(paths[pen]);
        else ctx.stroke();
        if (pen >= tube) {
          ctx.strokeStyle = this.paper;
          ctx.lineWidth = this.cores[pen-tube];
          if (paths) ctx.stroke(paths[pen]);
          else ctx.stroke();
        }
      });
      ctx.restore();
    }
  }
  const cellAt = v => Math.max(0, Math.min(63, Math.floor(v*4)+32));
  

  function wheel(d, side, lateral, axle, dual = false) {
    const center = [side*lateral, 1.73, axle];
    const axis = [side,0,0];
    const tire = [
      [-0.61,0.96,normal], [-0.64,1.19], [-0.605,1.46,normal], [-0.55,1.61],
      [-0.455,1.705,normal], [-0.36,1.73], [0.36,1.73], [0.455,1.705,normal],
      [0.55,1.61], [0.605,1.46,normal], [0.64,1.19], [0.61,0.96,normal]
    ];
    d.lathe(center,axis,tire,80,heavy,false);
    // Paired recessed chevrons continue around the tyre shoulders.
    const at = (offset, radius, angle) => [
      side*(lateral+offset), center[1] + radius*Math.cos(angle), axle + radius*Math.sin(angle)
    ];
    const lug = [[0.59,1.51,0],[0.55,1.614,0],[0.455,1.709,0.014],[0.34,1.734,0.02],[0.125,1.734,0.08]];
    for (let j = 0; j < 30; j++) {
      for (const edge of [-1,1]) {
        const t = tau*j/30 + (edge===1 ? 0 : 0.075);
        const cut = width => lug.map(([x,r,a]) => at(edge*x,r,t+a+width));
        d.path([...cut(0), ...cut(0.046).reverse()], normal, true);
      }
    }
    d.lathe(center,axis,[[-0.635,0.94,normal],[-0.68,0.83,normal],[-0.68,0.52,fine]],40);
    if (dual) {
      d.cylinder(at(0.53,0,0),at(0.61,0,0),0.97);
      return;
    }
    d.lathe(center,axis,[
      [0.34,0.98,normal], [0.67,0.98,heavy], [0.67,0.895,normal],
      [0.63,0.855,fine], [0.42,0.82,normal], [0.42,0.63,fine],
      [0.535,0.515,normal], [0.57,0.455,normal], [0.67,0.425,normal],
      [axle < 0 ? 0.94 : 0.77,0.375,normal], [axle < 0 ? 0.965 : 0.795,0.34,fine]
    ],64);
    for (let i=0; i<12; ++i) {
      const t = tau*i/12;
      const bolt = Array.from({length:6}, (_, j) => {
        const p = at(0.48, 0.58, t);
        p[1] += 0.038*Math.cos(t+tau*j/6);
        p[2] += 0.038*Math.sin(t+tau*j/6);
        const r = Math.hypot(p[1]-center[1],p[2]-axle);
        p[0] = side*(lateral+0.425+0.63-r);
        return p;
      });
      d.path(bolt,fine,true);
    }
  }

  function chassis(d, raised) {
    d.box(-0.74,0.74,1.52,2.77,-4.75,4.44,heavy);
    d.box(-0.82,0.82,2.68,2.99,-4.88,3.64);
    for (const z of [-3.29,2.24]) {
      d.cylinder([-2.77,1.73,z],[2.77,1.73,z],0.44,normal,28);
      for (const s of [-1,1]) wheel(d,s,2.78,z);
    }
    for (const s of [-1,1]) {
      wheel(d,s,1.47,-3.29,true);
      d.slab(s*0.68,s*0.78,[[-4.86,2.1],[-3.8,1.4],[2.6,1.54],[4.12,2.98],[-4.86,2.98]]);
      d.box(s*0.66,s*1.61,1.41,2.65,-1.34,2.03);
      d.slab(s*1.52,s*2.85,[[-1.28,0.92],[0.46,0.92],[0.46,2.04],[0.21,2.66],[-1.12,2.66],[-1.28,2.45]],heavy);
      for (const z of [-1,0.18]) {
        d.path([[s*2.86,0.925,z],[s*2.86,2.63,z],[s*2.42,2.67,z]],fine);
      }
      d.box(s*1.5,s*2.92,2.68,2.8,-1.34,0.57);
      d.lathe([s*2.85,1.18,0.31],[s,0,0],[[0,0.09,normal],[0.08,0.09,normal]],16);
      for (const z of [-1.23,-0.79]) {
        d.bend([[s*2.86,0.98,z],[s*3.03,0.98,z],[s*3.03,2.86,z],[s*2.78,2.86,z],[s*2.78,2.78,z]],0.07,tube);
      }
      for (let y=1.07;y<2.8;y+=0.308) d.line([s*3.03,y,-1.23],[s*3.03,y,-0.79],tube);
      if (!raised) {
        d.lathe([s*2.39,2.82,-0.59],[0,0.81,0.59],[[0,0.19,normal],[0.44,0.19,normal],[0.44,0.122,normal],[1.18,0.122,normal]]);
        d.cylinder([s*2.19,2.86,-0.56],[s*2.63,2.86,-0.56],0.143);
        d.slab(s*2.24,s*2.54,[[-0.38,3.55],[0.17,3.57],[0.31,3.82],[-0.09,4.04]]);
        d.cylinder([s*2.15,3.77,0.11],[s*2.65,3.77,0.11],0.156);
        d.cylinder([s*2.65,3.77,0.11],[s*2.7,3.77,0.11],0.08,fine);
      }
      d.slab(s*0.48,s*0.74,[[-5,2.71],[-4.46,2.7],[-4.35,3.72],[-4.69,3.72]]);
      d.cylinder([s*0.42,3.52,-4.58],[s*0.81,3.52,-4.58],0.2);
      d.box(s*0.33,s*0.7,1.92,2.18,-4.96,-4.74);
    }
  }

  function dumpBody(d, raised) {
    // Open steel bed, tapered floor, rising rear lip and protective canopy.
    d.slab(-3.29,3.29,[[-4.78,3.51],[-0.56,3.51],[-0.37,3.82],[-4.72,3.82]],heavy);
    d.slab(-3.29,3.29,[[-6.2,4.37],[-4.78,3.51],[-4.72,3.82],[-6.15,4.52]],heavy);
    d.slab(-3.29,3.29,[[-0.62,3.79],[-0.38,3.54],[1.5,6.56],[1.34,6.76]],heavy);
    const edge = raised ? 4.62 : 5.53;
    d.slab(-3.58,3.58,[[1.3,6.54],[edge,6.54],[edge,6.79],[1.3,6.79]],heavy);
    d.box(-3.48,3.48,6.79,6.84,edge-.2,edge);
    d.box(-3.36,3.36,4.35,4.48,-6.27,-6.13);
    for (const s of [-1,1]) {
      const wall = [
        [-6.19,4.43],[-4.74,3.56],[-0.41,3.56],[1.48,6.69],
        [0.06,5.88],[-5.03,5.88]
      ];
      // Split the concave side at the break in the top edge.
      for (const x of [s*3.19,s*3.34]) {
        const face = wall.map(([z,y]) => [x,y,z]);
        d.panel([face[0],face[1],face[2],face[4],face[5]]);
        d.panel([face[2],face[3],face[4]]);
        d.path(face,heavy,true);
      }
      wall.forEach(([z,y], i) => {
        const [zz,yy] = wall[(i+1)%wall.length];
        d.panel([[s*3.19,y,z],[s*3.34,y,z],[s*3.34,yy,zz],[s*3.19,yy,zz]],normal);
      });
      const rib = (profile, pen = normal) => d.slab(s*3.335,s*3.56,profile,pen);
      rib([[-6.3,4.4],[-6.11,4.32],[-4.86,5.87],[-5.06,5.96]],heavy);
      rib([[-5.01,5.74],[-0.59,5.74],[-0.38,5.96],[-5.08,5.96]],heavy);
      rib([[-5.01,5.74],[-4.79,5.74],[-4.37,3.79],[-4.61,3.69]]);
      d.slab(s*3.335,s*3.64,[[-4.7,3.57],[-4.5,3.53],[1.58,6.63],[1.38,6.84]],heavy);
      rib([[-4.68,3.52],[-0.36,3.52],[-0.27,3.71],[-4.61,3.71]]);
      rib([[-0.59,3.68],[-0.35,3.56],[1.59,6.61],[1.39,6.77]],heavy);
      rib([[-2.96,3.7],[-2.75,3.7],[-1.84,4.89],[-2.19,4.74]]);
      rib([[-1.66,3.7],[-1.44,3.7],[-0.14,5.74],[-0.47,5.58]]);
      d.slab(s*3.31,s*3.6,[[1.31,6.55],[edge,6.55],[edge,6.84],[1.31,6.84]],heavy);
      if (!raised) d.slab(s*3.32,s*3.72,[[1.29,6.55],[3.68,6.55],[3.77,6.7],[1.39,6.81]]);
      // Interior welds follow the actual intersections of the floor and walls.
      d.path([[s*3.186,4.53,-6.14],[s*3.186,3.828,-4.72],[s*3.186,3.828,-0.607],
        [s*3.186,6.75,1.32]],normal);
      for (const x of [1.32,2.32]) {
        d.slab(s*(x-0.09),s*(x+0.09),[[-6.07,4.18],[-4.83,3.41],[-4.72,3.54],[-6.07,4.32]]);
        d.box(s*(x-0.09),s*(x+0.09),3.37,3.53,-4.8,-0.6);
      }
    }
  }

  function cabin(d,raised) {
    // Driver's cab, sloping windscreen and two side windows.
    d.slab(1.13,2.99,[[2.04,3.91],[4.48,3.91],[4.48,4.62],[4.12,6.12],[2.04,6.12]],heavy);
    d.box(1.05,3.07,6.1,6.17,1.96,4.24);
    const glass = (x,y) => [x,y,4.48 - (y-4.62)*0.24 + 0.008];
    d.bend([glass(1.23,4.76),glass(2.89,4.76),glass(2.89,5.99),glass(1.23,5.99)],0.07,heavy,true);
    d.line(glass(1.53,4.75),glass(2.46,4.95),normal);
    d.line(glass(1.87,4.83),glass(2.81,5.04),fine);
    for (const x of [1.125,2.995]) {
      for (const [a,b,t] of [[2.19,2.96,2.96],[3.05,4.26,4]]) {
        d.bend([[x,4.78,a],[x,4.78,b],[x,5.98,t],[x,5.98,a]],0.052,heavy,true);
      }
      d.path([[x,4.78,3],[x,4.11,3],[x,4.11,4.31],[x,4.75,4.31]],fine);
      d.line([x,4.58,3.12],[x,4.58,3.32],tube);
    }
    d.box(-1.06,1.01,3.93,6.01,1.86,3.94,heavy);
    for (const x of [-0.985,0.019]) for (const y of [4.025,4.681,5.337]) {
      d.bend([[x,y,3.948],[x+0.914,y,3.948],[x+0.914,y+0.584,3.948],[x,y+0.584,3.948]],0.022,normal,true);
    }
    d.box(-2.87,-1.15,3.93,5.03,1.38,3.91,heavy);
    d.box(-2.63,-1.37,4.16,4.85,3.91,3.938,fine);
    d.box(-2.903,-2.87,4.13,4.87,2.14,3.65,fine);
    if (!raised) {
      d.lathe([-1.57,5.03,2.13],[0,1,0],[[0,0.23,normal],[0.12,0.23,normal],[0.12,0.155,normal],[1.29,0.155,normal],[1.31,0.18,normal],[1.38,0.18,normal]]);
      d.lathe([-2.19,5.03,2.02],[0,1,0],[[0,0.16,normal],[0.55,0.16,normal],[0.57,0.2,normal],[0.66,0.2,normal]]);
    }
  }

  function front(d) {
    d.box(-3.45,3.45,3.55,3.96,0.99,4.52,heavy);
    d.box(-3.49,3.49,3.95,4.02,0.96,4.56);
    d.box(-1.18,1.18,3.53,4.02,4.49,5.08,heavy);
    d.box(-2.16,2.16,1.14,3.56,3.86,4.42,heavy);
    d.box(-1.22,1.22,1.08,3.81,4.41,5.06,heavy);
    d.box(-2.32,2.32,0.8,1.08,5.05,5.62,heavy);
    d.box(-1.22,1.22,3.8,4.06,4.77,5.16);
    for (const s of [-1,1]) {
      const x = value => value*s;
      d.slab(x(1.13),x(1.92),[[4.38,1.04],[5.21,1.04],[4.41,3.79],[4.17,3.79]]);
      d.box(x(1.01),x(1.3),0.83,1.05,4.64,5.27);
      d.bend([[x(1.66),0.84,5.4],[x(1.66),0.56,5.4],[x(1.41),0.56,5.4],[x(1.41),0.84,5.4]],0.084,bar);
      d.box(x(1.76),x(2.33),1.08,1.15,5.01,5.52);
      // Recessed front panels and four pairs of round lamps.
      for (const [bottom,top] of [[1.24,2.32],[2.43,3.61]]) {
        const outer = 1.075, inner = 0.076;
        const lampY = bottom < 2 ? bottom+0.17 : top-0.17;
        const rim = bottom < 2 ? bottom+0.39 : top-0.39;
        const end = bottom < 2 ? bottom : top;
        const other = bottom < 2 ? top : bottom;
        d.path([[x(inner),other,5.067],[x(outer),other,5.067],[x(outer),rim,5.067],
          [x(0.36),rim,5.067],[x(0.36),end,5.067],[x(inner),end,5.067]],normal,true);
        d.box(x(0.414),x(1.1),lampY-0.17,lampY+0.17,5.065,5.109);
        for (const cx of [0.59,0.924]) {
          d.lathe([x(cx),lampY,5.11],[0,0,1],[[0,0.14,normal],[0.064,0.14,normal],[0.068,0.106,fine]],24);
        }
      }
      // Suspension, wheel guard, service cylinder.
      d.slab(x(2.04),x(2.93),[[3.82,3.57],[4.01,2.44],[4.09,1.28],[4.48,1.41],[4.48,3.57]],heavy);
      d.line([x(2.93),2.13,4.46],[x(2.93),3.27,4.46]);
      d.line([x(2.53),3.27,4.48],[x(2.93),3.27,4.48]);
      d.slab(x(2.53),x(3.12),[[4.46,2.13],[4.94,2.13],[4.94,3.27],[4.46,3.27]]);
      d.box(x(2.43),x(3.21),2.14,2.43,4.51,4.99,heavy);
      d.lathe([x(2.82),2.85,4.94],[0,0,1],[[0,0.34,normal],[0.075,0.34,normal],[0.08,0.315,normal],[0.17,0.315,normal]],32);
      d.lathe([x(2.82),2.14,4.76],[0,-1,0],[[0,0.21,normal],[0.2,0.21,normal],[0.24,0.135,normal],[0.31,0.135,normal],[0.31,0.07,normal],[0.46,0.07,normal]]);
      d.bend([[x(2.85),1.77,4.34],[x(3.1),1.77,4.34],[x(3.1),3.48,3.84]],0.09,tube);
      // Inclined access ladders on either side of the radiator.
      for (const offset of [1.32,1.98]) {
        d.slab(x(offset-0.035),x(offset+0.035),[[5.32,1.1],[5.46,1.1],[4.6,4.04],[4.46,4.04]],normal);
        d.box(x(offset-0.074),x(offset+0.074),1.08,1.15,5.24,5.51,fine);
        d.bend([[x(offset),1.49,5.31],[x(offset),1.49,5.69],[x(offset),4.97,4.69],
          [x(offset),4.97,4.54],[x(offset),4,4.54]],0.16,bar);
      }
      for (let j=0; j<8; ++j) {
        const y = 1.305+j*0.344, z = 5.34-j*0.1;
        d.box(x(1.32),x(1.98),y,y+0.051,z-0.084,z+0.101,normal);
      }
    }
  }

  function guardRails(d) {
    const height = 5.03;
    for (const s of [-1,1]) {
      for (const y of [height,4.49]) {
        d.bend([[s*2.03,4.02,4.49],[s*2.03,y,4.49],[s*3.391,y,4.49],
          [s*3.391,y,1.066],[s*1.07,y,1.066],[s*1.07,4.02,1.066]],0.118,tube);
        d.bend([[s*1.245,4.018,4.5],[s*1.245,y,4.5],[s*1.129,y,5.018],[0,y,5.018]],0.096,tube);
      }
      for (const [xx,z] of [[2.74,4.49],[3.39,4.29],[3.39,3.28],[3.39,2.225],[3.39,1.24],[2.25,1.066],[0.87,5.018]]) {
        const x = xx*s;
        d.line([x,z > 5 ? 4.07 : 4.018,z],[x,height,z],tube);
        d.box(x-0.057,x+0.057,z>5?4.06:4.021,z>5?4.1:4.057,z-0.057,z+0.057,fine);
      }
      // Mirror brackets.
      const mx = s*3.72;
      d.bend([[s*3.39,4.08,3.74],[s*3.39,5.69,3.74],[mx,5.69,3.74],[mx,5.48,3.74]],0.085,tube);
      d.bend([[s*3.39,4.57,3.74],[mx,4.57,3.74],[mx,4.88,3.74]],0.07,tube);
      d.box(mx-0.175,mx+0.175,4.8,5.57,3.69,3.79);
      d.bend([[mx-0.147,4.85,3.8],[mx+0.147,4.85,3.8],[mx+0.147,5.52,3.8],[mx-0.147,5.52,3.8]],0.08,normal,true);
      d.slab(s*3.245,s*3.47,[[3.62,3.98],[3.86,3.98],[3.78,4.36],[3.7,4.36]],normal);
    }
    d.line([0,4.08,5.018],[0,height,5.018],tube);
  }

  function tippingBody(d) {
    // Pitch the entire welded box about its rear cross-pin. The other end of
    // each telescopic hoist stays anchored to the level chassis.
    const angle = 28*radians, co = Math.cos(angle), si = Math.sin(angle);
    const lift = ([x,y,z]) => [
      x, 3.52+(y-3.52)*co+(z+4.58)*si, -4.58+(z+4.58)*co-(y-3.52)*si
    ];
    dumpBody(d,true);

    // Stiffeners underneath the visor and down the forward bulkhead.
    const wallZ = y => -.38+(y-3.54)*1.88/3.02;
    const beam = (low,high,depth) => [[wallZ(low)-.025,low],[wallZ(low)+depth,low],
      [wallZ(high)+depth,high],[wallZ(high)-.025,high]];
    d.slab(-3.29,3.29,beam(4.44,4.82,.21),heavy);
    d.slab(-3.22,3.22,beam(6.14,6.54,.22));
    d.slab(-3.18,3.18,beam(3.55,3.75,.13));
    for (const x of [-1.46,0,1.46]) {
      d.slab(x-.091,x+.091,beam(3.55,6.54,.17));
    }
    for (const s of [-1,1]) {
      for (const rib of [1.32,3.09]) {
        plate(d,s*(rib-.082),s*(rib+.082),[[1.46,6.14],[1.58,5.97],
          [2.41,6.35],[4.56,6.46],[4.56,6.54],[1.71,6.54]],normal);
      }
      for (const x of [.96,1.31]) {
        d.slab(s*(x-.05),s*(x+.05),[[.31,4.42],[.88,4.32],[1.12,4.53],
          [1.06,4.72],[.48,4.89]],normal);
      }
      d.slab(s*.82,s*1.03,[[-4.92,3.51],[-4.62,3.24],[-4.04,3.48],[-4.06,3.56]]);
      d.cylinder([s*.74,3.52,-4.58],[s*1.08,3.52,-4.58],.18);
      d.cylinder([s*1.08,3.52,-4.58],[s*1.13,3.52,-4.58],.085,fine,16);
    }
    for (const p of d.points) p.coords=lift(p.coords);
    d.vertices.clear();

    // Frame rails, lower clevises, barrels, glands, rods and exposed pin heads.
    d.box(-1.59,1.59,2.77,3.02,-.16,.52);
    for (const s of [-1,1]) {
      d.box(s*.66,s*.95,2.78,3.12,-4.56,1.62);
      d.slab(s*.78,s*1.02,[[-4.85,3.03],[-4.76,3.52],[-4.37,3.53],[-4.1,3.05]]);
      const x=s*1.135;
      const foot=[x,3.12,.18], head=lift([x,4.59,.91]);
      const axis=head.map((v,i)=>v-foot[i]), length=Math.hypot(...axis);
      d.lathe(foot,axis,[[0,.097,normal],[.24,.097,normal],[.28,.222,normal],
        [1.66,.222,normal],[1.66,.243,normal],[1.81,.243,normal],
        [1.84,.184,normal],[2.5,.184,normal],[2.5,.201,normal],[2.61,.201,normal],
        [2.65,.133,normal],[length-.22,.133,normal],[length-.18,.162,normal],
        [length,.162,normal]],24);
      for (const dx of [-.179,.179]) {
        d.slab(x+dx-.042,x+dx+.042,[[-.12,3.01],[.46,3.01],[.28,3.31],[.05,3.31]]);
      }
      for (const [px,y,z] of [foot,head]) {
        d.cylinder([px-.25,y,z],[px+.25,y,z],.124,normal,20);
        d.cylinder([px+s*.25,y,z],[px+s*.29,y,z],.064,fine,16);
      }
      d.bend([[x+s*.21,3.55,.1],[x+s*.38,3.55,.1],[x+s*.39,3.09,-.28],
        [x+s*.39,2.85,-.37]],.14,tube);
    }
  }

  function haulTruck(raised=false, motionMesh=false) {
    const drawing = new Drawing();
    drawing.motionMesh = motionMesh;
    if (raised) {
      drawing.centerY=5.28;
      drawing.offsetY=.24;
      drawing.viewHeight=15.6;
      tippingBody(drawing);
    } else {
      dumpBody(drawing,false);
    }
    chassis(drawing,raised);
    cabin(drawing,raised);
    front(drawing);
    guardRails(drawing);
    drawing.vertices.clear();
    return drawing;
  }

  function crawler(d, side, halfRun = 2.21, gauge = 1.365, width = 0.91) {
    const outside = side*(gauge+width/2), inside = side*(gauge-width/2);
    const r = 0.696, cy = 0.73;
    const lengthScale = halfRun/2.21;
    const xAt = lateral => inside + side*(lateral-0.91)*width/0.91;
    const links = Math.round(23*lengthScale);
    const belt = [];
    // Place the track links at equal intervals along the runs and around the idlers.
    for (const sign of [1,-1]) {
      for (let i=0; i<links; i++) {
        belt.push([sign*halfRun*(2*i/links-1), cy+sign*r, 0, sign]);
      }
      for (let i=0; i<12; i++) {
        const t = i*Math.PI/12;
        const dz = sign*Math.sin(t), dy = sign*Math.cos(t);
        belt.push([sign*halfRun+r*dz, cy+r*dy, dz, dy]);
      }
    }
    const ring = (x, inset) => belt.map(([z,y,dz,dy]) => [x,y-inset*dy,z-inset*dz]);
    const outer = ring(outside,0), inner = ring(inside,0);
    const outerLip = ring(outside,0.102), innerLip = ring(inside,0.102);
    for (const path of [outer,inner,outerLip,innerLip]) d.path(path,normal,true);
    outer.forEach((point,i) => {
      const j = (i+1)%outer.length;
      d.panel([point,outer[j],inner[j],inner[i]]);
      d.panel([point,outer[j],outerLip[j],outerLip[i]]);
      d.panel([inner[i],inner[j],innerLip[j],innerLip[i]]);
      d.panel([innerLip[i],outerLip[i],outerLip[j],innerLip[j]]);
      d.line(point,inner[i],normal);
      d.line(point,outerLip[i],fine);
      d.line(inner[i],innerLip[i],fine);
    });
    for (const z of [-halfRun,halfRun]) {
      d.lathe([xAt(1.04),cy,z],[side,0,0],[
        [0,0.586,normal],[width-0.23,0.586,normal],[width-0.22,0.41,normal],
        [width-0.10,0.36,normal],[width-0.09,0.27,fine]
      ],32);
    }
    for (let i=-3; i<=3; i++) {
      const z = i*0.491*lengthScale;
      d.cylinder([xAt(1.18),0.36,z],[xAt(1.68),0.36,z],0.215,normal,16);
    }
    d.slab(xAt(1.12),xAt(1.758),[[-2.25,0.57],[-1.88,0.337],[1.84,0.337],[2.25,0.57],
      [2.25,0.94],[1.84,1.14],[-1.68,1.14],[-2.25,0.95]].map(([z,y])=>[z*lengthScale,y]),normal);
    for (const z of [-1.4*lengthScale,1.42*lengthScale]) {
      d.cylinder([xAt(1.28),1.137,z],[xAt(1.785),1.137,z],0.186,normal,16);
      d.slab(xAt(1.01),xAt(1.37),[[z-0.39,1.06],[z+0.36,1.06],[z+0.15,1.57],[z-0.24,1.57]]);
    }
  }

  function rigDeck(d) {
    d.box(-1.01,1.01,0.74,1.59,-3.48,3.8,normal);
    for (const side of [-1,1]) crawler(d,side);
    d.box(-1.99,2.01,1.53,1.82,-5.1,4.96,heavy);
    d.box(-1.86,1.88,1.41,1.54,-4.57,4.51);
    d.box(-1.92,0.065,0.18,1.57,2.93,4.96);
    d.slab(-1.93,-0.06,[[4.94,0.12],[5.05,0.12],[5.05,1.39],[4.94,1.55]],heavy);
    d.box(0.06,2.06,1.12,1.82,2.13,4.68);
    for (const s of [-1,1]) {
      const x = s*1.58;
      d.box(x-0.22,x+0.22,1.16,2.34,-5.25,-4.8,normal);
      d.lathe([x,1.25,-5.03],[0,-1,0],[
        [0,0.16,normal],[0.55,0.16,normal],[0.57,0.1,normal],[0.91,0.1,normal],
        [0.98,0.317,normal],[1.03,0.317,normal]
      ],20);
    }

    // Walkways with return rails and access ladders.
    const rail = (a,b) => {
      const at = (p,y) => [p[0],y,p[1]];
      d.bend([at(a,1.82),at(a,2.93),at(b,2.93),at(b,1.82)],0.12,bar);
      d.line(at(a,2.32),at(b,2.32),tube);
    };
    const ladder = (x,z,dx,dz) => {
      for (const i of [0,1]) {
        const X = x+dx*i, Z = z+dz*i;
        d.bend([[X,0.16,Z],[X,2.79,Z],[X-dz*0.42,2.79,Z+dx*0.42],
          [X-dz*0.42,1.82,Z+dx*0.42]],0.12,bar);
      }
      for (let i=0;i<5;i++) {
        const y = 0.19+i*0.35;
        d.line([x,y,z],[x+dx,y,z+dz],bar);
      }
    };
    d.box(1.64,2.48,1.58,1.82,-0.15,4.68,heavy);
    rail([1.98,4.65],[2.425,4.65]);
    rail([2.425,4.65],[2.425,3.93]);
    rail([2.425,3.15],[2.425,1.54]);
    rail([2.425,1.49],[2.425,-0.12]);
    rail([2.425,-0.12],[1.69,-0.12]);
    ladder(2.49,3.18,0,0.71);
    rail([-1.94,4.91],[-0.41,4.91]);
    rail([-1.95,4.86],[-1.95,3.58]);
    for (let i=0; i<5; i++) rail([-1.95,3.51-i*1.67],[-1.95,1.9-i*1.67]);
    rail([-1.92,-5.02],[-0.37,-5.02]);
    rail([0.38,-5.02],[1.92,-5.02]);
    ladder(0.32,-5.14,-0.64,0);
    rail([1.953,-5.02],[1.953,-3.94]);
    rail([1.953,-3.9],[1.953,-2.96]);
  }

  function rigCab(d) {
    // Slanted cab glazing, door and roof hatch.
    d.slab(0.01,1.91,[[1.65,1.82],[4.44,1.82],[4.44,2.89],[4.75,4.33],[1.65,4.33]],heavy);
    d.box(-0.034,1.96,4.33,4.414,1.614,4.8);
    const front = (x,y) => [x,y,4.449+(y-2.89)*0.31/1.44];
    d.bend([front(0.137,2.98),front(1.779,2.98),front(1.779,4.193),front(0.137,4.193)],0.09,heavy,true);
    for (const x of [1.915,0.005]) {
      d.bend([[x,2.83,1.86],[x,4.19,1.86],[x,4.19,3.19],[x,2.64,3.19]],0.067,heavy,true);
      d.bend([[x,2.62,3.35],[x,4.156,3.35],[x,4.156,4.09],[x,2.7,4.09]],0.098,normal,true);
      d.path([[x,1.836,3.268],[x,4.257,3.268],[x,4.257,4.211],[x,1.836,4.211]],normal,true);
      d.line([x,2.435,3.38],[x,2.435,3.613],bar);
    }
    d.box(0.37,1.42,4.414,4.453,3.29,4.2);
    d.box(0.05,0.224,4.414,4.84,4.31,4.47);
    d.slab(1.34,1.49,[[2.08,4.41],[2.4,4.41],[2.26,4.78],[2.12,4.78]]);
  }

  function rigMachinery(d) {
    // Engine enclosure, access covers, tanks and exhaust stacks.
    d.slab(-1.32,1.77,[[-3.34,1.82],[-0.203,1.82],[-0.203,3.98],[-0.32,4.146],[-3.34,4.146]],heavy);
    for (const x of [1.776,-1.326]) {
      d.path([[x,2.04,-3.18],[x,3.88,-3.18],[x,3.88,-0.505],[x,2.04,-0.505]],normal,true);
      for (const y of [3.122,3.54]) {
        d.path([[x,y,-1.684],[x,y,-0.764],[x,y+0.074,-0.764],[x,y+0.074,-1.684]],normal,true);
      }
    }
    d.box(-0.852,0.209,4.146,4.51,-2.14,-1.01);
    d.box(-1.143,1.42,2.023,3.713,-3.379,-3.331);
    for (let k=0;k<6;k++) {
      const y = 2.23+k*0.252;
      d.line([-0.986,y,-3.385],[1.262,y,-3.385],fine);
    }
    for (const x of [-0.86,0.37,1.15]) {
      d.box(x-0.31,x+0.31,1.84,2.27,-4.53,-3.5);
      d.lathe([x,2.6,-4.62],[0,0,1],[[0,0.253,normal],[0.094,0.363,normal],
        [1.12,0.363,normal],[1.19,0.253,normal]],20);
    }
    d.box(-1.1,1.18,1.84,2.69,0.12,1.42);
    for (const x of [-0.829,0.01,0.83]) {
      d.lathe([x,3.026,0.06],[0,0,1],[[0,0.314,normal],[0.15,0.366,normal],
        [1.18,0.366,normal],[1.26,0.28,normal]],20);
      d.bend([[x,3.016,1.309],[x,3.016,1.5],[x,2.62,1.5],[x,2.62,1.27]],0.124,bar);
    }
    d.box(1.26,1.74,1.82,3.078,0.16,0.602);
    for (const [x,z,y] of [[-0.98,-2.43,4.14],[0.874,-4.35,2.83]]) {
      d.lathe([x,y,z],[0,1,0],[[0,0.057,normal],[4.874-y,0.057,normal],
        [4.874-y,0.126,normal],[4.952-y,0.095,normal],[4.97-y,0.055,fine]],14);
    }
  }

  function drillMast(d) {
    const left = -1.492, right = -0.293, back = 2.253, front = 3.402;
    const bottom = 1.82, top = 18.18;
    const bays = 11;
    const spacing = (top-bottom)/bays;
    // Four solid uprights and open trusses on three sides of the mast.
    for (const x of [left,right]) {
      for (const z of [back,front]) {
        d.box(x-0.053,x+0.053,bottom,top,z-0.053,z+0.053,normal);
      }
      d.box(x-0.085,x+0.085,bottom,3.44,back-0.11,back+0.157);
      d.box(x-0.067,x+0.067,15.92,16.75,back-0.069,front+0.054);
    }
    for (let i=0; i<bays; ++i) {
      const low = bottom + i*spacing, high = low+spacing;
      const [a,b] = i<3 ? [back,front] : [front,back];
      for (const x of [left,right]) {
        d.box(x-0.044,x+0.044,low,low+0.079,back+0.05,front-0.05);
        d.slab(x-0.023,x+0.023,[[a,low+0.051],[a,low+0.17],[b,high+0.045],[b,high-0.069]],fine);
      }
      d.box(left,right,low,low+0.077,back-0.044,back+0.044);
      const [x0,x1] = i%2 ? [left,right] : [right,left];
      d.line([x0,low+0.075,back],[x1,high,back],tube);
    }
    d.box(left-0.075,right+0.075,top-0.082,top+0.107,back-0.07,front+0.07,heavy);
    d.box(left-0.87,left+0.241,top-0.341,top+0.211,back-0.062,back+0.056);
    d.cylinder([left+0.136,top+0.1,back+0.042],[left+0.136,top+0.399,back+0.042],0.081,normal,16);
    // Pivot and paired lift cylinders connecting the tower to the deck.
    for (const x of [left,right]) {
      d.cylinder([x-0.156,3.42,back],[x+0.156,3.42,back],0.21,normal,20);
      const foot = [x,1.857,0.317], pin = [x,5.483,back];
      const shaft = pin.map((value,i) => value-foot[i]);
      d.lathe(foot,shaft,[[0,0.139,normal],[2.43,0.139,normal],[2.47,0.083,normal],
        [Math.hypot(...shaft),0.083,normal]],16);
      d.cylinder([x-0.114,pin[1],back],[x+0.114,pin[1],back],0.173,normal,16);
      d.box(x-0.156,x+0.156,bottom,2.067,0.119,0.546);
    }
    // Drill head, feed guides and the long pipe alongside the open face.
    const axis = -0.906;
    d.box(-1.454,-0.363,15.971,16.782,3.327,3.744);
    d.box(-1.243,-0.584,16.123,16.492,3.624,4.099);
    d.lathe([axis,15.738,3.985],[0,1,0],[
      [0,0.162,normal],[0.153,0.162,normal],[0.193,0.24,normal],[0.714,0.24,normal],
      [0.714,0.162,normal],[0.999,0.162,normal],[1.04,0.198,normal],[1.155,0.198,normal],[1.24,0.1,normal]
    ],20);
    d.cylinder([-1.204,17.711,3.421],[-0.629,17.711,3.421],0.215,normal,22);
    d.bend([[axis,16.967,3.985],[axis,17.507,3.985],[axis,17.907,3.351],
      [-0.194,17.907,3.351],[-0.194,16.944,3.351],[0.027,16.28,3.159],
      [0.027,14.921,3.159]],0.352,hose);
    d.box(-0.253,-0.083,10.504,14.994,3.045,3.493);
    d.bend([[-0.167,10.57,3.24],[-0.167,9.626,3.24],[-0.167,9.075,3.638],
      [-0.167,8.588,3.638],[-0.167,8.436,2.749],[-0.167,8.121,2.749]],0.267,hose);
    d.box(-0.37,-0.161,4.188,8.233,back-0.102,2.924);
    d.cylinder([axis,1.824,3.985],[axis,15.741,3.985],0.066,normal,14);
    const pipeZ = 4.534;
    d.lathe([axis,bottom,pipeZ],[0,1,0],[
      [0,0.361,normal],[0.144,0.361,normal],[0.144,0.242,normal],[0.38,0.242,normal],
      [0.39,0.099,normal],[13.539,0.099,normal],[13.539,0.332,normal],
      [13.654,0.332,normal],[13.711,0.258,normal],[13.839,0.258,normal]
    ],24);
    d.box(-1.039,-0.776,15.487,15.668,front,pipeZ);
    d.box(-1.327,-0.388,15.431,15.742,front-0.06,front+0.217);
    d.cylinder([left-0.35,11.447,front],[right+0.122,11.447,front],0.047,fine,12);
  }

  function drillRig() {
    const d = new Drawing();
    d.centerY = 9.18;
    d.zoom = 0.518;
    d.offsetY = 0.103;
    rigDeck(d);
    rigCab(d);
    rigMachinery(d);
    drillMast(d);
    d.vertices.clear();
    return d;
  }
  

  // Excavator. All pivots and cylinder ends share longitudinal [z,y] positions.
  const armX = -0.77;
  const onSide = (x, [z,y]) => [x,y,z];

  // Round selected corners of a plate in its own plane before extrusion.
  function contour(vertices) {
    const points = [];
    vertices.forEach(([z,y,r],i) => {
      const p = [z,y];
      if (!r) { points.push(p); return; }
      const tangent = j => {
        const q = vertices[(i+j+vertices.length)%vertices.length];
        return mix(p,q,Math.min(0.5,r/Math.hypot(q[0]-z,q[1]-y)));
      };
      const a = tangent(-1), b = tangent(1);
      for (let k=0; k<=6; k++) {
        const t = k/6;
        points.push(mix(mix(a,p,t),mix(p,b,t),t));
      }
    });
    return points;
  }

  // Where a rounded edge turns away from the viewer, close the silhouette
  // between the two outlines without adding a seam at every subdivision.
  function sideWalls(d,a,b,pen) {
    const walls = [];
    for (let i=0; i<a.length; ++i) {
      const j = (i+1)%a.length;
      d.panel([a[i],a[j],b[j],b[i]]);
      walls.push(d.triangles.at(-1));
    }
    for (let i=0; i<a.length; ++i) d.line(a[i],b[i],pen,[walls.at(i-1),walls[i]]);
  }

  // The boom is concave. Triangulate the two cheeks without inking the diagonals.
  function plate(d,x0,x1,vertices,pen=heavy) {
    const outline = contour(vertices);
    const a = outline.map(p => onSide(x0,p)), b = outline.map(p => onSide(x1,p));
    d.path(a,pen,true);
    d.path(b,pen,true);
    sideWalls(d,a,b,pen);
    const order = outline.map((_,i)=>i);
    const turn = (i,j,k) => {
      const [x,y] = outline[i], [u,v] = outline[j], [w,h] = outline[k];
      return (u-x)*(h-y)-(v-y)*(w-x);
    };
    if (order.reduce((sum,i)=>sum+turn(0,i,(i+1)%order.length),0)<0) order.reverse();
    while (order.length>2) {
      const index = order.findIndex((j,n) => {
        const i = order.at(n-1), k = order[(n+1)%order.length];
        if (turn(i,j,k)<=0) return false;
        return !order.some(m=>m!==i && m!==j && m!==k &&
          turn(i,j,m)>=0 && turn(j,k,m)>=0 && turn(k,i,m)>=0);
      });
      if (index<0) break;
      const i=order.at(index-1), j=order[index], k=order[(index+1)%order.length];
      for (const face of [a,b]) d.panel([face[i],face[j],face[k]]);
      order.splice(index,1);
    }
  }

  function excavatorBase(d) {
    for (const side of [-1,1]) crawler(d,side,2.77,2.02,1.06);
    d.box(-1.69,1.69,0.64,1.42,-1.77,1.77);
    d.box(-1.42,1.42,1.42,1.79,-1.54,1.54);
    d.lathe([0,1.79,0],[0,1,0],[
      [0,1.43,normal],[0.12,1.43,normal],[0.13,1.33,fine],[0.28,1.33,normal],
      [0.28,1.48,normal],[0.38,1.48,normal]
    ],40);

    // Swing deck, curved counterweight, engine covers and exhaust.
    const deck = contour([[-2.08,1.93],[2.28,1.93],[2.28,-4.32,.42],[-2.08,-4.32,.42]]);
    function tier(outline,low,high) {
      const bottom = outline.map(([x,z])=>[x,low,z]), top = outline.map(([x,z])=>[x,high,z]);
      d.panel(bottom,normal);
      d.panel(top,heavy);
      sideWalls(d,bottom,top,heavy);
      for (const i of [0,1,2,outline.length-1]) d.line(bottom[i],top[i]);
    }
    tier(deck,2.17,2.77);
    tier([[-2.08,-.98],[2.28,-.98],...deck.slice(2)],2.77,3.8);
    for (const x of [-2.082,2.282]) {
      d.line([x,2.18,-2.16],[x,3.8,-2.16]);
      d.line([x,2.18,-.98],[x,3.8,-.98]);
    }
    d.slab(-1.8,2.02,[[-3.92,3.8],[-1.02,3.8],[-1.02,4.16],[-3.8,4.16]]);
    d.box(-1.39,1.91,4.16,4.55,-3.28,-1.27);
    d.box(-.98,1.52,4.55,4.8,-2.81,-1.57);
    d.bend([[.23,4.8,-2.17],[.23,5.23,-2.17],[.23,5.3,-2.43]],.135,hose);
    d.slab(-1.98,.32,[[-1.12,2.77],[.12,2.77],[.12,3.95],[-.26,4.54],[-1.12,4.54]]);
    d.box(-2.01,-1.49,2.77,3.38,.29,1.8);
    d.box(-2.09,-1.49,2.51,2.79,1.91,2.05);
    for (const x of [armX-.44,armX+.44]) {
      plate(d,x-.071,x+.071,[[.02,2.77],[.03,3.54,.2],[.59,3.8,.24],[1.42,2.77]],normal);
    }
  }

  function excavatorCab(d) {
    const profile = [[-.98,2.77],[1.93,2.77],[1.93,3.58,.15],[1.6,5.65,.085],
      [1.29,5.87,.09],[-.82,5.87,.09],[-.98,5.72,.1]];
    plate(d,.48,2.28,profile);
    for (const [z,y] of [profile[0],profile[1],[1.63,5.46],[1.25,5.87],[-.78,5.87]]) {
      d.line([.48,y,z],[2.28,y,z],normal);
    }
    const glass = (x,y) => [x,y,1.943 - Math.max(0,y-3.58)*.33/2.07];
    for (const x of [.67,2.075]) {
      d.path([glass(x,3.06),glass(x,3.58),glass(x,5.23)],heavy);
    }
    d.bend([glass(.67,3.2),glass(.67,2.99),glass(2.075,2.99),glass(2.075,3.2)],.105,heavy);
    d.bend([glass(.67,5.11),glass(.67,5.31),glass(2.075,5.31),glass(2.075,5.11)],.1,heavy);
    d.line(glass(.67,3.61),glass(2.075,3.61),normal);
    for (const x of [.476,2.284]) {
      const pane = points => d.bend(points.map(p=>onSide(x,p)),.103,heavy,true);
      pane([[1.68,3.82],[1.27,5.49],[.23,5.49],[.23,3.82]]);
      pane([[.01,4.12],[.01,5.49],[-.702,5.49],[-.702,4.36]]);
      d.line([x,2.77,.122],[x,5.72,.122]);
      d.path([[x,2.77,1.23],[x,3.98,-.98],[x,5.6,-.98]]);
      d.path([[x,5.53,1.62],[x,5.72,1.36],[x,5.72,-.95]]);
    }
    d.bend([[2.285,4.49,1.68],[2.41,4.49,1.68],[2.41,4.92,1.59],[2.285,4.92,1.59]],.076,bar);
    d.path([[.69,5.874,1.29],[.69,5.874,.04],[2.02,5.874,.04],[2.02,5.874,1.29]],normal);
    d.bend([[.84,5.87,-.57],[.84,6.12,-.57],[.84,6.12,-.86],[.84,5.87,-.86]],.14,bar);
  }

  function pivot(d,center,halfWidth,radius,seat=0) {
    const [z,y]=center;
    if (seat) {
      d.lathe([armX,y,z],[1,0,0],[
        [-halfWidth,radius,normal],[-seat,radius,normal],[seat,radius,normal],[halfWidth,radius,normal]
      ],24);
    } else {
      d.cylinder([armX-halfWidth,y,z],[armX+halfWidth,y,z],radius,normal,24);
    }
    for (const sign of [-1,1]) {
      const x=armX+sign*halfWidth;
      d.cylinder([x,y,z],[x+.043*sign,y,z],radius*.57,normal,20);
    }
  }

  function ram(d,x,a,b,r,extension=.57) {
    const base=onSide(x,a), end=onSide(x,b);
    const shaft=end.map((v,i)=>v-base[i]);
    const length=Math.hypot(...shaft), cap=length*extension;
    d.lathe(base,shaft,[
      [0,r*.58,normal],[r*1.72,r*.58,normal],[r*1.95,r,normal],[cap-r*1.38,r,normal],
      [cap-r*1.38,r*1.15,normal],[cap,r*1.15,normal],[cap+.04,r*.65,normal],
      [length,r*.65,normal]
    ],20);
  }

  function excavatorArm(d) {
    const base=[.58,3.21], lift=[1.32,8.06], foot=[1.16,2.77], elbow=[5.62,12.43];
    const crown=[5.51,14.05], brace=[1.11,9.63], curl=[7.55,12.88];
    const rocker=[8.54,9.32], wrist=[9.42,9.83], link=[9.4,8.74], hinge=[8.66,8.71];
    const sides = [-1,1];

    // Tapered bent boom and the fork carrying the stick cylinder.
    plate(d,armX-.392,armX+.392,[
      [.01,2.98,.16],[.73,2.9,.2],[1.54,6.91,1.08],[2.12,8.12,.8],
      [5.87,12.18,.18],[5.97,12.55,.25],[5.62,12.82,.21],[5.17,12.54,.18],
      [1.32,9.08,.78],[.51,8.02,.68],[-.35,3.39,.38]
    ]);
    for (const side of sides) {
      const x=armX+side*.399;
      d.line([x,11.67,5.37],[x,12.18,4.76],fine);
      plate(d,armX+side*.152,armX+side*.26,[
        [1.06,8.53,.058],[.84,9.64,.14],[1.1,9.89,.18],[2.29,9.81,.14],[1.85,9.23]
      ],normal);
      ram(d,armX+side*.568,foot,lift,.154,.53);
      const xRam=armX+side*.568;
      d.bend([[xRam,3.6,1.285],[xRam,3.56,1.57],[xRam,2.86,1.59],
        [xRam,2.74,1.83]],.19,tube);
    }
    pivot(d,base,.54,.32);
    pivot(d,foot,.755,.194,.393);
    pivot(d,lift,.746,.207,.393);
    ram(d,armX,brace,crown,.188,.55);
    pivot(d,brace,.291,.169);

    // Dipper, bucket cylinder and four-bar linkage.
    plate(d,armX-.304,armX+.304,[
      [5.23,14.1,.18],[5.52,14.37,.19],[6.06,14.28,.18],[6.7,13.89,.12],
      [7.03,13.37,.18],[7.74,12.99,.18],[7.75,12.75,.15],[7.44,12.54,.15],
      [8.98,8.79,.16],[8.65,8.42,.19],[8.38,8.58,.15],[5.37,12.28,.28]
    ]);
    pivot(d,elbow,.467,.231);
    pivot(d,crown,.353,.176);
    pivot(d,curl,.435,.169,.305);
    ram(d,armX,curl,wrist,.153,.65);
    for (const s of sides) {
      const x=armX+s*.37;
      const strut = (a,b,offset,r) => {
        const dz=b[0]-a[0], dy=b[1]-a[1], length=Math.hypot(dz,dy);
        const p = (t,w) => [t[0]-w*dy/length,t[1]+w*dz/length];
        d.slab(x+offset,x+offset+s*.08,[p(a,r),p(b,r),p(b,-r),p(a,-r)],normal);
      };
      strut(rocker,wrist,.04*s,.087);
      strut(wrist,link,-.07*s,.132);
      // Hydraulic return lines over the joint and along the inside of the arm.
      const hoseX=armX+s*.418;
      d.bend([[hoseX,9.07,1.28],[hoseX,9.35,1.49],[hoseX,10.03,2.11],
        [hoseX,11.9,4.26],[hoseX,12.52,5.04],[hoseX,12.91,5.74],
        [hoseX,12.87,6.08],[hoseX,12.12,6.48],[hoseX,11.99,6.99],
        [hoseX,12.79,7.53]],.43,bar);
      d.bend([[armX+s*.16,9.63,1.11],[armX+s*.22,9.25,1.09],
        [armX+s*.22,8.91,.73],[armX+s*.22,8.04,.51]],.23,tube);
    }
    pivot(d,rocker,.504,.143,.305);
    pivot(d,wrist,.529,.172);
    pivot(d,link,.439,.158);
    pivot(d,hinge,.442,.167);
    digBucket(d,hinge,link);
  }

  function digBucket(d,hinge,link) {
    // Open curved shell. The unbridged edge is the mouth facing the cab.
    const left=armX-.864, right=armX+.864;
    const shell=[[8.54,8.51],[9.36,8.56],[9.67,8.53],[9.89,8.47],[10.06,8.39],
      [10.19,8.28],[10.29,8.14],[10.35,7.99],[10.37,7.83],[10.35,7.67],
      [10.29,7.52],[10.18,7.37],[10.04,7.26],[9.65,6.95],[9.21,6.58],[8.85,6.32]];
    const inner=shell.map(p=>mix(p,[9.05,7.61],.068));
    for (let i=0; i<shell.length-1; i++) {
      for (const skin of [shell,inner]) {
        const a=skin[i], b=skin[i+1];
        d.panel([onSide(left,a),onSide(right,a),onSide(right,b),onSide(left,b)]);
      }
      if ([0,8,10,12,14].includes(i)) d.line(onSide(left,shell[i]),onSide(right,shell[i]),normal);
    }
    for (const i of [0,shell.length-1]) {
      d.panel([onSide(left,shell[i]),onSide(right,shell[i]),onSide(right,inner[i]),onSide(left,inner[i])],normal);
    }
    for (const s of [-1,1]) {
      const x=armX+s*.864;
      plate(d,x-s*.081,x,[...shell,[8.92,7.47],[8.44,8.32]],heavy);
      plate(d,x,x+s*.065,[[8.68,6.29],[8.79,6.89],[9.05,7.015],[9.21,6.93],[9.25,6.57]],normal);
      for (const y of [6.61,6.86]) d.cylinder([x,y,9.041],[x+s*.094,y,9.041],.039,fine,12);
      const lug=armX+s*.278;
      plate(d,lug,lug+s*.105,[[8.49,8.43],[8.46,8.83,.16],[hinge[0],8.94,.09],
        [9.18,8.89],[link[0],8.98,.14],[9.57,8.91,.08],[9.85,8.4]],normal);
    }
    d.slab(left,right,[[8.84,6.28],[9.2,6.57],[9.15,6.66],[8.8,6.43]],normal);
    for (let i=-2; i<=2; i++) {
      const x=armX+.374*i;
      const tooth = (y,front,back,w) => [[x-w,y,front],[x+w,y,front],[x+w,y,back],[x-w,y,back]];
      d.loft(tooth(6.65,9.47,9.135,.099),tooth(5.92,8.805,8.665,.059),normal);
    }
  }

  function excavator() {
    const d=new Drawing();
    d.centerY=7.11;
    d.offsetY=0;
    excavatorBase(d);
    excavatorCab(d);
    excavatorArm(d);
    // Keep X = Z = 0 on the slew ring between the tracks and the upper body.
    d.vertices.clear();
    return d;
  }

// Share the exact same drawing code between the worker and the synchronous fallback.
const equipmentSource = typeof document === 'undefined' ? null : document.currentScript.src;
const serviceView = {yaw: -45, pitch: 7.5};
const serviceEntrance = {angle: 24, duration: 480, steps: 58};

function createScene(canvas, palette) {
  const truck = {build: () => haulTruck(true), x: 599, y: 677, pixelsPerUnit: 44.65};
  const cameras = {
    rig: {build: drillRig, x: 613, y: 530, pixelsPerUnit: 72.216},
    excavator: {build: excavator, x: 664, y: 614, pixelsPerUnit: 40.87},
    truck,
    movingTruck: {...truck, build: () => haulTruck(true, true)}
  };
  function prepare(id) {
    const camera = cameras[id];
    return camera.plotter ??= new Plotter(canvas, camera.build(), camera, palette);
  }
  // The unassisted turn follows the same arc on every selection. Store only
  // visible paths in model units so the cache also works after a resize.
  const poses = [];
  function warmUp(schedule) {
    if (typeof Path2D === 'undefined') return;
    const {steps, angle} = serviceEntrance;
    let i = 0;
    function next() {
      const plotter = prepare(i === steps ? 'truck' : 'movingTruck');
      const yaw = serviceView.yaw + angle * (1 - i / steps) ** 3;
      poses[i] = plotter.capture(yaw * radians, serviceView.pitch * radians);
      if (++i <= steps) schedule(next);
    }
    schedule(next);
  }
  let current, lastWidth, lastDensity, previousPose;
  function draw({id, width, density, yaw, pitch, moving, pose}) {
    const plotter = prepare(id === 'truck' && moving ? 'movingTruck' : id);
    if (plotter !== current || width !== lastWidth || density !== lastDensity) {
      plotter.resize(width, density);
      previousPose = null;
      current = plotter;
      lastWidth = width;
      lastDensity = density;
    }
    const cached = id === 'truck' && poses[pose];
    if (cached && cached === previousPose) return;
    previousPose = cached;
    if (cached) plotter.paint(cached.bottom, cached.paths);
    else plotter.paint(plotter.project(yaw, pitch));
  }
  return {draw, prepare, warmUp};
}

if (typeof WorkerGlobalScope !== 'undefined') {
  let scene;
  self.onmessage = ({data}) => {
    if (data.canvas) {
      scene = createScene(data.canvas, data.palette);
      return;
    }
    const first = !scene.ready;
    scene.draw(data);
    self.postMessage(null);
    if (first) {
      scene.ready = true;
      // Prepare the other two meshes before the first service click.
      for (const id of ['rig', 'excavator', 'movingTruck', 'truck']) scene.prepare(id);
      // Yield between poses so live input can interrupt warm-up.
      scene.warmUp(callback => setTimeout(callback, 0));
    }
  };
}

function createEquipmentView(canvas) {
  const colors = getComputedStyle(canvas);
  const palette = {
    ink: colors.getPropertyValue('--ink').trim(),
    paper: colors.getPropertyValue('--paper').trim()
  };
  let worker, local, latest, pending, transferred = false;
  function useLocalRenderer() {
    worker?.terminate();
    worker = null;
    if (transferred) {
      // A canvas transferred to a failed worker cannot get a new 2D context.
      const replacement = canvas.cloneNode(false);
      canvas.replaceWith(replacement);
      canvas = replacement;
    }
    local = createScene(canvas, palette);
    if (latest) local.draw(latest);
    if (window.requestIdleCallback) local.warmUp(callback => window.requestIdleCallback(callback));
  }
  function draw(frame) {
    latest = frame;
    if (local) return local.draw(frame);
    // Keep at most one frame in flight. Drop superseded pointer positions.
    if (pending) return;
    pending = frame;
    worker.postMessage(frame);
  }
  if (canvas.transferControlToOffscreen && window.Worker && location.protocol !== 'file:') {
    try {
      worker = new Worker(equipmentSource, {name: 'FLYROCK'});
      worker.onerror = useLocalRenderer;
      worker.onmessage = () => {
        const rendered = pending;
        pending = null;
        if (rendered !== latest) draw(latest);
      };
      const surface = canvas.transferControlToOffscreen();
      transferred = true;
      worker.postMessage({canvas: surface, palette}, [surface]);
    } catch {
      useLocalRenderer();
    }
  } else useLocalRenderer();

  let id, width, density;
  return {
    select(machine, alt) {
      id = machine;
      canvas.setAttribute('aria-label', alt);
      width = canvas.getBoundingClientRect().width;
      density = Math.min(3, Math.max(window.devicePixelRatio || 1, 1.5));
    },
    render(yaw, pitch, moving, pose) {
      draw({id, width, density, yaw, pitch, moving, pose});
    }
  };
}
  
