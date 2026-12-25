const canvas = document.querySelector('#light');
const ctx = canvas.getContext('2d');
const forms = ['Helix', 'Orbit', 'Pulse'];
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const play = document.querySelector('#motion');
const hero = document.querySelector('.hero');
const {sin, cos, PI} = Math;
const tau = 2 * PI;

let current = 0;
let weights = [1, 0, 0];
let startWeights = weights;
let transition = 1;
let time = 0;
let paused = motion.matches;
let visible = true;
let frame;
let last = 0;
const pointer = {x: 0, y: 0, targetX: 0, targetY: 0};

// Reuse the same paths and particles across frames so the light stays coherent.
const fibers = Array.from({length: 270}, (_, index) => {
  const stray = index % 7 === 0;
  const bright = index % 13 === 0;
  return {
    u: (Math.random() - .5) * (stray ? 1.65 : 1),
    offset: (Math.random() - .5) * (stray ? 65 : 9),
    phase: Math.random() * tau,
    opacity: stray ? .085 : bright ? .72 : .26,
    speed: .12 + Math.random() * .42,
    bright,
  };
});
const dust = Array.from({length: 900}, () => ({
  angle: Math.random() * tau,
  distance: 110 + Math.random() * 385,
  size: .5 + Math.random() ** 4 * 1.9,
  speed: .016 + Math.random() * .09,
}));
const segments = 156;
const points = Array.from({length: segments + 1}, (_, i) => {
  const t = i * tau / segments;
  return {t, c: cos(t), s: sin(t), x: 0, y: 0};
});

function drawFiber(fiber) {
  const {u, offset, phase, speed, bright, opacity} = fiber;
  const twist = time * .32 + u * 1.9;
  const angle = u * 3.5 + .2 * sin(time * .45 + u * 4);
  const ca = cos(angle);
  const sa = sin(angle);
  const width = 134 + 60 * cos(angle * 3);
  const wave = .5 * sin(time * .43) + pointer.x * .4;
  ctx.beginPath();
  for (const point of points) {
    const {t, c, s} = point;
    const wobble = offset + 3 * sin(phase + t * 4 + time);
    let x = 0;
    let y = 0;
    if (weights[0]) {
      const r = 290 + 65 * cos(3*t + .8 + wave) + 155 * u * cos(3*t + twist) + wobble;
      x += weights[0] * ((r + 45) * c + 62 * sin(2*t + u + wave));
      y += weights[0] * (r * s * .79 + 120 * sin(2*t - .2 + pointer.y * .32) + 195 * u * sin(3*t + twist));
    }
    if (weights[1]) {
      const a = (391 + wobble) * c;
      const b = (width + wobble) * s;
      x += weights[1] * (a * ca - b * sa);
      y += weights[1] * (b * ca + a * sa);
    }
    if (weights[2]) {
      const r = 286 + 75 * sin(t * 6 + u * 4 + time * .6) + wobble + u * 155;
      x += weights[2] * r * c;
      y += weights[2] * r * s;
    }
    point.x = x;
    point.y = y;
    ctx.lineTo(x, y);
  }
  ctx.lineWidth = bright ? 1.45 : 1.05;
  ctx.globalAlpha = opacity;
  ctx.strokeStyle = '#ff5014';
  ctx.stroke();

  // Interpolate between path samples to keep traveling highlights smooth.
  const position = ((time * speed + phase) % tau) * segments / tau;
  const index = Math.floor(position);
  const fraction = position - index;
  const start = points[index];
  const end = points[index + 1];
  const x = start.x + fraction * (end.x - start.x);
  const y = start.y + fraction * (end.y - start.y);
  ctx.globalAlpha = bright ? 1 : .64;
  ctx.fillStyle = bright ? '#ffdeab' : '#ff8339';
  ctx.fillRect(x, y, bright ? 3 : 1.6, bright ? 3 : 1.6);
  if (bright) {
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let j = 0; j < 6; j++) {
      const p = points[(index - j + segments) % segments];
      ctx.lineTo(p.x, p.y);
    }
    ctx.globalAlpha = .75;
    ctx.strokeStyle = '#ff9340';
    ctx.stroke();
  }
}

function draw() {
  const scale = canvas.width / 1000;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, 1000, 1000);
  ctx.translate(500, 500);
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = '#ff904d';
  for (const particle of dust) {
    const a = particle.angle + time * particle.speed;
    ctx.globalAlpha = (.36 + .26 * sin(3*a + time)) * Math.min(1, (500-particle.distance)/85);
    ctx.fillRect(cos(a)*particle.distance, sin(a)*particle.distance, particle.size, particle.size);
  }
  ctx.translate(pointer.x * 24, pointer.y * 18);
  ctx.rotate(-.61 + .21 * sin(time * .24) + pointer.x * .15);
  ctx.scale(.9, .9);
  for (const fiber of fibers) drawFiber(fiber);
}

function animate(now) {
  if (now - last >= 32) {
    const dt = Math.min(.075, (now - last) / 1000);
    last = now;
    time += dt;
    pointer.x += (pointer.targetX - pointer.x) * .1;
    pointer.y += (pointer.targetY - pointer.y) * .1;
    if (transition < 1) {
      transition = Math.min(1, transition + dt / 1.15);
      const amount = transition ** 2 * (3 - 2 * transition);
      weights = startWeights.map((weight, i) => weight * (1 - amount) + Number(i === current) * amount);
    }
    draw();
  }
  frame = requestAnimationFrame(animate);
}

function syncPlayback() {
  cancelAnimationFrame(frame);
  hero.classList.toggle('paused', paused);
  play.setAttribute('aria-label', paused ? 'Play animation' : 'Pause animation');
  play.classList.toggle('paused', paused);
  if (!paused && visible && !document.hidden) frame = requestAnimationFrame(animate);
}
play.onclick = () => {
  paused = !paused;
  syncPlayback();
};
motion.onchange = () => {
  paused = motion.matches;
  syncPlayback();
};
hero.onpointermove = event => {
  if (paused || event.pointerType === 'touch') return;
  const rect = hero.getBoundingClientRect();
  pointer.targetX = 2 * (event.clientX - rect.left) / rect.width - 1;
  pointer.targetY = 2 * (event.clientY - rect.top) / rect.height - 1;
};
hero.onpointerleave = () => {
  pointer.targetX = pointer.targetY = 0;
};
for (const button of document.querySelectorAll('[data-step]')) {
  button.onclick = () => {
    current = (current + Number(button.dataset.step) + forms.length) % forms.length;
    document.querySelector('#form').textContent = forms[current];
    document.querySelector('#number').textContent = '0' + (current + 1);
    startWeights = weights;
    transition = 0;
    if (paused) {
      weights = forms.map((_, i) => Number(i === current));
      transition = 1;
      draw();
    }
  };
}

function resize() {
  const size = Math.min(1400, Math.round(canvas.clientWidth * Math.max(1.35, devicePixelRatio)));
  if (size !== canvas.width) canvas.width = canvas.height = size;
  draw();
}
resize();
new ResizeObserver(resize).observe(canvas);
new IntersectionObserver(([entry]) => {
  visible = entry.isIntersecting;
  syncPlayback();
}).observe(hero);
document.addEventListener('visibilitychange', syncPlayback);
syncPlayback();
